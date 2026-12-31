import { api, message, RequestError } from '../core/Api'
import { clock, Detail, destinations, Member, Point, Sentence, Services, Space, statusLabel, when } from '../core/Model'
import { canEdit, coverage, lineEdit, scope, SentenceTracker, titleDecision, titleLimit, titleOf, Transcript,
  TranscriptRow, updating, Voice } from '../core/ReviewState'
import { validDestination } from '../core/SpaceState'
import { Playback, PlaySelection } from '../components/Playback'
import { Avatar } from '../components/Avatar'
import { DialogScope } from '../components/Dialog'

const ink = '#203C34'
const soft = '#5D736A'
const green = '#277059'
const tint = '#E4F1E5'
const danger = '#AE3E34'
const warm = '#AA582D'
const separator = '#E3E7DC'

interface Rename { title: string }
interface Retry { settingsVersion: string }
interface Association { speaker: string, memberId: string | null }
interface Move { ids: string[], spaceId: string | null }

@Component
export struct Review {
  @Prop @Watch('selectRecord') conversationId: string = ''
  @Prop @Watch('membersChanged') members: Member[] = []
  @Prop spaces: Space[] = []
  @StorageProp('hearth.active') @Watch('visibilityChanged') active: boolean = true
  onRefresh: () => void = () => {}
  onClose: () => void = () => {}
  @Prop fallbackPrivate: boolean = false
  onSettings: (section: string) => void = () => {}
  onTopic: (id: string, topic: string) => void = () => {}
  onSpaces: () => void = () => {}
  setBack: (handler: () => boolean) => void = () => {}

  @State private item: Detail | null = null
  @State private error: string = ''
  @State private busy: boolean = false
  @State private tab: number = 0
  @State private expanded: boolean = false
  @State private panel: string = ''
  @State private draft: string = ''
  @State private conflict: string = ''
  @State private currentLine: Sentence | null = null
  @State private assignment: string | null = null
  @State private destination: Space | null = null
  @State private settings: Services | null = null

  @State private transcript: Transcript = new Transcript([], [], true)
  @State private rows: TranscriptRow[] = []
  @State private sortedMembers: Member[] = []
  @State private filter: string = ''
  @State private bars: number[] = []
  @State private selection: PlaySelection = { startMs: 0, endMs: 0, serial: 0 }
  @State private stopSerial: number = 0
  @State private activeLine: string = ''
  @State private citation: string = ''
  private scroller: Scroller = new Scroller()
  private tracker: SentenceTracker = new SentenceTracker([])
  private dialogs: DialogScope = new DialogScope()
  private measuredDuration: number = 0
  private lastMembersSig: string = ''
  private poll: number = -1
  private generation: number = 0
  private alive: boolean = false

  aboutToAppear(): void {
    this.alive = true
    this.setBack(() => this.back())
    this.selectRecord()
  }

  aboutToDisappear(): void {
    this.alive = false
    this.dialogs.dismiss()
    this.cancelLoad()
  }

  private cancelLoad(): void {
    this.generation++
    clearTimeout(this.poll)
  }

  private clearEditorState(): void {
    this.conflict = ''
    this.destination = null
    this.draft = ''
    this.currentLine = null
    this.assignment = null
    this.error = ''
  }

  private selectRecord(): void {
    this.cancelLoad()
    this.dialogs.dismiss()
    this.busy = false
    this.panel = ''
    this.clearEditorState()
    this.settings = null
    this.item = null
    this.tab = 0
    this.expanded = false
    this.citation = ''
    this.activeLine = ''
    this.measuredDuration = 0
    this.tracker = new SentenceTracker([])
    this.bars = []
    this.selection = { startMs: 0, endMs: 0, serial: 0 }
    this.filter = ''
    this.lastMembersSig = ''
    this.indexLines(true)
    this.load()
  }

  private visibilityChanged(): void {
    if (this.active) this.load()
    else if (!this.busy) this.cancelLoad()
  }

  private membersSignature(): string {
    const ids = this.item?.memberIds ?? []
    const people = this.members.map((m: Member) =>
      m.id + '\x1f' + m.name + '\x1f' + m.color + '\x1f' + m.avatar + '\x1f' + (m.photoId || '')
    ).join('\x1e')
    return (this.item?.id || '') + '|' + (this.item?.updatedAt || '') + '|' +
      (this.item?.readOnly ? '1' : '0') + '|' + ids.join(',') + '|' + people
  }

  private membersChanged(): void {
    this.indexLines(false)
  }

