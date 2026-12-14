package plus.aimo.hearth.recorder

import android.content.Context
import android.net.Uri
import android.system.Os
import android.system.OsConstants
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.UUID
import java.util.zip.CRC32

internal fun syncDirectory(dir: File) {
  check(dir.isDirectory)
  val fd = Os.open(dir.path, OsConstants.O_RDONLY, 0)
  try { Os.fsync(fd) } finally { Os.close(fd) }
}

private fun ensureDir(dir: File) {
  if (dir.isDirectory) return
  val parent = checkNotNull(dir.parentFile)
  ensureDir(parent)
  check(dir.mkdir() || dir.isDirectory)
  syncDirectory(parent)
}

private fun md5(file: File): String {
  val digest = MessageDigest.getInstance("MD5")
  file.inputStream().use { input ->
    val buffer = ByteArray(65536)
    while (true) {
      val n = input.read(buffer)
      if (n < 0) break
      digest.update(buffer, 0, n)
    }
  }
  return digest.digest().joinToString("") { "%02x".format(it) }
}

private fun checksum(text: String) = CRC32().apply { update(text.toByteArray()) }.value
private val keys = listOf("id", "startedAt", "title", "memberIds", "settingsVersion",
  "spaceId", "spaceName", "partnerName")

internal class RecordingStore(private val context: Context) {
  // Production and test use different app sandboxes. Avoid filesystem paths supplied by JS.
  private fun root(user: String) = File(context.noBackupFilesDir, "recordings/${UUID.fromString(user)}")
  fun dir(user: String, id: String) = File(root(user), UUID.fromString(id).toString())
  private fun export(user: String, id: String) =
    File(context.filesDir, "hearth-audio/${UUID.fromString(user)}/${UUID.fromString(id)}.m4a")
  private fun file(dir: File) = AtomicFile(File(dir, "journal.json"))

  fun ids(user: String) = root(user).listFiles().orEmpty().filter {
    it.isDirectory && runCatching { UUID.fromString(it.name).toString() == it.name }.getOrDefault(false)
  }.map { it.name }

  @Synchronized
  private fun write(dir: File, meta: JSONObject) {
    val atomic = file(dir)
    val body = meta.toString()
    val bytes = JSONObject().put("body", body).put("crc", checksum(body)).toString().toByteArray()
    val out = atomic.startWrite()
    try {
      out.write(bytes)
      out.fd.sync()
      atomic.finishWrite(out)
    } catch (error: Exception) {
      atomic.failWrite(out)
      throw error
    }
    syncDirectory(dir)
    // Some AtomicFile versions log rename failures. Verify before reporting a transition.
    check(atomic.readFully().contentEquals(bytes))
  }

  @Synchronized
  private fun read(user: String, id: String): JSONObject? {
    val dir = dir(user, id)
    if (!dir.isDirectory) return null
    val meta = try {
      val envelope = JSONObject(String(file(dir).readFully()))
      val body = envelope.getString("body")
      check(envelope.getLong("crc") == checksum(body))
      JSONObject(body)
    } catch (_: Exception) {
      throw CaptureError("本机录音清单损坏，已隔离原件。")
    }
    check(meta.getInt("version") == 1 && meta.getString("user") == user && meta.getString("id") == id)
    return meta
  }

  private fun required(user: String, id: String) =
    read(user, id) ?: throw CaptureError("找不到这条本机录音。")

  fun create(user: String, id: String, draft: JSONObject, rate: Int) {
    val dir = dir(user, id)
    require(draft.getString("id") == id && !dir.exists() && !export(user, id).exists())
    val meta = JSONObject(draft, keys.toTypedArray()).put("version", 1).put("user", user)
      .put("state", "recording").put("rate", rate).put("attempted", false)
    ensureDir(dir)
    write(dir, meta)
  }

  fun reminder(user: String, id: String, sample: Long) {
    val m = required(user, id)
    val markers = m.optJSONArray("reminders") ?: JSONArray()
    val bucket = sample / (600 * m.getInt("rate"))
    if (bucket > 0 && bucket > m.optLong("reminderBucket", 0L)) {
      write(dir(user, id), m.put("reminderBucket", bucket).put("reminders", markers.put(sample)))
    }
  }

  fun finish(c: Capture, interrupted: Boolean): JSONObject {
    val dir = dir(c.user, c.id)
    val m = required(c.user, c.id)
    if (c.saved == 0L || c.interrupted || interrupted || c.saved != c.captured) return recover(dir, m)
    val record = m.put("state", "pending").put("samples", c.saved).put("parts", 1)
    write(dir, record)
    return project(record)
  }

  private fun recover(dir: File, m: JSONObject): JSONObject {
    val scan = scanPcm(dir, UUID.fromString(m.getString("id")), m.getInt("rate"))
    m.put("state", "recovered").put("samples", scan.samples).put("parts", scan.parts.size)
    // Even a full disk cannot prevent recovery reads. Leave the old recording marker on failure.
    runCatching { write(dir, m) }
    return project(m)
  }

