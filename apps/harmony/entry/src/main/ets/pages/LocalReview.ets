import { api, message } from '../core/Api'
import { Capture } from '../core/Capture'
import { Space, savedDuration, when } from '../core/Model'
import { RecordItem, audience } from '../core/Policy'
import { Playback } from '../components/Playback'
import { DialogScope } from '../components/Dialog'
import { action, link, heading, note, warm, green, danger, cream, mint } from '../components/Style'

@Component
export struct LocalReview {
  @StorageProp('hearth.active') @Watch('visibilityChanged') active: boolean = true
  @Prop row: RecordItem
  @Prop @Watch('reset') dir: string
  @Prop progress: string = ''
  @Prop percent: number = -1
  @Prop notice: string = ''
  @Prop issue: string = ''
  @Prop @Watch('busyChanged') busy: boolean = false
  submit: (row: RecordItem, remove: boolean) => void = () => {}

  @State private file: string = ''
  @State private part: number = -1
  @State private autoPlay: boolean = false
  @State private playSeq: number = 0
  @State private stopSerial: number = 0
  @State private loading: boolean = false
  @State private error: string = ''
  private generation: number = 0
  private lastDir: string = ''
  private lastBusy: boolean = false
  private dialogs: DialogScope = new DialogScope()

  aboutToAppear(): void {
    this.lastDir = this.dir
    this.lastBusy = this.busy
  }

  aboutToDisappear(): void {
    this.generation++
    this.dialogs.dismiss()
    if (this.lastDir && !this.lastBusy) {
      Capture.cleanupPreview(this.lastDir).catch(() => {})
    }
  }

  private visibilityChanged(): void {
    // A preview prepared in the background must not start unexpectedly on return.
    if (!this.active) {
      this.generation++
      this.dialogs.dismiss()
      this.loading = false
      this.autoPlay = false
    }
  }

  private busyChanged(): void {
    this.lastBusy = this.busy
    if (this.busy) {
      this.generation++
      this.dialogs.dismiss()
      this.file = ''
      this.autoPlay = false
      this.loading = false
      this.stopSerial++
    }
  }

  private reset(): void {
    const prevDir = this.lastDir
    const prevBusy = this.lastBusy
    this.lastDir = this.dir
    this.lastBusy = this.busy
    this.generation++
    this.dialogs.dismiss()
    this.file = ''
    this.part = -1
    this.autoPlay = false
    this.loading = false
    this.error = ''
    this.stopSerial++
    if (prevDir && prevDir !== this.dir && !prevBusy) {
      Capture.cleanupPreview(prevDir).catch(() => {})
    }
  }

  private stopAudio(): void {
    this.generation++
    this.file = ''
    this.autoPlay = false
    this.loading = false
    this.stopSerial++
  }

  private listen(part: number): void {
    if (!this.active || this.busy) return
    this.generation++
    this.file = ''
    this.error = ''
    this.loading = false
    this.part = part
    this.autoPlay = true
    this.playSeq++
  }

  private async prepareAudio(part: number): Promise<string> {
    if (!this.active || this.busy || part < 0) return ''
    if (this.file && this.part === part) return this.file
    this.error = ''
    this.loading = true
    const seq = ++this.generation
    try {
      const path = await Capture.preview(this.dir, part)
      if (seq !== this.generation || !this.active || this.busy) return ''
      this.part = part
      this.file = path
      return path
    } catch {
      throw new Error('暂时无法回听。请检查剩余空间，本机原声仍保留。')
    } finally {
      if (seq === this.generation) this.loading = false
    }
  }

  private async confirm(remove: boolean): Promise<void> {
    if (this.busy || this.loading) return
    const item = this.row
    const seq = this.generation
    if (!remove && item.state === 'pending') {
      this.stopAudio()
      this.submit(item, false)
      return
    }
    let scopeText = '个人空间 · 仅自己可见。'
    if (!remove && item.spaceId && item.phase !== 'held') {
      this.loading = true
      try {
        const spaces = await api<Space[]>('/api/spaces')
        const target = spaces.find((s: Space) => s.id === item.spaceId)
        scopeText = target ? audience(target) : '原空间已失效，改存个人空间。'
      } catch (e) {
        if (seq === this.generation) this.error = message(e as Object)
        return
      } finally {
        if (seq === this.generation) this.loading = false
      }
    }
    if (seq !== this.generation || this.busy || item.id !== this.row.id) return
    this.dialogs.show(this.getUIContext(), {
      title: remove ? '删除这次录音？' : '确认上传找回的原声？',
      message: remove
        ? (item.md5
          ? '本机原声及已同步的云端内容将永久删除。离线时将在联网后继续。'
          : '所有本机录音片段都会永久删除，无法恢复。')
        : '仅上传已找回的 ' + savedDuration(item.durationMs) + '。' + scopeText + '按录音时的服务设置处理，请确认所有在场人同意。',
      cancelLabel: '保留在本机',
      confirmLabel: remove ? '删除' : '确认上传',
      destructive: remove,
      onConfirm: () => {
        if (seq !== this.generation || item.id !== this.row.id || this.busy) return
        this.stopAudio()
        this.submit(item, remove)
      }
    })
  }