  private indexLines(force: boolean = true): void {
    const sig = this.membersSignature()
    if (!force && sig === this.lastMembersSig) return
    this.lastMembersSig = sig
    const lines = this.item?.sentences ?? []
    this.transcript = new Transcript(lines, this.members, !!this.item?.readOnly)
    if (!this.transcript.voices.some((voice: Voice) => voice.key === this.filter)) this.filter = ''
    this.rows = this.transcript.matching(this.filter)
    const ids = this.item?.memberIds ?? []
    this.sortedMembers = this.members.slice().sort((a: Member, b: Member) =>
      Number(ids.includes(b.id)) - Number(ids.includes(a.id)))
  }

  private apply(detail: Detail): void {
    if (this.item?.updatedAt !== detail.updatedAt) this.citation = ''
    this.item = detail
    this.error = ''
    const duration = this.measuredDuration > 0 && (detail.durationMs === 0 || this.measuredDuration !== detail.durationMs)
      ? this.measuredDuration
      : detail.durationMs
    this.bars = coverage(detail.sentences, duration)
    this.tracker = new SentenceTracker(detail.sentences)
    this.indexLines(true)
    if (!detail.sentences.length || (detail.readOnly && this.tab === 2)) this.tab = 0
  }

  private syncDuration(ms: number): void {
    if (ms <= 0 || !this.item) return
    this.measuredDuration = ms
    if (this.item.durationMs === 0 || ms !== this.item.durationMs) {
      this.bars = coverage(this.item.sentences, ms)
    }
  }

  private schedule(): void {
    clearTimeout(this.poll)
    if (!this.active || !this.alive || this.panel || this.busy || !this.item) return
    if (updating(this.item) || this.item.readOnly) {
      this.poll = setTimeout(() => this.load(), updating(this.item) ? 4500 : 15000)
    }
  }

  private problem(err: Object): void {
    this.error = message(err)
    if (this.item?.readOnly || (err instanceof RequestError && [401, 403, 404].includes(err.status))) {
      // Revoke access on a missing/uncertain share, including the signed player URL.
      this.dialogs.dismiss()
      this.panel = ''
      this.item = null
      this.tracker = new SentenceTracker([])
      this.bars = []
      this.indexLines(true)
      this.onRefresh()
    }
  }

  private path(): string {
    return '/api/conversations/' + this.conversationId
  }

  private async load(): Promise<void> {
    if (!this.alive || !this.active || !this.conversationId || this.busy || this.panel) return
    this.cancelLoad()
    const token = this.generation
    try {
      const detail = await api<Detail>(this.path())
      if (token !== this.generation || detail.id !== this.conversationId) return
      const previous = this.item
      this.apply(detail)
      if (previous && (previous.status !== detail.status || previous.updatedAt !== detail.updatedAt ||
        previous.spaceId !== detail.spaceId)) this.onRefresh()
    } catch (err) {
      if (token === this.generation) this.problem(err as Object)
    } finally {
      if (token === this.generation) this.schedule()
    }
  }

  private async change(work: (token: number) => Promise<void>): Promise<void> {
    if (!this.alive || !this.active || !this.item || this.item.readOnly || this.busy) return
    this.cancelLoad()
    const token = this.generation
    this.busy = true
    this.error = ''
    try {
      await work(token)
    } catch (err) {
      if (token === this.generation) this.problem(err as Object)
    } finally {
      if (token === this.generation) {
        this.busy = false
        this.schedule()
      }
    }
  }

  private done(token: number, next: Detail): void {
    if (token !== this.generation || next.id !== this.conversationId) return
    if (this.panel === 'title') this.onTopic(next.id, next.title)
    this.apply(next)
    this.panel = ''
    this.citation = ''
    this.clearEditorState()
    this.onRefresh()
  }

  private open(kind: string): void {
    if (this.busy || !this.item || this.item.readOnly) return
    this.cancelLoad()
    this.error = ''
    this.panel = kind
  }

  private back(): boolean {
    if (!this.alive) return false
    if (this.dialogs.isOpen()) {
      this.dialogs.dismiss()
      return true
    }
    if (this.busy) return true
    if (!this.panel) return false
    if (this.panel === 'moveConfirm') {
      this.error = ''
      this.destination = null
      this.panel = 'move'
    } else {
      this.panel = ''
      this.clearEditorState()
    }
    this.load()
    return true
  }

  private editTopic(): void {
    if (!this.item || !canEdit(this.item) || this.busy) return
    this.draft = titleOf(this.item.title) === '围炉时光' ? '' : this.item.title
    this.conflict = ''
    this.open('title')
  }

