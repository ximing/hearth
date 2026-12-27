import { abilityAccessCtrl, bundleManager, common } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'
import { media } from '@kit.MediaKit'
import { audio } from '@kit.AudioKit'
import { vibrator } from '@kit.SensorServiceKit'
import { Capture } from '../core/Capture'
import { Journal, preference, savePreference } from '../core/Journal'
import { RecordItem } from '../core/Policy'
import { clock, Draft, remaining } from '../core/Model'
import { ReminderClock, reminderKey, RECORDING_LIMIT_MS, recordingAction } from '../core/Reminder'
import { whenHidden } from '../core/Lifecycle'
import { DialogScope } from '../components/Dialog'
import { action, link, heading, note, ink, green, mint, warm, soft } from '../components/Style'

export async function permission(context: common.UIAbilityContext): Promise<boolean> {
  try {
    const result = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(context, ['ohos.permission.MICROPHONE'])
    return result.authResults[0] === 0
  } catch { return false }
}

export function hasMicPermission(): boolean {
  try {
    const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION)
    const status = abilityAccessCtrl.createAtManager()
      .checkAccessTokenSync(info.appInfo.accessTokenId, 'ohos.permission.MICROPHONE')
    return status === abilityAccessCtrl.GrantStatus.PERMISSION_GRANTED
  } catch { return false }
}

const ticks: number[] = Array.from({ length: 36 }, (_: number, i: number) => i)

@Component
export struct Ritual {
  journal?: Journal
  @Prop draft: Draft
  @Prop notice: string
  @Prop automatic: boolean
  @Prop initialDenied: boolean = false
  onDone: (row?: RecordItem, notice?: string) => void = () => {}
  setBack: (handler: () => boolean) => void = () => {}
  @State private phase: string = 'waiting'
  @State private seconds: number = 600
  @State private elapsed: number = 0
  @State private saved: number = 0
  @State private warning: string = ''
  @State private levels: number[] = ticks.map(() => 0)
  @State private reminder: boolean = true
  @State private minutes: number = 0
  @State private compact: boolean = false
  @State private shallow: boolean = false
  @State private busy: boolean = false
  private end: number = Date.now() + 600000
  private timer: number = -1
  private pulseTimer: number = -1
  private ringTimer: number = -1
  private ringUntil: number = 0
  private clock: ReminderClock = new ReminderClock()
  private capture?: Capture
  @State private row: RecordItem | undefined = undefined
  private pool?: media.SoundPool
  private sound: number = -1
  private hintPool?: media.SoundPool
  private hint: number = -1
  private chimeGen: number = 0
  private hintGen: number = 0
  private rawFds: Set<string> = new Set()
  private ctx?: common.UIAbilityContext
  private dialogs: DialogScope = new DialogScope()
  @State private denied: boolean = false
  private alive: boolean = true
  private interrupted: boolean = false
  private guard: number = 0
  private alerting: boolean = false
  private finishNotice: string = ''

  private host(): common.UIAbilityContext {
    if (!this.ctx) this.ctx = this.getUIContext().getHostContext() as common.UIAbilityContext
    return this.ctx
  }

  private foreground(): boolean { return this.alive && AppStorage.get<boolean>('hearth.active') !== false }

  aboutToAppear(): void {
    this.ctx = this.getUIContext().getHostContext() as common.UIAbilityContext
    this.denied = this.initialDenied
    this.setBack(() => { this.leave(); return true })
    whenHidden(() => this.interrupt())
    this.keepAwake(true)
    try { this.reminder = preference(this.host(), reminderKey(this.journal!.owner)) !== 'off' } catch {}
    this.loadTone('chime.wav', false)
    this.timer = setInterval(() => this.poll(), 150)
  }

