package plus.aimo.hearth.recorder

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaRecorder
import android.os.Build
import android.os.Process
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.math.log10

private const val MIC_ERROR = "麦克风暂不可用，已暂停，请检查权限或占用情况。"
private const val WRITE_ERROR = "本机录音写入失败，请检查可用空间。"
internal class Capture(
  val user: String,
  val id: String,
  val rate: Int,
  private val dir: File,
  private val foreground: () -> Boolean,
) {
  private val writer = PcmWriter(dir, UUID.fromString(id), rate, ::syncDirectory)
  private val max = MAX_SECONDS.toLong() * rate
  @Volatile private var state = "paused"
  @Volatile private var samples = 0L
  @Volatile private var level = -90.0
  @Volatile private var warning: String? = null
  @Volatile private var lowSpace = false
  @Volatile private var lastSound = 0L
  @Volatile private var lastRead = 0L
  @Volatile private var epoch = 0
  @Volatile private var reader: Thread? = null
  @Volatile private var sink: Thread? = null
  @Volatile private var watchdog: Thread? = null
  val interrupted get() = state == "interrupted"
  val saved get() = writer.saved
  val captured get() = samples

  fun status(): JSONObject {
    val current = state
    val msg = warning ?: when {
      current == "recording" && samples - saved > 3 * rate -> "写入较慢，正在保存本机录音。"
      lowSpace -> "剩余空间预计不足 10 分钟，请尽快结束并保存。"
      current == "recording" && SystemClock.elapsedRealtime() - lastSound > 30_000 -> "长时间未检测到声音，请检查麦克风。"
      else -> null
    }
    return JSONObject().put("id", id).put("state", current)
      .put("durationMs", samples * 1000L / rate).put("savedMs", saved * 1000L / rate)
      .put("metering", level).put("warning", msg ?: JSONObject.NULL)
  }

  @Synchronized
  fun pause(reason: String? = null) {
    if (state == "recording") {
      state = "paused"
      warning = reason
    }
  }

  @Synchronized
  private fun interrupt(reason: String) {
    state = "interrupted"
    warning = reason
  }

  // All joins happen on a control thread, never on the main or capture thread.
  fun drain() {
    for (worker in listOf(reader, sink, watchdog)) {
      worker?.join(6000)
      if (worker?.isAlive == true) throw CaptureError("正在保存已录内容，请稍后重试。")
    }
  }

  fun finish() {
    pause()
    drain()
    writer.close()
  }

  fun begin(context: Context) {
    drain()
    if (state != "paused") throw CaptureError("录音已中断，请保存已录内容。")
    if (!foreground()) throw CaptureError("请回到录音页并确认后开始。")
    if (remainingSeconds(dir.usableSpace, samples, rate) < 60)
      throw CaptureError("本机空间不足，请先清理存储空间。")
    val audio = openAudio(context)
    val generation = ++epoch
    val callback = object : AudioManager.AudioRecordingCallback() {
      override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
        if (Build.VERSION.SDK_INT >= 29 && epoch == generation && configs.any { it.isClientSilenced })
          pause(MIC_ERROR)
      }
    }
    fun release() {
      if (Build.VERSION.SDK_INT >= 29) runCatching { audio.unregisterAudioRecordingCallback(callback) }
      runCatching { audio.release() }
    }
    try {
      if (Build.VERSION.SDK_INT >= 29) audio.registerAudioRecordingCallback(context.mainExecutor, callback)
      warning = null
      lastRead = SystemClock.elapsedRealtime()
      lastSound = lastRead
      state = "recording"
      if (!foreground()) throw CaptureError("请回到录音页并确认后开始。")
      audio.startRecording()
      if (audio.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw CaptureError(MIC_ERROR)
    } catch (e: Exception) {
      pause()
      release()
      throw e
    }

    // One SPSC queue per run. A pause drains the queue and commits a partial block.
    val queue = ArrayBlockingQueue<ByteArray>(250)
    reader = thread(start = false, name = "Hearth mic") {
      try {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val buffer = ByteArray(rate / 50 * 2)
        while (state == "recording") {
          val read = audio.read(buffer, 0, buffer.size, AudioRecord.READ_NON_BLOCKING)
          if (read < 0 || read % 2 != 0) {
            pause(MIC_ERROR)
            break
          }
          if (read == 0) {
            Thread.sleep(5)
            continue
          }
          if (state != "recording") break
          val length = minOf(read.toLong(), (max - samples) * 2).toInt()
          if (!queue.offer(buffer.copyOf(length))) {
            interrupt("录音写入跟不上采集速度，已停止。")
            break
          }
          samples += length / 2
          lastRead = SystemClock.elapsedRealtime()
          var peak = 1
          for (i in 0 until length step 2) {
            val value = (buffer[i].toInt() and 255) or (buffer[i + 1].toInt() shl 8)
            peak = maxOf(peak, abs(value))
          }
          level = 20.0 * log10(peak / 32768.0)
          if (peak > 12) lastSound = lastRead
          if (samples == max) synchronized(this@Capture) {
            if (state == "recording") state = "limit"
          }
          if (read < buffer.size) Thread.sleep(5)
        }
      } catch (_: Exception) {
        pause(MIC_ERROR)
      } finally {
        runCatching { audio.stop() }
        release()
      }
    }
    val source = checkNotNull(reader)
    source.start()
    sink = thread(name = "Hearth disk") {
      try {
        while (source.isAlive || queue.isNotEmpty()) {
          val frame = queue.poll(30, TimeUnit.MILLISECONDS) ?: continue
          writer.append(frame, frame.size)
        }
        writer.commit()
      } catch (_: Exception) {
        interrupt(WRITE_ERROR)
      }
    }
    watchdog = thread(name = "Hearth monitor") {
      var nextSpaceCheck = 0L
      while (state == "recording") {
        val now = SystemClock.elapsedRealtime()
        when {
          !foreground() -> pause("已离开前台，请确认后继续。")
          samples - saved > rate * 5L -> interrupt("录音写入延迟过长，已停止。")
          now - lastRead > 3000 -> pause(MIC_ERROR)
          now >= nextSpaceCheck -> {
            val left = remainingSeconds(dir.usableSpace, samples, rate)
            lowSpace = left < 600
            if (left < 60) interrupt("本机可用空间不足，已停止录音。")
            nextSpaceCheck = now + 10_000L
          }
        }
        Thread.sleep(100)
      }
    }
  }

  @SuppressLint("MissingPermission")
  private fun openAudio(context: Context): AudioRecord {
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
      throw CaptureError("尚未获得麦克风权限。")
    val mono = AudioFormat.CHANNEL_IN_MONO
    val pcm = AudioFormat.ENCODING_PCM_16BIT
    val minimum = AudioRecord.getMinBufferSize(rate, mono, pcm)
    if (minimum <= 0) throw CaptureError(MIC_ERROR)
    val audio = AudioRecord.Builder()
      .setAudioSource(MediaRecorder.AudioSource.MIC)
      .setAudioFormat(AudioFormat.Builder().setEncoding(pcm).setSampleRate(rate).setChannelMask(mono).build())
      .setBufferSizeInBytes(maxOf(minimum * 4, rate * 2 / 5))
      .build()
    if (audio.state != AudioRecord.STATE_INITIALIZED || audio.sampleRate != rate || audio.channelCount != 1) {
      audio.release()
      throw CaptureError(MIC_ERROR)
    }
    return audio
  }
}