  private moveTopic(): void {
    this.destination = null
    this.open('move')
    this.onRefresh()
  }

  private rename(): void {
    const base = this.item
    if (!base || !canEdit(base)) return
    this.change(async (token: number) => {
      const latest = await api<Detail>(this.path())
      if (token !== this.generation) return
      const decision = titleDecision(base, latest, this.draft)
      if (decision === 'denied' || decision === 'invalid') {
        this.error = '话题无法保存，请刷新后重试。'
      } else if (decision === 'saved') {
        this.done(token, latest)
      } else if (decision === 'patch') {
        const body: Rename = { title: titleOf(this.draft) }
        const detail = await api<Detail>(this.path(), 'PATCH', body)
        if (token !== this.generation) return
        if (detail.title !== body.title) this.error = '话题未保存，请重试。'
        else this.done(token, detail)
      } else {
        this.apply(latest)
        this.conflict = decision
      }
    })
  }

  private edit(line: Sentence, group: boolean): void {
    if (!this.item || this.item.readOnly || this.busy) return
    this.currentLine = line
    this.draft = line.text
    this.assignment = line.memberId
    this.open(group ? 'speaker' : 'line')
  }

  private correction(): void {
    if (!this.currentLine) return
    const line = this.currentLine
    this.change(async (token: number) => {
      const group: Association = { speaker: line.speaker, memberId: this.assignment }
      const body = this.panel === 'speaker' ? group : lineEdit(line, this.assignment, this.draft)
      if (!body) {
        this.panel = ''
        this.clearEditorState()
        return
      }
      const detail = await api<Detail>(this.path(), 'PATCH', body)
      if (token !== this.generation) return
      this.filter = ''
      this.done(token, detail)
    })
  }

  private move(): void {
    if (!this.item || !canEdit(this.item)) return
    if (this.destination && (!validDestination(null, this.destination, this.spaces) ||
      this.destination.id === this.item.spaceId)) {
      this.panel = 'move'
      this.error = '目标空间已变化，请重新选择。'
      return
    }
    this.change(async (token: number) => {
      const body: Move = { ids: [this.conversationId], spaceId: this.destination?.id ?? null }
      await api<Object>('/api/conversations/move', 'POST', body)
      if (token !== this.generation) return
      this.panel = ''
      this.clearEditorState()
      this.onRefresh()
      const next = await api<Detail>(this.path())
      if (token === this.generation) this.apply(next)
    })
  }

  private confirmRemove(): void {
    if (!this.item || this.item.readOnly || this.busy) return
    const title = titleOf(this.item.title)
    const id = this.conversationId
    this.dialogs.show(this.getUIContext(), {
      title: '删除「' + title + '」？',
      message: '原声、逐字稿和总结都会删除，删除后无法恢复。',
      cancelLabel: '取消',
      confirmLabel: '删除对话',
      destructive: true,
      onConfirm: () => {
        if (!this.alive || this.busy || this.conversationId !== id) return
        this.remove()
      }
    })
  }

  private remove(): void {
    this.stopSerial++
    this.change(async (token: number) => {
      await api<Object>(this.path(), 'DELETE')
      if (token !== this.generation) return
      this.item = null
      this.panel = ''
      this.clearEditorState()
      this.onRefresh()
      this.onClose()
    })
  }

  private checkServices(): void {
    this.change(async (token: number) => {
      const config = await api<Services>('/api/settings')
      if (token !== this.generation) return
      this.settings = config
      this.panel = (this.item?.sentences.length ? !!config.route : config.speechConfigured) ? 'retry' : 'settings'
    })
  }

  private retry(): void {
    if (!this.settings || !this.item || updating(this.item)) return
    const body: Retry = { settingsVersion: this.settings.version }
    this.change(async (token: number) => {
      this.done(token, await api<Detail>(this.path() + '/retry', 'POST', body))
    })
  }

  private play(line: Sentence): void {
    this.selection = { startMs: line.startMs, endMs: line.endMs, serial: this.selection.serial + 1 }
  }

  private track(ms: number): void {
    const next = this.tracker.find(ms)
    if (next !== this.activeLine) this.activeLine = next
  }

  private chooseTab(next: number): void {
    this.tab = next
    this.citation = ''
    this.scroller.scrollEdge(Edge.Top)
  }

  private selectVoice(key: string): void {
    this.filter = key
    this.rows = this.transcript.matching(key)
  }

  private activeCitation(prefix: string): TranscriptRow | undefined {
    if (!this.citation.startsWith(prefix)) return undefined
    return this.transcript.byId.get(this.citation.slice(prefix.length))
  }

