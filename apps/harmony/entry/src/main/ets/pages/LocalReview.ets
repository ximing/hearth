import { api, message } from '../core/Api'
import { Capture } from '../core/Capture'
import { Space, savedDuration, when } from '../core/Model'
import { RecordItem, audience } from '../core/Policy'
import { Playback } from '../components/Playback'
import { action, link, heading, note, warm, green, danger } from '../components/Style'

@Component
export struct LocalReview {
  @StorageProp('hearth.active') @Watch('visibilityChanged') active: boolean = true
  @Prop row: RecordItem
  @Prop @Watch('reset') dir: string
  @Prop progress: string = ''
  @Prop issue: string = ''
  @Prop busy: boolean = false
  submit: (row: RecordItem, remove: boolean) => void = () => {}
  @State private file: string = ''
  @State private part: number = -1
  @State private loading: boolean = false
  @State private error: string = ''
  private generation: number = 0

  aboutToDisappear(): void { this.generation++ }

  private visibilityChanged(): void {
    // A preview prepared in the background must not start unexpectedly on return.
    if (!this.active) {
      this.generation++
      this.loading = false
    }
  }

  private reset(): void {
    this.generation++
    this.file = ''
    this.part = -1
    this.loading = false
    this.error = ''
  }

  private async listen(part: number): Promise<void> {
    if (!this.active || this.loading) return
    this.file = ''
    this.error = ''
    this.loading = true
    const seq = ++this.generation
    try {
      const path = await Capture.preview(this.dir, part)
      if (seq !== this.generation) return
      this.part = part
      this.file = path
    } catch {
      if (seq === this.generation) this.error = '暂时无法回听。请检查剩余空间，本机原声仍保留。'
    } finally { if (seq === this.generation) this.loading = false }
  }

  private async confirm(remove: boolean): Promise<void> {
    if (this.busy || this.loading) return
    const item = this.row
    const seq = this.generation
    if (!remove && item.state === 'pending') { this.submit(item, false); return }
    let scope = '个人空间 · 仅自己可见。'
    if (!remove && item.spaceId && item.phase !== 'held') {
      this.loading = true
      try {
        const spaces = await api<Space[]>('/api/spaces')
        const target = spaces.find((s: Space) => s.id === item.spaceId)
        scope = target ? audience(target) : '原空间已失效，改存个人空间。'
      } catch (e) {
        if (seq === this.generation) this.error = message(e as Object)
        return
      } finally { if (seq === this.generation) this.loading = false }
    }
    if (seq !== this.generation || this.busy || item.id !== this.row.id) return
    this.getUIContext().showAlertDialog({
      title: remove ? '删除这次录音？' : '确认上传找回的原声？',
      message: remove ? (item.md5 ? '本机原声及已同步的云端内容将永久删除。离线时将在联网后继续。' :
        '所有本机录音片段都会永久删除，无法恢复。') :
        '仅上传已找回的 ' + savedDuration(item.durationMs) + '。' + scope + '按录音时的服务设置处理，请确认所有在场人同意。',
      primaryButton: { value: '保留在本机', action: () => {} },
      secondaryButton: { value: remove ? '删除' : '确认上传', action: () => {
        if (seq !== this.generation || item.id !== this.row.id || this.busy) return
        this.file = ''
        this.submit(item, remove)
      } }
    })
  }

  private parts(): number[] {
    const result: number[] = []
    for (let i = 0; i < this.row.parts; i++) result.push(i)
    return result
  }

  build() {
    Scroll() {
      Column({ space: 18 }) {
        heading(this.row.title)
        note(when(this.row.startedAt) + '  ·  ' + (this.row.spaceName || '个人空间'))
        if (this.row.state === 'deleting') {
          note('已记录删除请求。不会再上传这次录音，联网后继续删除。')
          if (this.progress) { note(this.progress, green) }
          if (this.issue) { note(this.issue, warm) }
          if (!this.busy) { action('重试删除', () => this.submit(this.row, true)) }
        } else {
          note((this.row.state === 'recovered' ? '本机找回 ' : '本机已保存 ') + savedDuration(this.row.durationMs), green)
          if (this.row.phase === 'held') { note('云端找不到原会话，已停止自动上传。仅可手动恢复至个人空间。', warm) }
          else if (this.row.state === 'recovered') { note('录音曾中断，未自动上传。请先回听。', warm) }
          else { note('云端确认前会保留本机原声。可以离开此页，稍后在回顾中查看。') }
          if (this.row.gap) { note('原声有缺口，可分段回听。不会拼接或上传。', warm) }
          if (!this.row.parts) { note('未找到完整的录音片段，原文件已保留。', warm) }
          if (this.file) {
            if (this.row.gap) { note('正在回听第 ' + (this.part + 1) + ' 段', green) }
            ForEach([this.part], (i: number) => {
              Playback({ filePath: this.file, playOnOpen: true, durationMs: this.row.gap ? 0 : this.row.durationMs })
            }, (i: number) => this.dir + i.toString())
          }
          ForEach(this.parts(), (i: number) => {
            if (this.part !== i || !this.file) {
              link(this.row.gap ? '回听第 ' + (i + 1) + ' 段' : '回听本机原声', () => this.listen(i))
            }
          }, (i: number) => i.toString())
          if (this.loading) { note('正在核对…') }
          if (this.progress) { note(this.progress, green) }
          if (this.error || this.issue) { note(this.error || this.issue, warm) }
          if (!this.row.gap && this.row.durationMs && !this.busy) {
            action(this.row.phase === 'held' ? '上传至个人空间' : this.row.state === 'recovered' ? '确认并上传' : '重新同步',
              () => this.confirm(false), !this.loading)
          }
          if (!this.busy) { link('删除这次录音', () => this.confirm(true), danger) }
        }
      }.padding(23).alignItems(HorizontalAlign.Start).width('100%')
    }.width('100%').height('100%').align(Alignment.Top)
  }
}
