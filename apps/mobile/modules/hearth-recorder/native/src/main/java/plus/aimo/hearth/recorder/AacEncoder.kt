package plus.aimo.hearth.recorder

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.SystemClock
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.nio.ByteBuffer

/** One continuous PCM16LE mono stream. The caller owns the source and a private
 * scratch path, removes failed attempts, syncs the file and publishes atomically.
 * Never replace an existing export, especially after upload has been attempted.
 */
internal object AacEncoder {
  private const val MIME = MediaFormat.MIMETYPE_AUDIO_AAC
  private const val FRAME = 1024L // AAC-LC samples per access unit
  private const val EOS = MediaCodec.BUFFER_FLAG_END_OF_STREAM
  private const val CONFIG = MediaCodec.BUFFER_FLAG_CODEC_CONFIG
  private const val STALL_MS = 10_000L
  private fun us(samples: Long, rate: Int) = samples * 1_000_000L / rate

  private fun guard(cancelled: () -> Boolean) {
    if (Thread.currentThread().isInterrupted || cancelled()) {
      throw InterruptedIOException("Export cancelled")
    }
  }

  fun encode(
    input: InputStream, sampleRate: Int, samples: Long, target: File,
    cancelled: () -> Boolean = { false }
  ) {
    require(sampleRate == 16_000 || sampleRate == 48_000)
    require(samples in 1..sampleRate.toLong() * 18_000)
    guard(cancelled)
    if (!target.createNewFile()) throw IOException("Export already exists")
    val format = MediaFormat.createAudioFormat(MIME, sampleRate, 1).apply {
      setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
      setInteger(MediaFormat.KEY_BIT_RATE, 64_000)
      setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 8192)
    }
    val encoder = MediaCodec.createEncoderByType(MIME)
    try {
      encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      encoder.start()
      val muxer = MediaMuxer(target.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
      try {
        val pcm = ByteArray(8192)
        // Some AAC implementations don't flush their two-frame priming delay
        // on EOS, and some drop a partial final frame. Explicitly feed silence
        // through the pipeline and retain enough output to preserve the tail.
        val end = ((samples + FRAME - 1) / FRAME + 3) * FRAME
        val feedEnd = end + 2 * FRAME
        var position = 0L
        var written = 0L
        var track = -1
        pump(encoder, cancelled, feed = { index, buffer ->
          val timestamp = us(position, sampleRate)
          if (position == feedEnd) {
            if (input.read() != -1) throw IOException("Unexpected extra PCM")
            encoder.queueInputBuffer(index, 0, 0, timestamp, EOS)
            true
          } else {
            val count = minOf((feedEnd - position) * 2, pcm.size.toLong(), buffer.remaining().toLong()).toInt() and -2
            check(count > 0)
            val required = minOf(count.toLong(), (samples - position).coerceAtLeast(0) * 2).toInt()
            var offset = 0
            while (offset < required) {
              val bytes = input.read(pcm, offset, required - offset)
              if (bytes <= 0) throw IOException("Incomplete PCM")
              offset += bytes
            }
            if (required < count) pcm.fill(0, required, count)
            buffer.put(pcm, 0, count)
            encoder.queueInputBuffer(index, 0, count, timestamp, 0)
            position += count / 2
            false
          }
        }, formatChanged = {
          check(track == -1)
          track = muxer.addTrack(it)
          muxer.start()
        }, output = { index, info ->
          check(track >= 0)
          // AAC priming differs by device. Normalize the first timestamp to zero,
          // and round only the absolute position, never each frame's duration.
          if (written < end) {
            info.presentationTimeUs = us(written, sampleRate)
            muxer.writeSampleData(track, checkNotNull(encoder.getOutputBuffer(index)), info)
            written += FRAME
          }
        })
        check(written == end) { "Encoder produced $written of $end samples" }
        muxer.stop()
      } finally {
        muxer.release()
      }
    } finally {
      encoder.release()
    }
    verify(target, sampleRate, samples, cancelled)
  }