  private excerptRow(point: Point): TranscriptRow | undefined {
    if (!point.sentenceIds.length) return undefined
    return this.transcript.byId.get(point.sentenceIds[0])
  }

  private retryLabel(): string {
    if (!this.item) return '继续处理'
    if (this.item.status === 'failed') return '重试'
    return this.item.summary ? '重做总结' : '继续处理'
  }

  private status(): string {
    if (!this.item) return ''
    if (this.item.readOnly && ['failed', 'needs_speech', 'needs_model'].includes(this.item.status)) {
      return '等待发起人处理'
    }
    return statusLabel(this.item.status)
  }

  private canCollapse(): boolean {
    return !!this.item && this.item.status === 'done' && !this.item.error && !this.item.stale &&
      !(this.fallbackPrivate && !this.item.spaceId && !this.item.readOnly)
  }

  @Builder
  private note(label: string) {
    Text(label).fontSize(14).lineHeight(22).fontColor(soft)
  }

  @Builder
  private link(label: string, action: () => void, negative: boolean = false) {
    Button(label).fontSize(14).fontColor(negative ? danger : green).fontWeight(FontWeight.Medium)
      .height(40).padding({ left: 8, right: 8 }).backgroundColor(Color.Transparent)
      .enabled(!this.busy).onClick(action)
  }

  @Builder
  private tabTitle(index: number, label: string) {
    Column({ space: 9 }) {
      Text(label).fontSize(16).fontWeight(FontWeight.Medium).fontColor(this.tab === index ? green : soft)
      Column().height(3).width(26).borderRadius(2).backgroundColor(this.tab === index ? green : Color.Transparent)
    }.layoutWeight(1).padding({ top: 14 }).onClick(() => this.chooseTab(index))
  }

