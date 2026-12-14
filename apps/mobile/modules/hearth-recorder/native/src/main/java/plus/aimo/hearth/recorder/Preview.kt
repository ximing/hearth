package plus.aimo.hearth.recorder

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.SystemClock

/** Read one contiguous, checksum-verified part. No cache copy, even on a full disk. */
internal fun playPcm(
  blocks: List<PcmBlock>,
  rate: Int,
  seekMs: Long,
  cancelled: () -> Boolean,
) {
  var skip = seekMs.coerceIn(0L, MAX_SECONDS * 1000L) * rate / 1000L * 2L
  val first = blocks.indexOfFirst {
    if (skip < it.bytes) true else {
      skip -= it.bytes
      false
    }
  }
  if (first < 0 || cancelled()) return
  val mono = AudioFormat.CHANNEL_OUT_MONO
  val pcm = AudioFormat.ENCODING_PCM_16BIT
  val chunk = ByteArray(rate / 25 * 2)
  val track = AudioTrack.Builder()
    .setAudioAttributes(AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
    .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setChannelMask(mono).setEncoding(pcm).build())
    .setTransferMode(AudioTrack.MODE_STREAM)
    .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(rate, mono, pcm), chunk.size * 4))
    .build()
  try {
    PcmInput(blocks.subList(first, blocks.size)).use { input ->
      if (skip > 0L) check(input.skip(skip) == skip)
      if (cancelled()) return
      track.play()
      var frames = 0L
      while (!cancelled()) {
        val n = input.read(chunk)
        if (n == -1) break
        var offset = 0
        while (offset < n && !cancelled()) {
          val wrote = track.write(chunk, offset, n - offset, AudioTrack.WRITE_BLOCKING)
          if (wrote <= 0) throw CaptureError("本机回听中断。")
          frames += wrote / 2
          offset += wrote
        }
      }
      val deadline = SystemClock.elapsedRealtime() + 2500
      while (!cancelled() && track.playbackHeadPosition < frames && SystemClock.elapsedRealtime() < deadline)
        Thread.sleep(10)
    }
  } finally {
    runCatching { track.pause(); track.flush() }
    track.release()
  }
}
