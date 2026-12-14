package plus.aimo.hearth.recorder

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class HearthRecorderModule : Module() {
  private val control = Executors.newSingleThreadExecutor()
  private val encoder = Executors.newSingleThreadExecutor()
  private var storage: RecordingStore? = null
  private val playback = Executors.newSingleThreadExecutor()
  private val previewGeneration = AtomicLong()
  @Volatile private var destroyed = false
  @Volatile private var background = false
  @Volatile private var active: Capture? = null
  @Volatile private var encoding: Pair<String, String>? = null
  @Volatile private var percent = 0.0

  private fun foreground(): Boolean {
    if (destroyed || background) return false
    val current = appContext.currentActivity ?: return false
    return !current.isFinishing && !current.isDestroyed && current.hasWindowFocus()
  }

  private fun background() {
    background = true
    previewGeneration.incrementAndGet()
    active?.pause("已离开前台，录音暂停。请确认后继续。")
  }

  override fun definition() = ModuleDefinition {
    Name("HearthRecorder")
    OnActivityEntersForeground { background = false }
    OnActivityEntersBackground { background() }
    OnActivityDestroys { background() }
    OnDestroy {
      destroyed = true
      background()
      control.execute {
        runCatching { active?.finish() }
        active = null
      }
      control.shutdown()
      playback.shutdown()
      encoder.shutdownNow()
    }
    Function("progress") { user: String, id: String ->
      if (encoding == (user to id)) percent else 0.0
    }
    AsyncFunction("execute") { command: String, user: String, id: String, json: String, promise: Promise ->
      val ctx = appContext.reactContext?.applicationContext
      if (ctx == null || destroyed) {
        reject(promise, CaptureError("录音组件尚未就绪。"))
        return@AsyncFunction
      }
      // Status and cancellation never wait behind filesystem operations or encoding.
      if (command == "status") {
        promise.resolve(current(user, id)?.status()?.toString() ?: "null")
        return@AsyncFunction
      }
      if (command in listOf("stopPreview", "discard", "markDeleting", "start")) previewGeneration.incrementAndGet()
      if (command == "stopPreview") {
        promise.resolve("null")
        return@AsyncFunction
      }
      if ((command == "start" && encoding != null) || (command == "prepare" && active != null)) {
        reject(promise, CaptureError("请等待录音或导出完成后再试。"))
        return@AsyncFunction
      }
      val generation = if (command == "preview") previewGeneration.incrementAndGet() else 0
      control.execute {
        try {
          check(!destroyed)
          require(UUID.fromString(user).toString() == user)
          if (command != "list") require(UUID.fromString(id).toString() == id)
          val args = JSONObject(json)
          val store = storage ?: RecordingStore(ctx).also { storage = it }
          val key = user to id
          if (encoding != null && (command == "start" || command == "prepare" ||
              (encoding == key && command !in listOf("preview", "get")))) {
            throw CaptureError("正在导出录音，请完成后再试。")
          }
          if (command == "prepare") {
            check(active == null)
            percent = 0.0
            encoding = key
            encoder.execute {
              try {
                val saved = try {
                  store.prepare(user, id) { percent = it }
                } finally { encoding = null }
                promise.resolve(saved.toString())
              } catch (e: Exception) { reject(promise, e) }
            }
          } else if (command == "preview") {
            check(active == null)
            playback.execute play@{
              try {
                if (previewGeneration.get() != generation || !foreground()) {
                  promise.resolve("null")
                  return@play
                }
                val (pcm, rate) = store.index(user, id)
                val group = pcm.parts.getOrNull(args.optInt("part", 0)) ?: throw CaptureError("没有可回听的音频。")
                playPcm(group, rate, args.optLong("seekMs", 0L)) {
                  previewGeneration.get() != generation || !foreground()
                }
                promise.resolve("null")
              } catch (e: Exception) { reject(promise, e) }
            }
          } else {
            val result = dispatch(ctx, store, command, user, id, args)
            promise.resolve(result?.toString() ?: "null")
          }
        } catch (e: Exception) { reject(promise, e) }
      }
    }
  }

  private fun current(user: String, id: String) = active?.takeIf { it.id == id && it.user == user }

  private fun reject(promise: Promise, e: Exception) {
    val message = when (e) {
      is CaptureError -> e.message
      is SecurityException -> "请检查麦克风权限后再试。"
      else -> "操作未完成，请检查麦克风权限和本机存储空间。"
    }
    promise.reject("HEARTH_RECORDING", "围炉提示：$message", null)
  }

  private fun dispatch(
    context: Context, store: RecordingStore, name: String, user: String, id: String, args: JSONObject
  ): Any? {
    val capture = current(user, id)
    if (capture != null) {
      when (name) {
        "get" -> return null
        "pause" -> {
          capture.pause()
          capture.drain()
          return capture.status()
        }
        "resume" -> {
          capture.begin(context)
          return capture.status()
        }
        "noteReminder" -> store.reminder(user, id, capture.captured)
        "stop" -> {
          capture.finish()
          active = null
          return store.finish(capture, args.optBoolean("interrupted"))
        }
        else -> throw CaptureError("请先结束录音。")
      }
      return null
    }
    when (name) {
      "start" -> {
        if (active != null) throw CaptureError("已有录音正在进行。")
        for (rate in listOf(16000, 48000)) {
          store.create(user, id, args, rate)
          val session = Capture(user, id, rate, store.dir(user, id), ::foreground)
          active = session
          try {
            session.begin(context)
            return session.status()
          } catch (error: Exception) {
            session.finish()
            active = null
            // Only retry before the microphone has delivered any valid samples.
            if (session.captured > 0L) throw error
            store.discard(user, id)
            if (rate == 48000 || !foreground()) throw error
          }
        }
      }
      "list" -> {
        val rows = JSONArray()
        for (entry in store.ids(user)) {
          if (current(user, entry) != null) continue
          // A quarantined directory must never prevent other recordings from being recovered.
          runCatching { store.get(user, entry) }.getOrNull()?.let { rows.put(it) }
        }
        return rows
      }
      "get", "stop" -> return store.get(user, id)
      "freeze" -> store.freeze(user, id, args.getString("md5"), args.getLong("sizeBytes"))
      "markDeleting" -> store.deleting(user, id)
      "discard" -> store.discard(user, id)
      else -> throw CaptureError("录音已停止，请返回列表查看本机录音。")
    }
    return null
  }
}