  private parts(): number[] {
    const result: number[] = []
    for (let i = 0; i < this.row.parts; i++) result.push(i)
    return result
  }

  private showPlayer(): boolean {
    return (!this.row.gap && this.row.durationMs > 0) || this.part >= 0
  }

  private activePart(): number {
    return this.row.gap ? this.part : 0
  }

  private destinationNote(): string {
    if (this.row.phase === 'held') {
      return '本次仅上传至个人空间，仅自己可见。'
    }
    if (!this.row.spaceId) {
      return '将上传至个人空间，仅自己可见。'
    }
    const who = this.row.partnerName ? '「' + this.row.partnerName + '」' : '日后接受邀请的人'
    return '将上传至「' + (this.row.spaceName || '共同空间') + '」，' + who + '可回听原声、查看逐字稿和总结。'
  }

  build() {
    Scroll() {
      Column({ space: 18 }) {
        if (this.notice) {
          Text(this.notice).fontSize(14).lineHeight(22).fontColor(warm)
            .width('100%').padding(12).borderRadius(14).backgroundColor(cream)
        }
        heading(this.row.title)
        note(when(this.row.startedAt) + '  ·  ' + (this.row.spaceName || '个人空间') +
          (this.row.gap ? '' : '  ·  同步后可编辑话题'))
        if (this.row.state === 'deleting') {
          note('已记录删除请求。不会再上传这次录音，联网后继续删除。')
          if (this.progress) { note(this.progress, green) }
          if (this.issue) { note(this.issue, warm) }
          if (!this.busy) {
            action('重试删除', () => {
              this.stopAudio()
              this.submit(this.row, true)
            })
          }
        } else {
          note((this.row.state === 'recovered' ? '本机找回 ' : '本机已保存 ') + savedDuration(this.row.durationMs), green)
          if (this.row.phase === 'held') { note('云端找不到原会话，已停止自动上传。仅可手动恢复至个人空间。', warm) }
          else if (this.row.state === 'recovered') { note('录音曾中断，未自动上传。请先回听。', warm) }
          else { note('云端确认前会保留本机原声。可以离开此页，稍后在回顾中查看。') }
          if (this.row.gap) { note('原声有缺口，可分段回听。不会拼接或上传。', warm) }
          if (!this.row.parts) { note('未找到完整的录音片段，原文件已保留。', warm) }
          if (this.showPlayer()) {
            if (this.row.gap && this.part >= 0) { note('正在回听第 ' + (this.part + 1) + ' 段', green) }
            Column() {
              Playback({
                playOnOpen: this.autoPlay,
                sourceKey: this.dir + ':' + this.activePart().toString() + ':' + this.playSeq.toString(),
                stopSerial: this.stopSerial,
                durationMs: this.row.gap ? 0 : this.row.durationMs,
                prepareSource: () => this.prepareAudio(this.activePart())
              })
            }.width('100%').enabled(!this.busy).opacity(this.busy ? 0.5 : 1)
          }
          if (this.row.gap || !this.row.durationMs) {
            ForEach(this.parts(), (i: number) => {
              if (this.part !== i) {
                Column() {
                  link(this.row.gap ? '回听第 ' + (i + 1) + ' 段' : '回听本机原声', () => this.listen(i))
                }.enabled(!this.busy).opacity(this.busy ? 0.5 : 1)
              }
            }, (i: number) => i.toString())
          }
          if (this.loading) { note('正在准备回听…') }
          if (this.progress) {
            Column({ space: 6 }) {
              note(this.progress, green)
              if (this.percent >= 0) {
                Progress({ value: Math.min(100, Math.max(0, this.percent)), total: 100, type: ProgressType.Linear })
                  .width('100%').color(green).backgroundColor(mint)
              }
            }.width('100%').alignItems(HorizontalAlign.Start)
          }
          if (this.error || this.issue) { note(this.error || this.issue, warm) }
          if (!this.row.gap && this.row.durationMs > 0) {
            note(this.destinationNote())
            if (!this.busy) {
              action(
                this.row.phase === 'held' ? '上传至个人空间' : this.row.state === 'recovered' ? '确认并上传' : '重新同步',
                () => this.confirm(false),
                !this.loading
              )
            }
          }
          if (!this.busy) { link('删除这次录音', () => this.confirm(true), danger) }
        }
      }.padding(23).alignItems(HorizontalAlign.Start).width('100%')
    }.width('100%').height('100%').align(Alignment.Top).backgroundColor('#FCFAF4')
  }
}
