package plus.aimo.hearth.tone

import android.media.AudioAttributes
import android.media.SoundPool
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// One short foreground sound effect. No audio focus, routing, recorder or audio
// session changes. SoundPool drops plays before decoding finishes and never
// restarts an interrupted sound on return to the foreground.
class HearthToneModule : Module() {
  private var pool: SoundPool? = null
  private var sample = 0

  override fun definition() = ModuleDefinition {
    Name("HearthTone")
    Function("prepare") { prepareTone() }
    Function("play") { playTone() }
    Function("release") { releaseTone() }
    OnActivityEntersBackground { releaseTone() }
    OnDestroy { releaseTone() }
  }

  @Synchronized
  private fun prepareTone() {
    if (pool != null) return
    val context = appContext.reactContext ?: return
    val attributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    val sounds = SoundPool.Builder().setMaxStreams(1).setAudioAttributes(attributes).build()
    pool = sounds
    sample = sounds.load(context, R.raw.hearth_hint, 1)
  }

  @Synchronized
  private fun playTone() {
    if (sample != 0) pool?.play(sample, 1f, 1f, 1, 0, 1f)
  }

  @Synchronized
  private fun releaseTone() {
    sample = 0
    val current = pool
    pool = null
    runCatching { current?.release() }
  }
}
