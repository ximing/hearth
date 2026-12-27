import { audio } from '@kit.AudioKit'
import { media } from '@kit.MediaKit'
import { fileIo as fs } from '@kit.CoreFileKit'
import { api } from '../core/Api'
import { clock } from '../core/Model'

interface AudioResponse {
  url: string
}

export interface PlaySelection {
  startMs: number
  endMs: number
  serial: number
}

const green = '#277059'

let releaseChain: Promise<void> = Promise.resolve()

function enqueueRelease(player: media.AVPlayer, file?: fs.File): void {
  const next = async (): Promise<void> => {
    try { await player.release() } catch {}
    if (file) {
      try { await fs.close(file) } catch {}
    }
  }
  releaseChain = releaseChain.then(next, next)
}

@Component
export struct Playback {
  @Prop playOnOpen: boolean = false
  @Prop @Watch('sourceChanged') filePath: string = ''
  @Prop @Watch('sourceChanged') conversationId: string = ''
  @Prop @Watch('sourceChanged') sourceKey: string = ''
  @Prop @Watch('onStopSignal') stopSerial: number = 0
  @Prop durationMs: number = 0
  @Prop bars: number[] = []
  @Prop @Watch('playSelection') selection: PlaySelection = { startMs: 0, endMs: 0, serial: 0 }
  @StorageProp('hearth.active') @Watch('visibilityChanged') active: boolean = true
  onProgress: (positionMs: number) => void = () => {}
  onDuration: (durationMs: number) => void = () => {}
  prepareSource?: () => Promise<string>

  @State private positionMs: number = 0
  @State private measured: number = 0
  @State private playing: boolean = false
  @State private waiting: boolean = false
  @State private error: string = ''
  @State private drag: number = -1
  private player?: media.AVPlayer
  private file?: fs.File
  private resolvedPath: string = ''
  private operation: number = 0
  private deadline: number = -1
  private stopAt: number = -1

  aboutToAppear(): void {
    if (this.active && this.playOnOpen && (this.filePath || (this.prepareSource && this.sourceKey))) {
      this.play(0)
    }
  }

  aboutToDisappear(): void {
    this.release()
  }

  private visibilityChanged(): void {
    if (!this.active) {
      this.release()
      this.onProgress(-1)
    }
  }

  private onStopSignal(): void {
    this.release()
    this.onProgress(-1)
  }

  private sourceChanged(): void {
    this.release()
    this.positionMs = 0
    this.measured = 0
    this.error = ''
    this.onProgress(-1)
    if (this.active && this.playOnOpen && (this.filePath || (this.prepareSource && this.sourceKey))) {
      this.play(0)
    }
  }

  private playSelection(): void {
    if (this.selection.serial > 0) this.play(this.selection.startMs, this.selection.endMs)
  }

  private release(): void {
    ++this.operation
    clearTimeout(this.deadline)
    const player = this.player
    const file = this.file
    this.player = undefined
    this.file = undefined
    this.resolvedPath = ''
    this.playing = false
    this.waiting = false
    this.drag = -1
    if (player) {
      enqueueRelease(player, file)
    } else if (file) {
      fs.close(file).catch(() => {})
    }
  }

  private failure(reason?: string): void {
    this.release()
    this.onProgress(-1)
    this.error = reason || ((this.filePath || this.prepareSource)
      ? '回听失败，请检查本机原声。'
      : '暂时无法回听，请检查网络后点播放重试。')
  }

  private async start(player: media.AVPlayer, token: number, startMs: number, endMs: number): Promise<void> {
    try {
      if (player.state === 'initialized') await player.prepare()
      if (token !== this.operation) return
      if (player.state === 'playing') await player.pause()
      if (token !== this.operation) return
      const nextMeasured = Math.max(0, player.duration)
      if (nextMeasured > 0 && nextMeasured !== this.measured) {
        this.measured = nextMeasured
        this.onDuration(nextMeasured)
      } else {
        this.measured = nextMeasured
      }
      const duration = this.measured || this.durationMs
      const start = Math.max(0, Math.min(Math.round(startMs), Math.max(0, duration - 1)))
      const end = Math.min(Math.round(endMs), duration)
      this.stopAt = end > start ? end : -1
      // The decoder enforces the sentence boundary even when the UI is busy.
      await player.setPlaybackRange(start, this.stopAt, media.SeekMode.SEEK_CLOSEST)
      if (token !== this.operation) return
      this.positionMs = start
      await player.play()
      if (token !== this.operation) return
      clearTimeout(this.deadline)
      this.waiting = false
    } catch {
      if (token === this.operation) this.failure()
    }
  }