  private fun project(m: JSONObject): JSONObject {
    val target = export(m.getString("user"), m.getString("id"))
    val count = m.optInt("parts", 0)
    val entry = JSONObject(m, keys.toTypedArray())
      .put("native", true).put("state", m.getString("state"))
      .put("attempted", m.optBoolean("attempted"))
      .put("durationMs", m.optLong("samples", 0L) * 1000L / m.getInt("rate"))
      .put("parts", count).put("gap", count > 1).put("uri", "")
    if (m.has("md5") && target.isFile && target.length() == m.getLong("sizeBytes")) {
      entry.put("uri", Uri.fromFile(target).toString())
        .put("md5", m.getString("md5")).put("sizeBytes", target.length())
    }
    return entry
  }

  fun get(user: String, id: String): JSONObject? {
    val m = read(user, id) ?: return null
    return when (m.getString("state")) {
      "done" -> { discard(user, id); null }
      "recording" -> {
        val result = recover(dir(user, id), m)
        if (result.getInt("parts") == 0 && dir(user, id).listFiles().orEmpty().none {
            it.extension == "pcm" && it.length() > 0
          }) {
          discard(user, id)
          null
        } else result
      }
      else -> project(m)
    }
  }

  // Cache only offsets, never PCM. The reader revalidates each block prior to use.
  private val indexLock = Any()
  private var recent: Pair<File, RecoveredPcm>? = null

  fun index(user: String, id: String): Pair<RecoveredPcm, Int> {
    val m = required(user, id)
    check(m.getString("state") in listOf("pending", "recovered"))
    val rate = m.getInt("rate")
    val dir = dir(user, id)
    return synchronized(indexLock) {
      val pcm = recent?.takeIf { it.first == dir }?.second
        ?: scanPcm(dir, UUID.fromString(id), rate).also { recent = dir to it }
      pcm to rate
    }
  }

  fun prepare(user: String, id: String, progress: (Double) -> Unit): JSONObject {
    val m = required(user, id)
    check(m.getString("state") in listOf("pending", "recovered"))
    val target = export(user, id)
    val rate = m.getInt("rate")
    val samples = m.getLong("samples")
    if (m.optInt("parts") != 1 || samples <= 0L)
      throw CaptureError("录音不完整，已保留可回听的原件。")
    if (target.isFile && m.has("md5") && target.length() == m.getLong("sizeBytes") && md5(target) == m.getString("md5"))
      return project(m)
    if (m.getBoolean("attempted"))
      throw CaptureError("录音与首次上传的文件不一致，请保留原件。")
    ensureDir(target.parentFile!!)
    val scratch = File(target.parentFile, target.name + ".part")
    if (scratch.exists()) check(scratch.delete())
    if (target.exists()) {
      // A crash between rename and journal commit may leave a valid unsigned export.
      if (m.has("md5") || runCatching { AacEncoder.verify(target, rate, samples) }.isFailure) check(target.delete())
    }
    if (!target.exists()) {
      if (target.parentFile!!.usableSpace < 12_000_000 + samples * 9600L / rate)
        throw CaptureError("本机空间不足，原声仍在，请清理空间后重新导出。")
      val (pcm, _) = index(user, id)
      if (pcm.gap || pcm.samples != samples || pcm.damagedTail && m.getString("state") != "recovered") {
        recover(dir(user, id), m)
        throw CaptureError("检测到录音中断，请核对本机找回的原声。")
      }
      try {
        PcmInput(pcm.parts.single()) { progress(it.toDouble() / samples * 0.95) }.use {
          AacEncoder.encode(it, rate, samples, scratch)
        }
        RandomAccessFile(scratch, "rw").use { it.fd.sync() }
        Os.rename(scratch.path, target.path)
        syncDirectory(target.parentFile!!)
      } finally {
        scratch.delete()
      }
    }
    write(dir(user, id), m.put("md5", md5(target)).put("sizeBytes", target.length()))
    return project(m)
  }

  fun freeze(user: String, id: String, digest: String, bytes: Long) {
    val m = required(user, id)
    val target = export(user, id)
    if (m.getString("state") !in listOf("pending", "recovered") ||
      m.optString("md5") != digest || m.optLong("sizeBytes") != bytes ||
      !target.isFile || target.length() != bytes || md5(target) != digest)
      throw CaptureError("本机录音校验失败，未提交上传。")
    write(dir(user, id), m.put("attempted", true).put("state", "pending"))
  }

  fun deleting(user: String, id: String) {
    val m = read(user, id) ?: return
    if (m.getString("state") != "done") write(dir(user, id), m.put("state", "deleting"))
  }

  fun discard(user: String, id: String) {
    val dir = dir(user, id)
    val m = read(user, id) ?: return
    if (m.getString("state") != "done") write(dir, m.put("state", "done"))
    synchronized(indexLock) { if (recent?.first == dir) recent = null }
    val target = export(user, id)
    for (f in listOf(target, File(target.parentFile, target.name + ".part"))) {
      check(!f.exists() || f.delete())
    }
    target.parentFile?.takeIf { it.isDirectory }?.let(::syncDirectory)
    // Keep the durable terminal marker until the very last local byte is removed.
    dir.listFiles()?.filterNot { it.name == "journal.json" }?.forEach { check(it.delete()) }
      ?: throw CaptureError("暂时无法清理本机录音。")
    syncDirectory(dir)
    check(File(dir, "journal.json").delete())
    check(dir.delete())
    syncDirectory(dir.parentFile!!)
  }
}