  aboutToDisappear(): void {
    this.alive = false
    whenHidden()
    this.dialogs.dismiss()
    this.alerting = false
    this.keepAwake(false)
    clearInterval(this.timer)
    clearTimeout(this.pulseTimer)
    clearTimeout(this.ringTimer)
    this.pulseTimer = -1
    this.ringTimer = -1
    try { vibrator.stopVibration().catch(() => {}) } catch {}
    if (this.capture) this.capture.stop().catch(() => {})
    this.releaseTone(false)
    this.releaseTone(true)
  }

  private closeRaw(name: string): void {
    if (!this.rawFds.has(name)) return
    this.rawFds.delete(name)
    try { this.ctx?.resourceManager.closeRawFd(name).catch(() => {}) } catch {}
  }

  private releaseTone(hint: boolean): void {
    if (hint) {
      this.hintGen++
      const pool = this.hintPool
      this.hintPool = undefined
      this.hint = -1
      this.closeRaw('hearth_hint.wav')
      pool?.release().catch(() => {})
    } else {
      this.chimeGen++
      const pool = this.pool
      this.pool = undefined
      this.sound = -1
      this.closeRaw('chime.wav')
      pool?.release().catch(() => {})
    }
  }

  private async keepAwake(value: boolean): Promise<void> {
    try {
      const ctx = this.ctx
      if (!ctx) return
      const main = await window.getLastWindow(ctx)
      if (value && !this.alive) return
      await main.setWindowKeepScreenOn(value)
    } catch {
      if (value && this.alive) this.warning = '暂时无法保持屏幕常亮。请避免锁屏，离开前台将暂停录音。'
    }
  }

  private async loadTone(name: string, hint: boolean): Promise<void> {
    const gen = hint ? ++this.hintGen : ++this.chimeGen
    const stale = (): boolean => !this.alive || gen !== (hint ? this.hintGen : this.chimeGen)
    let pool: media.SoundPool | undefined = undefined
    try {
      pool = await media.createSoundPool(1, { usage: audio.StreamUsage.STREAM_USAGE_MUSIC, rendererFlags: 0 })
      if (stale()) {
        pool.release().catch(() => {})
        return
      }
      if (hint) {
        this.hintPool = pool
        this.hint = -1
      } else {
        this.pool = pool
        this.sound = -1
      }
      pool.on('loadComplete', (id: number) => {
        this.closeRaw(name)
        if (stale()) return
        if (hint) this.hint = id
        else this.sound = id
      })
      pool.on('error', () => {
        this.closeRaw(name)
      })
      const ctx = this.ctx
      if (!ctx) return
      const file = await ctx.resourceManager.getRawFd(name)
      this.rawFds.add(name)
      if (stale()) {
        this.closeRaw(name)
        return
      }
      await pool.load(file.fd, file.offset, file.length)
    } catch {
      this.closeRaw(name)
      if (pool && (hint ? this.hintPool === pool : this.pool === pool)) {
        this.releaseTone(hint)
      }
    }
  }

  private async tone(hint: boolean = false): Promise<boolean> {
    const pool = hint ? this.hintPool : this.pool
    const sound = hint ? this.hint : this.sound
    if (!pool || sound < 0 || !this.foreground()) return false
    try { await pool.play(sound); return true } catch { return false }
  }

  private pulse(): void {
    if (!this.alive || this.phase !== 'ringing' || !this.foreground()) return
    try { vibrator.startVibration({ type: 'time', duration: 170 }, { usage: 'notification' }).catch(() => {}) } catch {}
  }

  private async ring(): Promise<void> {
    this.phase = 'ringing'
    this.warning = ''
    if (this.alerting || this.dialogs.isOpen()) this.automatic = false
    this.dialogs.dismiss()
    this.alerting = false
    this.pulse()
    clearTimeout(this.pulseTimer)
    this.pulseTimer = setTimeout(() => {
      this.pulseTimer = -1
      this.pulse()
    }, 280)
    const audible = await this.tone()
    if (!this.alive || this.phase !== 'ringing') return
    clearTimeout(this.ringTimer)
    this.ringTimer = setTimeout(() => {
      this.ringTimer = -1
      if (!this.alive || this.phase !== 'ringing') return
      this.releaseTone(false)
      this.phase = 'ready'
      if (audible && this.automatic && this.foreground() && !this.alerting) this.record(true)
    }, 1950)
  }

