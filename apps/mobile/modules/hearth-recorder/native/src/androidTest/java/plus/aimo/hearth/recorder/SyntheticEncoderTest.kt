package plus.aimo.hearth.recorder

import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.SystemClock
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import kotlin.math.PI
import kotlin.math.sin

/** Standalone device smoke test. Compile with AacEncoder.kt + Kotlin stdlib to
 * dex and run via app_process in a new disposable directory. No app context,
 * microphone or network access required. Never bundled in main.
 * Arguments: private scratch directory, rate, sample count, optional "errors"
 * (short input only). Example: <scratch> 16000 48123 errors.
 */
object SyntheticEncoderTest {
  private class Tone(private val rate: Int, private var remaining: Long, val chunk: Int) : InputStream() {
    // Only a one-second period is resident, even for a multi-hour export.
    private val pcm = ByteArray(rate * 2).also { data ->
      for (i in 0 until rate) {
        val n = (12000 * sin(2 * PI * i * 440 / rate)).toInt()
        data[2 * i] = n.toByte()
        data[2 * i + 1] = (n shr 8).toByte()
      }
    }
    private var offset = 0
    override fun read(): Int = if (remaining <= 0) -1 else {
      remaining--
      val value = pcm[offset].toInt() and 255
      offset = (offset + 1) % pcm.size
      value
    }
    override fun read(dst: ByteArray, start: Int, count: Int): Int {
      if (remaining <= 0) return -1
      val n = minOf(remaining, count.toLong(), chunk.toLong(), (pcm.size - offset).toLong()).toInt()
      System.arraycopy(pcm, offset, dst, start, n)
      remaining -= n
      offset = (offset + n) % pcm.size
      return n
    }
  }

  @JvmStatic fun main(args: Array<String>) {
    try {
      run(args)
    } catch (failure: Throwable) {
      failure.printStackTrace(System.out)
      kotlin.system.exitProcess(1)
    }
  }

  private fun run(args: Array<String>) {
    val folder = File(args[0])
    require(folder.isDirectory)
    val rate = args[1].toInt()
    val count = args[2].toLong()
    require(rate == 16000 || rate == 48000)
    require(count in 1..rate * 18000L)
    if (args.size > 3) require(args[3] == "errors" && count <= rate * 10L)
    val target = File(folder, "test-${rate}-${count}.m4a")
    check(!target.exists())
    val start = SystemClock.elapsedRealtime()
    val chunk = if (count < rate * 10L) 53 else 8192
    AacEncoder.encode(Tone(rate, count * 2, chunk), rate, count, target)
    val elapsed = SystemClock.elapsedRealtime() - start
    val extractor = MediaExtractor()
    try {
      target.inputStream().use { extractor.setDataSource(it.fd) }
      val duration = extractor.getTrackFormat(0).getLong(MediaFormat.KEY_DURATION)
      println("PASS rate=$rate samples=$count expectedUs=${count * 1_000_000 / rate} encodedUs=$duration elapsedMs=$elapsed bytes=${target.length()}")
    } finally {
      extractor.release()
    }
    if (args.size < 4) return
    val original = target.readBytes()
    fun reject(label: String, op: () -> Unit) {
      val error = runCatching { op() }.exceptionOrNull()
      check(error is IOException || error is RuntimeException) { "Did not reject $label: $error" }
      println("PASS rejected $label: ${error.javaClass.simpleName}")
    }
    reject("overwrite") { AacEncoder.encode(Tone(rate, count * 2, chunk), rate, count, target) }
    check(target.readBytes().contentEquals(original))
    reject("wrong rate") { AacEncoder.verify(target, if (rate == 16000) 48000 else 16000, count) }
    reject("wrong duration") { AacEncoder.verify(target, rate, count + rate * 2L) }
    RandomAccessFile(target, "rw").use { it.setLength(original.size / 2L) }
    reject("truncated M4A") { AacEncoder.verify(target, rate, count) }
    check(target.delete())
    reject("truncated PCM") { AacEncoder.encode(Tone(rate, count * 2 - 1, chunk), rate, count, target) }
    check(target.delete())
    reject("trailing PCM") { AacEncoder.encode(Tone(rate, count * 2 + 1, chunk), rate, count, target) }
    check(target.delete())
    var calls = 0
    reject("cancelled") {
      AacEncoder.encode(Tone(rate, count * 2, chunk), rate, count, target) { ++calls > 4 }
    }
    check(target.delete())
    AacEncoder.encode(Tone(rate, count * 2, chunk), rate, count, target)
    println("PASS retry")
  }
}
