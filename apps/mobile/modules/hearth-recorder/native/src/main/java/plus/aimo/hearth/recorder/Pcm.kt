package plus.aimo.hearth.recorder

import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.util.UUID
import java.util.zip.CRC32

private const val MAGIC = 0x48525431 // HRT1, network byte order header, PCM16LE payload
private const val HEADER = 44
private const val SEGMENT_SECONDS = 60
internal const val MAX_SECONDS = 5 * 3600

internal class CaptureError(message: String) : IOException(message)

internal fun remainingSeconds(available: Long, captured: Long, rate: Int): Long {
  val exportReserve = captured * 9600L / rate
  return (available - 100_000_000 - exportReserve).coerceAtLeast(0L) * 10 /
    (12L * (rate * 2L + 8000L))
}

internal class PcmWriter(
  private val dir: File,
  private val id: UUID,
  private val rate: Int,
  private val syncParent: (File) -> Unit,
) : Closeable {
  private val block = ByteArray(rate * 4)
  private var used = 0
  private var stream: FileOutputStream? = null
  private var sequence = 0
  @Volatile var saved = 0L
    private set

  fun append(data: ByteArray, length: Int) {
    require(length in 0..data.size && length % 2 == 0)
    var offset = 0
    while (offset < length) {
      val untilBoundary = (rate * SEGMENT_SECONDS - saved % (rate * SEGMENT_SECONDS)).toInt() * 2
      val capacity = minOf(block.size, untilBoundary)
      val n = minOf(capacity - used, length - offset)
      data.copyInto(block, used, offset, offset + n)
      used += n
      offset += n
      if (used == capacity) commit()
    }
  }

  // A failed commit is fatal to this writer. Never retry a partial append in-place.
  fun commit() {
    if (used == 0) return
    val out = stream ?: run {
      val file = File(dir, (saved / (rate * SEGMENT_SECONDS)).toString().padStart(6, '0') + ".pcm")
      check(file.createNewFile())
      syncParent(dir)
      FileOutputStream(file).also { stream = it }
    }
    val prefix = ByteBuffer.allocate(HEADER)
      .putInt(MAGIC).putLong(id.mostSignificantBits).putLong(id.leastSignificantBits)
      .putInt(rate).putInt(sequence).putLong(saved).putInt(used / 2)
    val crc = blockCrc(prefix.array(), 0, block, 0, used)
    out.write(prefix.putInt(crc).array())
    out.write(block, 0, used)
    out.flush()
    out.fd.sync()
    saved += used / 2
    sequence++
    used = 0
    if (saved % (rate * SEGMENT_SECONDS) == 0L) close()
  }

  override fun close() {
    stream?.close()
    stream = null
  }
}

private fun blockCrc(head: ByteArray, start: Int, pcm: ByteArray, offset: Int, length: Int): Int =
  CRC32().apply {
    update(head, start, HEADER - 4)
    update(pcm, offset, length)
  }.value.toInt()

internal data class PcmBlock(val file: File, val offset: Int, val bytes: Int, val crc: Int)
internal data class RecoveredPcm(
  val parts: List<List<PcmBlock>>,
  val samples: Long,
  val damagedTail: Boolean,
) {
  val gap get() = parts.size > 1
}

internal fun scanPcm(dir: File, id: UUID, rate: Int): RecoveredPcm {
  require(rate == 16000 || rate == 48000)
  val parts = mutableListOf<MutableList<PcmBlock>>()
  var nextSample = 0L
  var nextSequence = 0
  var total = 0L
  var broken = false
  val names = Regex("[0-9]{6}\\.pcm")
  val files = dir.listFiles()?.filter { names.matches(it.name) }?.sortedBy { it.name }
    ?: throw IOException("Cannot read recording directory")
  for (file in files) {
    // Never load a whole conversation into memory. At 48 kHz one file is about 5.8 MB.
    if (file.length() !in 1..(rate * 120L + 1_000_000L)) {
      broken = true
      continue
    }
    val data = file.readBytes()
    val buf = ByteBuffer.wrap(data)
    var p = 0
    while (p + HEADER <= data.size) {
      buf.position(p)
      if (buf.int != MAGIC || buf.long != id.mostSignificantBits ||
        buf.long != id.leastSignificantBits || buf.int != rate) {
        // A torn header must not destroy recoverable blocks after it.
        broken = true
        p++
        continue
      }
      val sequence = buf.int
      val start = buf.long
      val frames = buf.int
      val crc = buf.int
      if (frames !in 1..rate * 2 || start < nextSample || sequence < nextSequence ||
        start > MAX_SECONDS.toLong() * rate - frames || p + HEADER + frames * 2 > data.size ||
        blockCrc(data, p, data, p + HEADER, frames * 2) != crc) {
        broken = true
        p++
        continue
      }
      if (parts.isEmpty() || broken || start != nextSample || sequence != nextSequence) {
        parts.add(mutableListOf())
      }
      parts.last().add(PcmBlock(file, p, frames * 2, crc))
      total += frames
      nextSample = start + frames
      nextSequence = sequence + 1
      p += HEADER + frames * 2
      broken = false
    }
    if (p != data.size) broken = true
  }
  return RecoveredPcm(parts, total, broken)
}

// Recheck each block immediately before use, even when the offset index is cached.
internal class PcmInput(
  blocks: List<PcmBlock>,
  private val consumed: (Long) -> Unit = {},
) : InputStream() {
  private val blocks = blocks.iterator()
  private var current: File? = null
  private var input: RandomAccessFile? = null
  private val header = ByteArray(HEADER)
  private val data = ByteArray(48000 * 4)
  private var offset = 0
  private var limit = 0
  private var count = 0L
  private val single = ByteArray(1)

  override fun read(): Int = if (read(single, 0, 1) < 0) -1 else single[0].toInt() and 255
  override fun read(dst: ByteArray, off: Int, len: Int): Int {
    if (len == 0) return 0
    if (offset == limit) {
      if (!blocks.hasNext()) return -1
      val block = blocks.next()
      if (current != block.file) {
        input?.close()
        input = RandomAccessFile(block.file, "r")
        current = block.file
      }
      val reader = checkNotNull(input)
      reader.seek(block.offset.toLong())
      reader.readFully(header)
      reader.readFully(data, 0, block.bytes)
      if (blockCrc(header, 0, data, 0, block.bytes) != block.crc ||
        ByteBuffer.wrap(header).getInt(HEADER - 4) != block.crc) throw CaptureError("本机录音校验未通过，请保留原件。")
      offset = 0
      limit = block.bytes
    }
    val n = minOf(limit - offset, len)
    data.copyInto(dst, off, offset, offset + n)
    offset += n
    count += n
    consumed(count / 2)
    return n
  }

  override fun close() {
    input?.close()
    input = null
  }
}