  private poll(): void {
    if (this.phase === 'waiting') {
      this.seconds = remaining(this.end, Date.now())
      if (!this.seconds) this.ring()
      return
    }
    if (this.phase !== 'recording' || !this.capture || this.busy) return
    try {
      const state = this.capture.status()
      this.elapsed = state.durationMs
      this.saved = state.savedMs
      this.warning = state.warning
      this.levels = [...this.levels.slice(1), state.level]
      const next = recordingAction(state.reason, this.elapsed)
      if (next === 'recover' || next === 'finish') {
        this.interrupted = next === 'recover'
        const reason = state.warning || (next === 'finish'
          ? '录音已达 5 小时上限，已自动结束并保存。'
          : '录音已中断，已自动结束并保留本机原声。')
        this.finish(reason)
        return
      }
      if (next === 'pause') {
        this.pause(state.warning || '录音已暂停，请确认后继续。')
        return
      }
      const hit = this.clock.observe(this.elapsed, this.reminder && this.foreground())
      if (hit !== null) {
        this.minutes = hit
        this.ringUntil = Date.now() + 2600
        this.tone(true)
      } else if (Date.now() > this.ringUntil) this.minutes = 0
    } catch {
      this.interrupted = true
      this.finish('录音遇到异常，已自动结束并保留本机原声。')
    }
  }

  private interrupt(): void {
    this.guard++
    this.automatic = false
    this.minutes = 0
    this.ringUntil = 0
    this.releaseTone(true)
    if (this.phase === 'recording') this.pause('已离开前台，录音暂停。请确认后继续。')
    else if (this.phase === 'starting' && this.capture) this.capture.pause().catch(() => {})
    else if (this.phase === 'waiting') this.warning = '已离开过前台，到时请手动确认。'
  }

  private async requestSettings(): Promise<void> {
    if (this.busy || !this.foreground()) return
    this.busy = true
    try {
      const result = await abilityAccessCtrl.createAtManager().requestPermissionOnSetting(this.host(), ['ohos.permission.MICROPHONE'])
      if (!this.alive) return
      this.denied = result[0] !== 0
      this.warning = this.denied ? '尚未允许使用麦克风。' : '已允许使用麦克风，请确认后再开始录音。'
    } catch {
      if (this.alive) this.warning = '请在系统设置中允许围炉使用麦克风，再重试录音。'
    } finally { this.busy = false }
  }