  private async play(startMs: number, endMs: number = -1): Promise<void> {
    if (!this.active) return
    if (this.waiting) this.release()
    const token = ++this.operation
    this.waiting = true
    this.error = ''
    this.deadline = setTimeout(() => {
      if (token === this.operation) this.failure()
    }, 20000)
    if (this.player) {
      await this.start(this.player, token, startMs, endMs)
      return
    }
    try {
      await releaseChain
      if (token !== this.operation) return
      let path = this.filePath || this.resolvedPath
      if (!path && this.prepareSource) {
        try {
          path = await this.prepareSource()
        } catch (e) {
          if (token === this.operation) {
            const msg = e instanceof Error && /[一-龥]/.test(e.message)
              ? e.message
              : '暂时无法回听。请检查剩余空间，本机原声仍保留。'
            this.failure(msg)
          }
          return
        }
        if (token !== this.operation) return
        if (!path) {
          this.release()
          this.onProgress(-1)
          return
        }
        this.resolvedPath = path
      }
      const url = path ? '' :
        (await api<AudioResponse>('/api/conversations/' + this.conversationId + '/audio')).url
      if (token !== this.operation) return
      await releaseChain
      if (token !== this.operation) return
      const player = await media.createAVPlayer()
      if (token !== this.operation) {
        enqueueRelease(player)
        return
      }
      this.player = player
      player.on('error', () => {
        if (player === this.player) this.failure()
      })
      player.on('timeUpdate', (ms: number) => {
        if (player !== this.player || !this.playing || this.waiting) return
        this.positionMs = Math.max(0, ms)
        this.onProgress(this.positionMs)
      })
      player.on('audioInterrupt', (event: audio.InterruptEvent) => {
        if (player !== this.player) return
        if (event.forceType !== audio.InterruptForceType.INTERRUPT_FORCE) return
        if (event.hintType !== audio.InterruptHint.INTERRUPT_HINT_PAUSE &&
          event.hintType !== audio.InterruptHint.INTERRUPT_HINT_STOP) return
        if (this.waiting) {
          this.release()
          this.onProgress(-1)
        } else if (player.state === 'playing') {
          const interruptToken = ++this.operation
          this.onProgress(-1)
          player.pause().catch(() => {
            if (player === this.player && interruptToken === this.operation) this.release()
          })
        }
      })
      player.on('stateChange', (state: media.AVPlayerState) => {
        if (player !== this.player) return
        if (state === 'initialized') this.start(player, token, startMs, endMs)
        if (state === 'error') this.failure()
        this.playing = state === 'playing'
        if (state === 'completed') {
          this.positionMs = this.stopAt > 0 ? this.stopAt : this.lengthMs()
        }
        if (state === 'completed' || state === 'paused') this.onProgress(-1)
      })
      if (path) {
        const file = await fs.open(path, fs.OpenMode.READ_ONLY)
        if (token !== this.operation) {
          fs.close(file).catch(() => {})
          return
        }
        this.file = file
        player.fdSrc = { fd: file.fd }
      } else {
        // Only a short-lived playback URL is passed to AVPlayer, never the session token.
        if (!url.startsWith('https://')) {
          this.failure()
          return
        }
        player.url = url
      }
    } catch {
      if (token === this.operation) this.failure()
    }
  }

