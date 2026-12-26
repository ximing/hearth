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

@Component
export struct Playback {
  @Prop @Watch('sourceChanged') filePath: string = ''
  @Prop @Watch('sourceChanged') conversationId: string = ''
  @Prop playOnOpen: boolean = false
  @Prop durationMs: number = 0
  @Prop bars: number[] = []
  @Prop @Watch('playSelection') selection: PlaySelection = { startMs: 0, endMs: 0, serial: 0 }
  @StorageProp('hearth.active') @Watch('visibilityChanged') active: boolean = true
  onProgress: (positionMs: number) => void = () => {}

  @State private positionMs: number = 0
  @State private measured: number = 0
  @State private playing: boolean = false
  @State private waiting: boolean = false
  @State private error: string = ''
  @State private drag: number = -1
  private player?: media.AVPlayer
  private file?: fs.File
  private operation: number = 0
  private deadline: number = -1
  private stopAt: number = -1

  aboutToAppear(): void {
    if (this.playOnOpen && this.filePath) this.play(0)
  }

  aboutToDisappear(): void {
    this.release()
  }

  private visibilityChanged(): void {
    if (!this.active) this.release()
  }

  private sourceChanged(): void {
    this.release()
    this.positionMs = 0
    this.measured = 0
    this.error = ''
    this.onProgress(-1)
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
    this.playing = false
    this.waiting = false
    this.drag = -1
    if (player) {
      player.release().catch(() => {}).finally(() => {
        if (file) fs.close(file).catch(() => {})
      })
    }
  }

  private failure(): void {
    this.release()
    this.onProgress(-1)
    this.error = this.filePath ? '回听失败，请检查本机原声。' : '暂时无法回听，请检查网络后点播放重试。'
  }

  private async start(player: media.AVPlayer, token: number, startMs: number, endMs: number): Promise<void> {
    try {
      if (player.state === 'initialized') await player.prepare()
      if (token !== this.operation) return
      if (player.state === 'playing') await player.pause()
      if (token !== this.operation) return
      this.measured = Math.max(0, player.duration)
      const duration = this.measured || this.durationMs
      const start = Math.max(0, Math.min(Math.round(startMs), Math.max(0, duration - 1)))
      this.stopAt = endMs > start ? Math.min(Math.round(endMs), duration) : -1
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
      const url = this.filePath ? '' :
        (await api<AudioResponse>('/api/conversations/' + this.conversationId + '/audio')).url
      if (token !== this.operation) return
      const player = await media.createAVPlayer()
      if (token !== this.operation) {
        player.release().catch(() => {})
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
      player.on('audioInterrupt', () => {
        if (player !== this.player) return
        this.release()
        this.onProgress(-1)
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
      if (this.filePath) {
        const file = await fs.open(this.filePath, fs.OpenMode.READ_ONLY)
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
    } else if (player && this.playing) {
      player.pause().catch(() => {
        if (this.player === player) this.failure()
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
      Column() {
        Row() {
          Text(clock(this.progress() / 1000)).fontSize(12).fontColor(green).fontWeight(FontWeight.Medium)
            .layoutWeight(1).maxLines(1)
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
          Text(clock(this.lengthMs() / 1000)).fontSize(12).fontColor('#5D736A')
            .layoutWeight(1).maxLines(1).textAlign(TextAlign.End)
        }.width('100%').padding({ left: 6, right: 6 })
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
            .width('100%').height(32).enabled(this.lengthMs() > 0)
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
      }.width('100%').padding({ top: 7, bottom: 4, left: 6, right: 6 })
      .borderRadius(19).backgroundColor('#E4F1E5')
      if (this.error) {
        Text(this.error).fontSize(13).fontColor('#AA582D')
      }
    }.width('100%')
  }
}