  private async record(automatic: boolean = false): Promise<void> {
    if (this.busy || this.phase !== 'ready' || !this.foreground() || !this.journal) return
    this.phase = 'starting'
    this.busy = true
    const guard = this.guard
    try {
      const granted = automatic ? hasMicPermission() : await permission(this.host())
      if (!this.alive) return
      this.denied = !granted
      if (this.denied) {
        this.warning = '尚未取得麦克风权限，可在系统设置中允许围炉使用麦克风。'
        this.phase = 'ready'
        return
      }
      if (guard !== this.guard || !this.foreground()) {
        this.warning = '准备期间离开了应用，请重新确认。'
        this.phase = 'ready'
        return
      }
      this.row = await this.journal!.beginAsync(this.draft)
      if (!this.alive || guard !== this.guard || !this.foreground()) {
        try {
          const scan = await Capture.scan(this.journal!.dir(this.row.id))
          await this.journal!.finishAsync(this.row, scan, true)
          if (!scan.durationMs && !scan.damagedTail) await this.journal!.remove(this.row.id)
        } catch {}
        this.row = undefined
        if (this.alive) {
          this.warning = '准备期间离开了应用，请重新确认。'
          this.phase = 'ready'
        }
        return
      }
      this.capture = new Capture(this.journal!.dir(this.row.id))
      await this.capture.start()
      if (!this.alive) {
        this.capture.stop().catch(() => {})
        this.capture = undefined
        return
      }
      this.releaseTone(false)
      if (this.reminder) this.loadTone('hearth_hint.wav', true)
      this.clock.start(this.row.id, 0)
      this.warning = ''
      this.phase = 'recording'
    } catch (e) {
      if (!this.alive) return
      this.warning = e instanceof Error && /[一-龥]/.test(e.message) ? e.message : '无法开始录音，请检查存储空间或麦克风权限。'
      this.capture = undefined
      if (this.row) {
        try {
          const scan = await Capture.scan(this.journal!.dir(this.row.id))
          await this.journal!.finishAsync(this.row, scan, true)
          if (!scan.durationMs && !scan.damagedTail) await this.journal!.remove(this.row.id)
        } catch {}
        this.row = undefined
      }
      this.phase = 'ready'
    } finally { this.busy = false }
    if (!this.alive) return
    if (this.phase === 'recording' && (guard !== this.guard || !this.foreground())) {
      this.pause('录音已暂停。请确认后继续。')
    }
  }

  private async pause(reason: string = ''): Promise<void> {
    if (!this.capture || this.phase !== 'recording') return
    this.phase = 'paused'
    this.clock.stop()
    this.busy = true
    this.minutes = 0
    this.ringUntil = 0
    this.releaseTone(true)
    this.warning = reason
    try {
      await this.capture.pause()
      if (!this.alive) return
      const state = this.capture.status()
      this.saved = state.savedMs
      this.elapsed = state.durationMs
      const next = recordingAction(state.reason, this.elapsed)
      if (next === 'recover') {
        this.interrupted = true
        if (state.warning) this.warning = state.warning
      }
    } catch {
      this.interrupted = true
      if (this.alive) this.warning = '原声可能不完整，请结束并回听。'
    } finally { this.busy = false }
    if (!this.alive) return
    if (this.interrupted || this.elapsed >= RECORDING_LIMIT_MS) {
      const finishReason = this.interrupted
        ? (this.warning || '原声可能不完整，已自动结束并保留本机原声。')
        : '录音已达 5 小时上限，已自动结束并保存。'
      this.finish(finishReason)
    }
  }

  private async resume(): Promise<void> {
    if (!this.capture || !this.row || this.busy || !this.foreground()) return
    const guard = this.guard
    this.busy = true
    this.phase = 'starting'
    let autoFinishReason = ''
    try {
      await this.capture.resume()
      if (!this.alive) return
      if (this.reminder && !this.hintPool) this.loadTone('hearth_hint.wav', true)
      this.clock.start(this.row.id, this.elapsed)
      this.phase = 'recording'
      this.warning = ''
    } catch (e) {
      if (!this.alive) return
      if (guard !== this.guard || !this.foreground()) {
        this.warning = '已离开前台，录音暂停。请确认后继续。'
        this.phase = 'paused'
      } else {
        const msg = e instanceof Error && /[一-龥]/.test(e.message) ? e.message : ''
        let next = 'pause'
        let statusWarning = ''
        try {
          const state = this.capture.status()
          this.saved = state.savedMs
          this.elapsed = state.durationMs
          statusWarning = state.warning
          next = recordingAction(state.reason, this.elapsed)
        } catch {
          next = 'recover'
        }
        if (next === 'recover' || next === 'finish') {
          this.interrupted = true
          autoFinishReason = statusWarning || msg || (next === 'finish'
            ? '录音已达 5 小时上限，已自动结束并保存。'
            : '录音已中断，已自动结束并保留本机原声。')
          this.warning = autoFinishReason
          this.phase = 'paused'
        } else {
          this.warning = msg || statusWarning || '暂时无法继续，请检查麦克风与存储空间。'
          this.phase = 'paused'
        }
      }
    } finally { this.busy = false }
    if (!this.alive) return
    if (autoFinishReason) {
      this.finish(autoFinishReason)
      return
    }
    if (this.phase === 'recording' && (guard !== this.guard || !this.foreground())) {
      this.pause('录音已暂停。请确认后继续。')
    }
  }