  private toggle(): void {
    const player = this.player
    if (this.waiting) {
      this.release()
      this.onProgress(-1)
    } else if (player && this.playing && player.state === 'playing') {
      const token = ++this.operation
      this.waiting = true
      player.pause().then(() => {
        if (token === this.operation) this.waiting = false
      }).catch(() => {
        if (token === this.operation && this.player === player) this.failure()
      })
    } else {
      this.play(this.positionMs >= this.lengthMs() - 100 ? 0 : this.positionMs)
    }
  }

  private lengthMs(): number {
    return this.measured || this.durationMs
  }

  private progress(): number {
    return this.drag >= 0 ? this.drag : this.positionMs
  }

  @Builder
  private jump(forward: boolean) {
    Button({ type: ButtonType.Circle }) {
      SymbolGlyph(forward ? $r('sys.symbol.goforward_10') : $r('sys.symbol.gobackward_10'))
        .fontColor([green]).fontSize(22)
    }.width(44).height(44).backgroundColor(Color.Transparent)
    .enabled(!this.waiting && this.lengthMs() > 0)
    .accessibilityText(forward ? '快进十秒并回听' : '快退十秒并回听')
    .onClick(() => this.play(this.progress() + (forward ? 10000 : -10000)))
  }

  build() {
    Column({ space: 8 }) {
      Column({ space: 2 }) {
        Row({ space: 18 }) {
          this.jump(false)
          Button({ type: ButtonType.Circle }) {
            if (this.waiting) {
              LoadingProgress().height(24).width(24).color(Color.White)
            } else {
              SymbolGlyph(this.playing ? $r('sys.symbol.pause') : $r('sys.symbol.play_fill'))
                .fontColor([Color.White]).fontSize(19)
            }
          }.width(44).height(44).backgroundColor(green)
          .accessibilityText(this.waiting ? '取消加载' : (this.playing ? '暂停回听' : '回听原声'))
          .onClick(() => this.toggle())
          this.jump(true)
        }.width('100%').justifyContent(FlexAlign.Center).alignItems(VerticalAlign.Center)
        Stack() {
          if (this.bars.length) {
            Row() {
              ForEach(this.bars, (fraction: number, i: number) => {
                Column().height(3 + 21 * fraction).width('0.95%').borderRadius(2)
                  .backgroundColor((i + 0.5) * this.lengthMs() < this.progress() * this.bars.length ? green : '#95B8A8')
              }, (v: number, i: number) => i.toString() + '/' + v.toString())
            }.width('100%').padding({ left: 8, right: 8 }).justifyContent(FlexAlign.SpaceBetween)
          }
          Slider({ min: 0, max: Math.max(1, this.lengthMs()), step: 1, value: this.progress() })
            .width('100%').height(32).enabled(!this.waiting && this.lengthMs() > 0)
            .blockColor(this.bars.length ? '#BE7128' : green)
            .blockSize(this.bars.length ? { width: 4, height: 26 } : { width: 13, height: 13 })
            .trackColor(this.bars.length ? Color.Transparent : '#B8D5C8')
            .selectedColor(this.bars.length ? Color.Transparent : green)
            .accessibilityText('回听进度 ' + clock(this.progress() / 1000) + ' / ' + clock(this.lengthMs() / 1000) +
              (this.bars.length ? '，竖条表示各时段的发言占比' : ''))
            .onChange((value: number, mode: SliderChangeMode) => {
              if (mode === SliderChangeMode.End || mode === SliderChangeMode.Click) {
                this.drag = -1
                this.play(value)
              } else {
                this.drag = value
              }
            })
        }
        Row() {
          Text(clock(this.progress() / 1000)).fontSize(12).fontColor(green).fontWeight(FontWeight.Medium).maxLines(1)
          Blank()
          Text(clock(this.lengthMs() / 1000)).fontSize(12).fontColor('#5D736A').maxLines(1)
        }.width('100%').padding({ left: 8, right: 8, bottom: 2 })
      }.width('100%').padding({ top: 7, bottom: 4, left: 6, right: 6 })
      .borderRadius(19).backgroundColor('#E4F1E5')
      if (this.error) {
        Text(this.error).fontSize(13).fontColor('#AA582D')
      }
    }.width('100%')
  }
}