  fun verify(
    target: File, sampleRate: Int, samples: Long,
    cancelled: () -> Boolean = { false }
  ) {
    require(sampleRate == 16_000 || sampleRate == 48_000)
    require(samples in 1..sampleRate.toLong() * 18_000)
    guard(cancelled)
    val source = MediaExtractor()
    try {
      target.inputStream().use { source.setDataSource(it.fd) }
      check(source.trackCount == 1)
      val format = source.getTrackFormat(0)
      check(format.getString(MediaFormat.KEY_MIME) == MIME)
      check(format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) == 1)
      check(format.getInteger(MediaFormat.KEY_SAMPLE_RATE) == sampleRate)
      val duration = format.getLong(MediaFormat.KEY_DURATION)
      val expected = us(samples, sampleRate)
      val frameUs = us(FRAME, sampleRate)
      check(duration in (expected - 2_000)..(expected + 4 * frameUs + 2_000)) { "Invalid duration $duration for $expected" }
      source.selectTrack(0)
      // Decode to EOS in a bounded window at each end. Seeking near the last
      // frame alone could pass even when the end of mdat is missing.
      check(source.sampleTime in 0..2_000L)
      val tail = (duration - 10 * frameUs).coerceAtLeast(0)
      decode(source, format, if (tail == 0L) duration else null, frameUs, cancelled)
      if (tail > 0) {
        source.seekTo(tail, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        check(source.sampleTime in (tail - frameUs - 2_000)..(tail + 2_000))
        decode(source, format, duration, frameUs, cancelled)
      }
    } finally {
      source.release()
    }
    guard(cancelled)
  }

  private fun decode(
    source: MediaExtractor, format: MediaFormat, endUs: Long?, frameUs: Long, cancelled: () -> Boolean
  ) {
    val decoder = MediaCodec.createDecoderByType(MIME)
    try {
      decoder.configure(format, null, null, 0)
      decoder.start()
      var queued = 0
      var lastInput = -1L
      var lastDecoded = -1L
      pump(decoder, cancelled, feed = { index, buffer ->
        val at = source.sampleTime
        if (at < 0 || (endUs == null && queued >= 6)) {
          decoder.queueInputBuffer(index, 0, 0, lastInput + frameUs, EOS)
          true
        } else {
          check(queued < 16 && at > lastInput)
          val bytes = source.readSampleData(buffer, 0)
          check(bytes > 0)
          decoder.queueInputBuffer(index, 0, bytes, at, 0)
          lastInput = at
          queued++
          source.advance()
          false
        }
      }, formatChanged = {}, output = { _, info ->
        lastDecoded = info.presentationTimeUs
      })
      check(lastDecoded >= 0)
      if (endUs != null) {
        check(lastInput + frameUs >= endUs - 2_000)
        check(lastDecoded + 2 * frameUs >= endUs - 2_000)
      }
    } finally {
      decoder.release()
    }
  }

  /** Feed and drain in tandem. Never wait indefinitely for a stalled codec or
   * block the input side while it needs output buffers to be returned. */
  private inline fun pump(
    codec: MediaCodec, noinline cancelled: () -> Boolean,
    feed: (Int, ByteBuffer) -> Boolean, formatChanged: (MediaFormat) -> Unit,
    output: (Int, MediaCodec.BufferInfo) -> Unit
  ) {
    val info = MediaCodec.BufferInfo()
    var finishedInput = false
    var progress = SystemClock.elapsedRealtime()
    while (true) {
      guard(cancelled)
      val input = if (finishedInput) -1 else codec.dequeueInputBuffer(0)
      if (input >= 0) {
        val buffer = checkNotNull(codec.getInputBuffer(input))
        buffer.clear()
        finishedInput = feed(input, buffer)
      }
      val index = codec.dequeueOutputBuffer(info, if (input < 0) 2_000L else 0L)
      when {
        index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> formatChanged(codec.outputFormat)
        index >= 0 -> {
          try {
            if (info.size > 0 && info.flags and CONFIG == 0) output(index, info)
          } finally {
            codec.releaseOutputBuffer(index, false)
          }
          if (info.flags and EOS != 0) {
            check(finishedInput)
            return
          }
        }
      }
      val now = SystemClock.elapsedRealtime()
      if (input >= 0 || index >= 0) progress = now
      if (now - progress > STALL_MS) throw IOException("Audio codec stalled")
    }
  }
}