  private async finish(reason: string = ''): Promise<void> {
    if (!this.row || this.busy) return
    if (reason) this.finishNotice = reason
    this.dialogs.dismiss()
    this.alerting = false
    this.busy = true
    this.phase = 'saving'
    this.clock.stop()
    this.minutes = 0
    this.ringUntil = 0
    this.releaseTone(false)
    this.releaseTone(true)
    try {
      const scan = this.capture ? await this.capture.stop() : await Capture.scan(this.journal!.dir(this.row.id))
      this.capture = undefined
      await this.journal!.finishAsync(this.row, scan, this.interrupted || !this.foreground())
      if (!this.alive) return
      this.onDone(this.row, this.finishNotice || undefined)
    } catch {
      this.capture = undefined
      this.interrupted = true
      if (!this.alive) return
      this.warning = '原声仍在本机，请检查存储空间后重试保存。'
      this.phase = 'retry'
    } finally { this.busy = false }
  }

  private leave(): void {
    if (this.busy) return
    if (this.dialogs.isOpen()) {
      this.dialogs.dismiss()
      this.alerting = false
      return
    }
    if (this.alerting) return
    if (this.phase === 'retry') { this.finish(this.finishNotice); return }
    const recording = !!this.row
    if (!recording && this.phase === 'ready') {
      this.releaseTone(false)
      this.onDone()
      return
    }
    if (!recording && this.phase !== 'waiting') return
    this.alerting = true
    this.dialogs.show(this.getUIContext(), {
      title: recording ? '结束这次对话？' : '取消这次围炉？',
      message: recording ? '原声先保存在本机，随后上传。' + this.notice : '取消后不会提醒或录音。',
      cancelLabel: '返回',
      confirmLabel: recording ? '结束并保存' : '取消计时',
      onCancel: () => { this.alerting = false },
      onConfirm: () => {
        this.alerting = false
        if (!this.alive || this.phase === 'saving') return
        if (recording) this.finish()
        else this.onDone()
      }
    })
  }

  private statusLabel(): string {
    if (this.phase === 'paused') return '已暂停'
    if (this.phase === 'recording') return this.minutes ? '已聊 ' + this.minutes + ' 分钟' : '正在录音'
    if (this.phase === 'retry') return '原声仍在本机'
    if (this.phase === 'saving') return '正在保存原声'
    if (this.phase === 'starting') return '准备麦克风'
    return this.phase === 'waiting' ? '静心时刻 · 不录音' : '可以开聊了'
  }

  @Builder meter() {
    if (!this.shallow) {
      Row({ space: 3 }) {
        ForEach(ticks, (i: number) => {
          Column().layoutWeight(1).height(3 + (this.compact ? 34 : 67) * (this.levels[i] || 0)).borderRadius(3)
            .backgroundColor(this.phase === 'paused' ? soft : green)
        }, (i: number) => i.toString())
      }.height(this.compact ? 42 : 76).width('100%').constraintSize({ maxWidth: 360 })
    }
    note('本机已保存至 ' + clock(this.saved / 1000))
    Row({ space: 12 }) {
      note('每 10 分钟提示音')
      Toggle({ type: ToggleType.Switch, isOn: this.reminder }).selectedColor(green).onChange((v: boolean) => {
        this.reminder = v
        if (!v) {
          this.minutes = 0
          this.ringUntil = 0
          this.releaseTone(true)
        } else if (this.phase === 'recording' && !this.hintPool) {
          this.loadTone('hearth_hint.wav', true)
        }
        if (this.journal && this.ctx) {
          savePreference(this.ctx, reminderKey(this.journal.owner), v ? 'on' : 'off').catch(() => {
            if (this.alive) this.warning = '提示音偏好未能保存。'
          })
        }
      })
    }
  }