  @Builder
  private header() {
    Column({ space: 10 }) {
      if (this.tab !== 1) {
        Row({ space: 8 }) {
          Column({ space: 5 }) {
            if (canEdit(this.item!)) {
              Row({ space: 6 }) {
                Text(titleOf(this.item!.title)).fontSize(23).lineHeight(32).fontWeight(FontWeight.Bold).fontColor(ink)
                  .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis }).flexShrink(1)
                SymbolGlyph($r('sys.symbol.pencil_line')).fontSize(16).fontColor([green])
              }.accessibilityText('编辑话题，' + titleOf(this.item!.title)).onClick(() => this.editTopic())
            } else {
              Text(titleOf(this.item!.title)).fontSize(23).lineHeight(32).fontWeight(FontWeight.Bold).fontColor(ink)
                .maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
            }
            Text(when(this.item!.startedAt)).fontSize(13).fontColor(soft)
          }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          if (titleOf(this.item!.title).length <= 8) {
            Image($r('app.media.flower')).width(70).height(60).objectFit(ImageFit.Contain)
          }
        }.width('100%')
      }
      Row({ space: 6 }) {
        Text(scope(this.item!)).fontSize(13).fontColor(this.item!.spaceId ? green : soft).layoutWeight(1)
        if (this.canCollapse()) {
          this.link(this.expanded ? '收起详情' : '对话详情', () => { this.expanded = !this.expanded })
        }
        if (!this.item!.readOnly) {
          Button({ type: ButtonType.Circle }) {
            SymbolGlyph($r('sys.symbol.ellipsis_circle')).fontSize(23).fontColor([green])
          }.width(44).height(44).backgroundColor(Color.Transparent)
          .accessibilityText('更多对话操作').enabled(!this.busy).onClick(() => this.open('actions'))
        }
      }.width('100%')
      if (this.fallbackPrivate && !this.item!.spaceId && !this.item!.readOnly) {
        Text('原空间已失效，录音已保存到个人空间，仅你可见。').fontSize(14).lineHeight(21).fontColor(warm)
      }
      if (!this.canCollapse() || this.expanded) {
        Column({ space: 7 }) {
          Row() {
            Text(this.status()).layoutWeight(1).fontWeight(FontWeight.Medium).fontSize(16).fontColor(green)
            if (!this.item!.readOnly && !updating(this.item!)) {
              this.link(this.retryLabel(), () => this.checkServices())
            }
          }.width('100%')
          if (this.item!.error && !this.item!.readOnly) {
            this.note(this.item!.error!)
          }
          if (this.item!.stale) {
            Text('原话或归属有改动，总结可能需要更新。').fontSize(14).lineHeight(21).fontColor(warm)
          }
          if (this.item!.status === 'uploading') {
            this.note('请在录音设备上继续上传，同步后可编辑话题。')
          } else if (updating(this.item!)) {
            this.note('可以先离开，处理完成后再回来看看。')
          }
          if (!this.item!.readOnly) {
            Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
              if (canEdit(this.item!)) {
                this.link('编辑话题', () => this.editTopic())
                this.link('移动空间', () => this.moveTopic())
              }
              this.link('删除对话', () => this.confirmRemove(), true)
            }
          }
        }.alignItems(HorizontalAlign.Start).padding(12).borderRadius(16)
        .border({ color: separator, width: 1 }).backgroundColor(Color.White).width('100%')
      }
      if (this.item!.sentences.length) {
        Row() {
          this.tabTitle(0, '回顾')
          this.tabTitle(1, '逐字稿')
          if (!this.item!.readOnly) {
            this.tabTitle(2, '发言人')
          }
        }.width('100%').border({ width: { bottom: 1 }, color: separator })
      }
      if (this.busy) {
        LoadingProgress().width(26).height(26).color(green)
      }
    }.width('100%')
  }

  @Builder
  private quote(row: TranscriptRow) {
    Column({ space: 6 }) {
      Row({ space: 8 }) {
        Avatar({ name: row.voice.label, avatar: row.voice.member?.avatar || '',
          color: row.voice.member?.color || row.voice.color, photoId: row.voice.member?.photoId ?? null,
          memberId: row.voice.member?.id || '', diameter: 27 })
        Text(row.voice.label).layoutWeight(1).fontSize(14).fontColor(ink).fontWeight(FontWeight.Medium)
        SymbolGlyph($r('sys.symbol.play_fill')).fontSize(12).fontColor([warm])
        Text(clock(row.line.startMs / 1000)).fontSize(13).fontColor(warm)
      }.width('100%')
      Text('「' + row.line.text + '」').fontSize(15).lineHeight(24).fontColor(ink)
    }.width('100%').padding(14).borderRadius(15).alignItems(HorizontalAlign.Start)
    .accessibilityText('回听 ' + clock(row.line.startMs / 1000) + '，' + row.voice.label + '，' + row.line.text)
    .backgroundColor(this.activeLine === row.line.id ? tint : '#FAEED7').onClick(() => this.play(row.line))
  }

  @Builder
  private chapter(index: number, title: string, points: Point[]) {
    Column({ space: 10 }) {
      Row({ space: 10 }) {
        Text('0' + index).fontSize(17).fontStyle(FontStyle.Italic).fontColor(green)
        Text(title).fontSize(19).fontWeight(FontWeight.Bold).fontColor(ink)
      }.width('100%')
      if (!points.length) {
        this.note('这次没有明确提及。')
      }
      ForEach(points, (point: Point, i: number) => {
        Column({ space: 7 }) {
          Text(point.text).fontSize(16).lineHeight(26).fontColor(ink)
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(this.transcript.citations(point.sentenceIds), (row: TranscriptRow) => {
              Button() {
                Row({ space: 5 }) {
                  SymbolGlyph($r('sys.symbol.play_fill')).fontSize(11)
                    .fontColor([this.citation === index + '/' + i + '/' + row.line.id ? Color.White : '#285E76'])
                  Text(clock(row.line.startMs / 1000)).fontSize(13)
                    .fontColor(this.citation === index + '/' + i + '/' + row.line.id ? Color.White : '#285E76')
                }
              }.height(32).padding({ left: 11, right: 11 }).margin({ right: 6, bottom: 4 })
                .backgroundColor(this.citation === index + '/' + i + '/' + row.line.id ? green : '#E2F1F6')
                .accessibilityText('回听' + row.voice.label + ' ' + clock(row.line.startMs / 1000))
                .onClick(() => {
                  const key = index + '/' + i + '/' + row.line.id
                  this.citation = this.citation === key ? '' : key
                  if (this.citation) this.play(row.line)
                })
            }, (row: TranscriptRow) => index + '/' + i + '/' + row.line.id + '/' + row.voice.label)
          }
          if (this.activeCitation(index + '/' + i + '/')) {
            this.quote(this.activeCitation(index + '/' + i + '/')!)
          }
        }.alignItems(HorizontalAlign.Start).width('100%')
      }, (point: Point, i: number) => index + '/' + i + '/' + point.text + '/' + point.sentenceIds.join(','))
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  private summary() {
    Column({ space: 18 }) {
      if (!this.item!.readOnly && this.transcript.unassigned) {
        Button('试听并关联发言人    ›').width('100%').height(46).fontSize(15)
          .backgroundColor(tint).fontColor(green).onClick(() => this.chooseTab(2))
      }
      if (this.item!.summary && this.item!.reviewMode === 'excerpts') {
        Text('原话摘录').fontSize(20).fontWeight(FontWeight.Bold).fontColor(ink)
        this.note('摘自自动转写的逐字稿，点选一句回听原声。摘录中的建议还需要大家一起确认。')
        ForEach(this.item!.summary!.views, (point: Point) => {
          if (this.excerptRow(point)) {
            this.quote(this.excerptRow(point)!)
          }
        }, (point: Point, i: number) => {
          const row = this.excerptRow(point)
          return i + '/' + (row ? row.line.id + '/' + row.voice.label + '/' + row.line.text : point.sentenceIds.join(','))
        })
      } else if (this.item!.summary) {
        this.note('由 AI 整理，点时间回听原话核对。')
        this.chapter(1, '各自的心声', this.item!.summary!.views)
        this.chapter(2, '一起说定的事', this.item!.summary!.agreements)
        this.chapter(3, '留到下次再聊', this.item!.summary!.open)
        this.chapter(4, '接下来要做的事', this.item!.summary!.actions)
      } else {
        Text(this.item!.sentences.length ? '逐字稿已就绪' : '先听听原声')
          .fontSize(19).fontWeight(FontWeight.Medium).fontColor(ink)
        this.note(this.item!.sentences.length ? '现在可以先读一读逐字稿，核对当时的原话。' :
          '转写和总结准备好后会出现在这里。')
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  @Builder
  private speakers() {
    Column({ space: 14 }) {
      this.note('先试听代表句，给这次对话的发言人关联姓名。个别分错的句子可以在逐字稿里纠正。')
      ForEach(this.transcript.samples, (row: TranscriptRow) => {
        Column() {
          Row() {
            Text('发言人 ' + row.line.speaker + (row.voice.member ? ' · ' + row.voice.member.name : ''))
              .fontSize(17).fontColor(ink).fontWeight(FontWeight.Medium).layoutWeight(1)
            this.link('关联成员', () => this.edit(row.line, true))
          }.width('100%')
          this.quote(row)
        }.width('100%')
      }, (row: TranscriptRow) => row.line.speaker + '/' + row.line.id + '/' + row.voice.key + '/' +
        row.voice.label + '/' + (row.voice.member?.name || '') + '/' + (row.voice.member?.photoId || ''))
      this.link('管理家庭成员', () => this.onSettings('family'))
    }.width('100%')
  }

  @Builder
  private voiceChip(key: string, label: string) {
    Button(label).fontSize(14).fontColor(this.filter === key ? Color.White : green)
      .height(36).backgroundColor(this.filter === key ? green : tint)
      .onClick(() => this.selectVoice(key))
  }

  @Builder
  private filters() {
    this.note('自动转写，可能包含人工纠正。点句子核对原声。')
    Scroll() {
      Row({ space: 8 }) {
        this.voiceChip('', '全部')
        ForEach(this.transcript.voices, (voice: Voice) => {
          this.voiceChip(voice.key, voice.label)
        }, (voice: Voice) => voice.key + '/' + voice.label)
      }
    }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).align(Alignment.Start).width('100%')
  }

  @Builder
  private transcriptList() {
    Repeat<TranscriptRow>(this.rows)
      .each((entry: RepeatItem<TranscriptRow>) => {
        ListItem() {
          Row() {
            Text() {
              Span(clock(entry.item.line.startMs / 1000) + '  ')
                .fontColor(this.activeLine === entry.item.line.id ? green : soft)
                .fontSize(12)
                .fontWeight(this.activeLine === entry.item.line.id ? FontWeight.Bold : FontWeight.Normal)
              Span(entry.item.voice.label + '  ').fontColor(entry.item.voice.color)
                .fontSize(14).fontWeight(FontWeight.Medium)
              Span(entry.item.line.text).fontColor(ink).fontSize(16)
            }.layoutWeight(1).lineHeight(26).padding({ left: 8, top: 12, bottom: 12 })
            .accessibilityText('回听 ' + clock(entry.item.line.startMs / 1000) + '，' +
              entry.item.voice.label + '，' + entry.item.line.text)
            .onClick(() => this.play(entry.item.line))
            if (!this.item!.readOnly) {
              Button('纠正').fontSize(13).fontColor(green).width(44).height(44).padding(0)
                .backgroundColor(Color.Transparent)
                .accessibilityText('纠正 ' + clock(entry.item.line.startMs / 1000) + '，' + entry.item.voice.label + ' 的这一句')
                .onClick(() => this.edit(entry.item.line, false))
            }
          }.width('100%').alignItems(VerticalAlign.Top)
          .backgroundColor(this.activeLine === entry.item.line.id ? tint : Color.Transparent)
          .border({
            width: { left: 3, bottom: 0.5 },
            color: { left: this.activeLine === entry.item.line.id ? green : Color.Transparent, bottom: separator }
          })
        }
      })
      .key((row: TranscriptRow) => row.line.id + '/' + row.voice.label + '/' + row.line.text)
      .virtualScroll()
  }

  @Builder
  private heading(label: string) {
    Text(label).fontSize(21).fontWeight(FontWeight.Bold).fontColor(ink)
  }

  @Builder
  private confirm(label: string, action: () => void, enabled: boolean = true, destructive: boolean = false) {
    Button(this.busy ? '请稍候…' : label).fontSize(16).fontColor(Color.White)
      .width('100%').height(46).backgroundColor(destructive ? danger : green)
      .enabled(enabled && !this.busy).onClick(action)
  }

  @Builder
  private titleForm() {
    this.heading('编辑话题')
    TextArea({ text: this.draft, placeholder: '围炉时光' }).fontSize(17).fontColor(ink)
      .height(110).backgroundColor(Color.White).border({ color: separator, width: 1, radius: 16 })
      .enabled(!this.busy).onChange((text: string) => { this.draft = text; this.error = '' })
    Text('留空时显示「围炉时光」   ' + this.draft.trim().length + ' / ' + titleLimit(this.item!.title))
      .fontSize(13).fontColor(this.draft.trim().length > titleLimit(this.item!.title) ? danger : soft)
    if (this.draft.trim().length > titleLimit(this.item!.title)) {
      Text('话题最多 ' + titleLimit(this.item!.title) + ' 个字符，请缩短后保存。')
        .fontSize(14).fontColor(danger).lineHeight(21)
    }
    if (this.conflict === 'space') {
      Text('对话所在空间已变更为' +
        (this.item!.spaceId ? '「' + (this.item!.spaceName || '共同空间') + '」' : '个人空间') +
        '，请确认后保存。')
        .fontSize(15).fontColor(warm).lineHeight(24)
    } else if (this.conflict === 'title') {
      Text('其他设备已修改话题。当前话题为「' + titleOf(this.item!.title) + '」。请确认是否覆盖。')
        .fontSize(15).fontColor(warm).lineHeight(24)
    }
    this.note(this.item!.spaceId ? '「' + (this.item!.spaceName || '共同空间') + '」的成员也会看到新话题。' : '个人空间，仅自己可见。')
    this.confirm(
      this.conflict === 'space' ? '确认保存' : this.conflict === 'title' ? '覆盖保存' : '保存话题',
      () => this.rename(),
      titleOf(this.draft) !== titleOf(this.item!.title) && this.draft.trim().length <= titleLimit(this.item!.title)
    )
  }

  @Builder
  private memberChip(id: string | null, label: string) {
    Button(label).fontSize(15).fontColor(id === this.assignment ? Color.White : green).height(39)
      .margin({ right: 8, bottom: 8 }).backgroundColor(id === this.assignment ? green : tint)
      .enabled(!this.busy).onClick(() => { this.assignment = id; this.error = '' })
  }

  @Builder
  private lineForm() {
    if (this.panel === 'line') {
      this.heading('纠正这一句')
      TextArea({ text: this.draft }).fontSize(17).fontColor(ink).height(140).maxLength(8192)
        .backgroundColor(Color.White).border({ color: separator, width: 1, radius: 16 })
        .enabled(!this.busy).onChange((text: string) => { this.draft = text; this.error = '' })
    } else {
      this.heading('关联发言人 ' + this.currentLine!.speaker)
      this.note('这次对话中该发言人的原话都会关联到所选成员，单独纠正过的归属会保留。')
    }
    this.link('回听原话', () => this.play(this.currentLine!))
    Flex({ wrap: FlexWrap.Wrap }) {
      this.memberChip(null, '待确认')
      ForEach(this.sortedMembers, (member: Member) => {
        this.memberChip(member.id, member.name)
      }, (member: Member) => member.id + '/' + member.name)
    }
    if (!this.members.length) {
      this.link('先添加家庭成员', () => this.onSettings('family'))
    }
    this.confirm('确认修改', () => this.correction(), this.panel === 'speaker' || this.draft.trim().length > 0)
  }

  @Builder
  private moveForm() {
    if (this.panel === 'move') {
      this.heading('选择新的空间')
      this.note('当前在' + scope(this.item!))
      if (this.item!.spaceId) {
        this.link('个人空间', () => {
          this.destination = null
          this.error = ''
          this.panel = 'moveConfirm'
        })
      }
      ForEach(this.spaces, (space: Space) => {
        if (space.id !== this.item!.spaceId) {
          this.link(space.name + ' · ' + (space.partnerName || '等待加入'), () => {
            this.destination = space
            this.error = ''
            this.panel = 'moveConfirm'
          })
        }
      }, (space: Space) => space.id + '/' + space.name + '/' + (space.partnerName || ''))
      this.link('创建或加入共同空间', () => this.onSpaces())
    } else {
      this.heading('移动到「' + (this.destination?.name || '个人空间') + '」？')
      if (this.item!.spaceId) {
        this.note('移出后，原空间的另一位成员无法继续查看。')
      }
      if (this.destination) {
        this.note((this.destination!.partnerName || '日后接受邀请的人') +
          '可以回听原声、查看逐字稿和总结。请确认所有参与者都同意分享。')
      } else {
        this.note('移到个人空间后，仅自己可见。')
      }
      this.confirm('确认移动', () => this.move())
    }
  }

  @Builder
  private editor() {
    Scroll() {
      Column({ space: 16 }) {
        if (this.panel === 'actions') {
          this.heading(titleOf(this.item!.title))
          this.note(scope(this.item!))
          if (canEdit(this.item!)) {
            this.link('编辑话题', () => this.editTopic())
            this.link('移动空间', () => this.moveTopic())
          }
          if (!updating(this.item!)) {
            this.link(this.retryLabel(), () => this.checkServices())
          }
          this.link('删除对话', () => this.confirmRemove(), true)
        } else if (this.panel === 'title') {
          this.titleForm()
        } else if (this.panel === 'line' || this.panel === 'speaker') {
          this.lineForm()
        } else if (this.panel === 'move' || this.panel === 'moveConfirm') {
          this.moveForm()
        } else if (this.panel === 'settings') {
          this.heading('还需要配置服务')
          this.note(this.item!.sentences.length ? '请为对话总结选择模型。' : '请先配置个人听悟凭据。')
          this.confirm('去设置', () => this.onSettings(this.item!.sentences.length ? 'ai' : 'speech'))
        } else if (this.panel === 'retry') {
          this.heading(this.item!.sentences.length ? '重新生成总结？' : '重新处理录音？')
          this.note(destinations(this.settings, !!this.item!.sentences.length) + ' 请确认所有参与者已同意。')
          this.confirm('已同意，继续', () => this.retry())
        }
        if (this.error) {
          Text(this.error).fontSize(14).fontColor(danger)
        }
        Button('取消').backgroundColor(tint).fontColor(green).width('100%').height(46)
          .enabled(!this.busy).onClick(() => { this.back() })
      }.width('100%').padding({ top: 12, bottom: 40 }).alignItems(HorizontalAlign.Start)
    }.width('100%').layoutWeight(1).align(Alignment.Top)
  }

  build() {
    Column({ space: 10 }) {
      if (this.item && this.item!.status !== 'uploading') {
        Playback({
          conversationId: this.conversationId,
          durationMs: this.item!.durationMs,
          bars: this.bars,
          selection: this.selection,
          stopSerial: this.stopSerial,
          onDuration: (ms: number) => this.syncDuration(ms),
          onProgress: (ms: number) => this.track(ms)
        })
      }
      if (this.item && this.panel && !this.item!.readOnly) {
        this.editor()
      } else {
        if (this.error) {
          Row({ space: 6 }) {
            Text(this.error).fontSize(14).fontColor(danger).layoutWeight(1)
            this.link('重新加载', () => this.load())
          }.width('100%')
        }
        if (this.item) {
          List({ scroller: this.scroller }) {
            ListItem() {
              Column({ space: 16 }) {
                this.header()
                if (this.tab === 0) {
                  this.summary()
                } else if (this.tab === 1) {
                  this.filters()
                } else if (!this.item!.readOnly) {
                  this.speakers()
                }
              }.width('100%').padding({ bottom: 10 })
            }
            if (this.tab === 1) {
              this.transcriptList()
            }
          }.layoutWeight(1).width('100%').contentEndOffset(34).backgroundColor('#FCFAF4')
        } else if (!this.error) {
          LoadingProgress().width(40).height(40).color(green).margin({ top: 20 })
        }
      }
    }.width('100%').height('100%').padding({ left: 18, right: 18, top: 6 }).backgroundColor('#FCFAF4')
  }
}