  @Builder controls() {
    if (this.phase === 'retry') { action('重试保存', () => this.finish(this.finishNotice)) }
    else {
      Row({ space: 12 }) {
        Button(this.phase === 'paused' ? '继续' : '暂停').backgroundColor(mint).fontColor(green).height(50).layoutWeight(1)
          .enabled(!this.busy && this.elapsed < RECORDING_LIMIT_MS && !this.interrupted)
          .onClick(() => { if (this.phase === 'paused') this.resume(); else this.pause() })
        Button('结束保存').backgroundColor(green).height(50).layoutWeight(1)
          .enabled(!this.busy && (this.elapsed >= 1000 || this.phase === 'paused'))
          .onClick(() => this.leave())
      }.width('100%')
    }
  }

  build() {
    Column() {
      Scroll() {
        Column({ space: this.compact ? 9 : 17 }) {
          if (this.shallow && this.row) {
            Row({ space: 10 }) {
              Text(this.statusLabel()).fontSize(16).fontColor(green)
              Text(clock(this.elapsed / 1000)).fontFamily('monospace').fontSize(28).fontColor(ink)
            }
            note(this.draft.spaceName || '个人空间 · 仅自己可见')
          } else {
            heading(this.draft.title)
            note(this.draft.spaceName || '个人空间 · 仅自己可见')
            if (!this.row && !this.compact) {
              Image($r('app.media.ritual')).height(140).width('100%').borderRadius(20).objectFit(ImageFit.Cover)
            }
            Text(this.statusLabel()).fontColor(green).fontSize(17)
            Text(clock(this.row ? this.elapsed / 1000 : this.seconds)).fontSize(this.compact ? 44 : 58).fontWeight(FontWeight.Lighter)
              .fontColor(ink).fontFamily('monospace').maxLines(1).minFontSize(30).maxFontSize(this.compact ? 44 : 58)
          }
          if (this.warning) { note(this.warning, warm) }
          if (this.row) {
            this.meter()
            if (this.shallow) { note(this.draft.title) }
          } else {
            if (this.phase === 'waiting') {
              note('今天，最想让对方听见哪句话？')
              note(this.automatic ? '提醒音结束后将自动录音。' : '到时请大家确认后再录音。')
              action('已想好，提前开聊', () => {
                this.automatic = false
                this.warning = ''
                this.phase = 'ready'
                this.seconds = 0
                this.releaseTone(false)
              }, true, true)
              link('取消本次围炉', () => this.leave())
            } else if (this.phase === 'ready') {
              note(this.notice)
              if (this.denied) { link('去设置麦克风权限', () => this.requestSettings()) }
              action('大家已同意，开始录音', () => this.record(false), !this.busy)
              link('先不录了', () => this.leave())
            } else { note(this.phase === 'ringing' ? '时间到了' : '正在准备麦克风') }
          }
          if (!this.row) { note('请保持应用在前台。离开后需手动确认。') }
        }.constraintSize({ maxWidth: 530 }).width('100%')
          .padding({ left: 20, right: 20, top: this.compact ? 12 : 24, bottom: 12 })
      }.width('100%').layoutWeight(1).scrollBar(BarState.Auto)
      if (this.row) {
        Column({ space: 8 }) {
          this.controls()
          if (!this.compact) { note('请保持应用在前台。离开后需手动确认。') }
        }.constraintSize({ maxWidth: 530 }).width('100%')
          .padding({ left: 20, right: 20, top: 8, bottom: this.compact ? 12 : 20 })
      }
    }.width('100%').height('100%')
      .onAreaChange((_old: Area, area: Area) => {
        this.compact = Number(area.height) < 560
        this.shallow = Number(area.height) < 360
      })
  }
}
