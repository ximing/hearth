import { common } from '@kit.AbilityKit'
import { api, message, RequestError } from '../core/Api'
import { User, Space, Conversation, Member, Services, statusLabel, clock, when, Draft, destinations } from '../core/Model'
import { audience, sameSpace, RecordItem, timeline, Fold, Columns } from '../core/Policy'
import { Journal, preference } from '../core/Journal'
import { action, link, heading, note, green, paper, ink, rule, mint, warm, cream, soft } from '../components/Style'
import { Avatar } from '../components/Avatar'
import { Settings } from './Settings'
import { Review } from './Review'
import { Ritual, permission } from './Ritual'
import { Spaces } from './Spaces'
import { LocalReview } from './LocalReview'

// A session can expire while a signed PUT is still in flight.
const transfers = new Set<string>()

@Component
export struct Home {
  @Prop user: User
  @Prop available: number
  @Prop fold: Fold
  setBack: (handler: () => boolean) => void = () => {}
  onExit: (expired: boolean) => void = () => {}
  @StorageProp('hearth.active') @Watch('focusChanged') active: boolean = true
  @StorageProp('hearth.expired') @Watch('checkExpiry') expired: boolean = false
  @State private members: Member[] = []
  @State private spaces: Space[] = []
  @State private cfg: Services | null = null
  @State private remote: Conversation[] = []
  @State private local: RecordItem[] = []
  @State private spaceId: string = ''
  @State private spaceIssue: string = ''
  @State private offline: boolean = false
  @State private screen: string = ''
  @State private historyMode: boolean = false
  @State private search: string = ''
  @State private all: boolean = false
  @State private detail: string = ''
  @State private section: string = 'mine'
  @State private topic: string = ''
  @State private selected: string[] = []
  @State private automatic: boolean = false
  @State private preparing: boolean = false
  @State private draft: Draft = { title: '', memberIds: [], settingsVersion: null }
  @State private notice: string = ''
  @State private syncing: boolean = false
  @State private progress: string = ''
  @State private sending: string = ''
  @State private issue: string = ''
  @State private problemId: string = ''
  @State private info: string = ''
  @State private ready: boolean = false
  private journal?: Journal
  private timer: number = -1
  private generation: number = 0
  private cloudSeq: number = 0
  private alive: boolean = true
  private stack: string[] = []
  private held: Set<string> = new Set()
  private childBack: () => boolean = () => false

  private context(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext
  }

  aboutToAppear(): void {
    this.setBack(() => this.back())
    try { this.journal = new Journal(this.context(), this.user.id) } catch { this.issue = '本机录音目录不可用，请检查存储。' }
    this.refresh()
    this.timer = setInterval(() => {
      if (this.active && ['', 'review'].includes(this.screen)) this.refresh()
    }, 30000)
  }

  aboutToDisappear(): void {
    this.alive = false
    this.generation++
    clearInterval(this.timer)
  }

  private focusChanged(): void {
    this.generation++
    this.syncing = false
    if (this.screen === 'ritual') return
    if (this.active) this.refresh()
    else {
      this.automatic = false
      this.remote = this.remote.filter((row: Conversation) => !row.readOnly)
    }
  }

  private checkExpiry(): void {
    if (this.expired && this.screen !== 'ritual') this.onExit(true)
  }

  private back(): boolean {
    if (this.preparing || this.childBack()) return true
    if (this.screen === 'ritual') return true
    if (this.screen) {
      this.childBack = () => false
      this.screen = this.stack.pop() || ''
      this.refresh()
      return true
    }
    if (this.historyMode) { this.historyMode = false; return true }
    return false
  }

  private show(page: string, nested: boolean = false): void {
    if (this.preparing || this.screen === 'ritual') return
    if (nested && this.screen) this.stack.push(this.screen)
    else this.stack = []
    this.childBack = () => false
    this.screen = page
    if (page !== 'review' && !nested) this.detail = ''
    if (page === 'setup') this.automatic = false
  }

  private review(id: string): void {
    if (this.screen === 'ritual' || this.preparing) return
    this.detail = id
    if (this.screen !== 'review') this.show('review')
  }

  private current(): Space | null {
    return this.spaces.find((s: Space) => s.id === this.spaceId) ?? null
  }

  private choose(id: string): void {
    this.automatic = false
    this.spaceId = id
    this.all = false
    this.spaceIssue = ''
    try { preference(this.context(), 'space/' + this.user.id, id) }
    catch { this.spaceIssue = '选择未保存，下次开始前请核对空间。' }
  }

  private async loadCloud(seq: number): Promise<void> {
    const query = ++this.cloudSeq
    try {
      const rows = await api<Conversation[]>('/api/conversations?shared=1')
      if (seq !== this.generation || query !== this.cloudSeq) return
      this.remote = rows
      this.offline = false
    } catch {
      if (seq !== this.generation || query !== this.cloudSeq) return
      this.offline = true
      this.remote = this.remote.filter((r: Conversation) => !r.readOnly)
    }
  }

  private async loadSpaces(seq: number): Promise<void> {
    try {
      const spaces = await api<Space[]>('/api/spaces')
      if (seq !== this.generation) return
      const id = preference(this.context(), 'space/' + this.user.id)
      this.spaces = spaces
      this.spaceIssue = ''
      if (id && !spaces.some((s: Space) => s.id === id)) {
        this.choose('')
        this.spaceIssue = '原空间已失效，已返回个人空间。'
      } else this.spaceId = id
    } catch {
      if (seq !== this.generation) return
      this.spaces = []
      this.spaceId = ''
      this.spaceIssue = '无法核对空间，新录音仅自己可见。'
    }
  }

  private async reloadLocal(recover: boolean = false): Promise<void> {
    if (!this.journal) return
    try {
      const rows = await this.journal.list(recover)
      if (this.alive && this.screen !== 'ritual') {
        this.local = rows
        this.ready = true
        if (this.journal.damaged) this.info = '部分录音的本机索引无法读取，已保留原声。'
      }
    } catch { this.issue = '暂时无法核对本机录音，请检查存储并刷新。' }
  }

  private async refresh(manual: boolean = false): Promise<void> {
    if (this.screen === 'ritual' || !this.alive || !this.active) return
    const seq = ++this.generation
    this.syncing = true
    this.automatic = false
    if (manual) { this.held.clear(); this.info = '' }
    await this.reloadLocal(!this.ready)
    if (seq !== this.generation) return
    const network = Promise.all([this.loadCloud(seq), this.loadSpaces(seq),
      api<Member[]>('/api/members').then((rows: Member[]) => {
        if (seq === this.generation) this.members = rows
      }).catch(() => {}),
      api<Services>('/api/settings').then((settings: Services) => {
        if (seq === this.generation) this.cfg = settings
      }).catch(() => { if (seq === this.generation) this.cfg = null })
    ])
    await network
    if (seq !== this.generation) return
    this.syncing = false
    for (const item of this.local) {
      if (seq !== this.generation || !this.active || !['', 'review'].includes(this.screen)) break
      if ((item.state === 'pending' && !this.held.has(item.id)) || item.state === 'deleting') {
        await this.transfer(item, false, item.state === 'deleting')
      }
    }
  }

  private async transfer(item: RecordItem, confirm: boolean, remove: boolean): Promise<void> {
    if (!this.journal || this.sending || this.screen === 'ritual') return
    const key = this.user.id + '/' + item.id
    if (transfers.has(key)) return
    transfers.add(key)
    this.sending = item.id
    this.progress = remove ? '正在删除' : '检查本机原声'
    this.issue = ''
    this.held.delete(item.id)
    try {
      if (remove) {
        await this.journal.remove(item.id)
        this.cloudSeq++
        this.remote = this.remote.filter((r: Conversation) => r.id !== item.id)
      } else {
        const result = await this.journal.send(item.id, confirm, (state: string) => { this.progress = state })
        this.cloudSeq++
        if (item.spaceId && !result.spaceId) this.info = '共同空间已失效，本次录音已存入个人空间。'
        this.remote = [result, ...this.remote.filter((r: Conversation) => r.id !== result.id)]
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 422) this.held.add(item.id)
      this.issue = e instanceof RequestError ? e.message : '本机原声已保留，请检查存储和网络后重试。'
      this.problemId = item.id
    } finally {
      await this.reloadLocal()
      transfers.delete(key)
      this.sending = ''
      this.progress = ''
      if (remove && this.screen === 'review' && this.detail === item.id) this.back()
    }
  }

  private exporting(): boolean {
    return this.progress.startsWith('正在导出原声') || this.progress === '检查本机原声' || this.progress === '正在核对文件'
  }

  private async begin(): Promise<void> {
    if (this.preparing || this.syncing || !this.ready || this.exporting()) return
    this.preparing = true
    const space = this.current()
    const revision = this.generation
    try {
      if (space) {
        let fresh: Space[] = []
        try { fresh = await api<Space[]>('/api/spaces') } catch {}
        if (!sameSpace(space, fresh) || this.spaceId !== space.id) {
          this.choose('')
          this.spaceIssue = '共同空间有变化或无法验证，已切回个人空间，请重新确认。'
          return
        }
      }
      const allow = this.automatic && await permission(this.context())
      if (!this.alive || this.expired || !this.active || revision !== this.generation ||
        this.spaceId !== (space?.id || '')) { this.automatic = false; return }
      this.automatic = allow && this.automatic
      const draft: Draft = {
        title: this.topic.trim() || '围炉时光',
        memberIds: this.selected.filter((id: string) => this.members.some((m: Member) => m.id === id)),
        settingsVersion: this.cfg?.version ?? null, spaceId: space?.id ?? null,
        spaceName: space?.name ?? null, partnerName: space?.partnerName ?? null
      }
      this.notice = audience(space) + ' ' + destinations(this.cfg)
      this.draft = draft
      this.generation++
      this.screen = 'ritual'
    } finally { this.preparing = false }
  }

  private finished(item?: RecordItem): void {
    this.childBack = () => false
    this.stack = []
    this.screen = ''
    if (this.expired) { this.checkExpiry(); return }
    if (item) {
      this.local = [item, ...this.local.filter((r: RecordItem) => r.id !== item.id)]
      this.review(item.id)
      if (item.state === 'pending' && this.active) this.transfer(item, false, false)
    } else this.refresh()
  }

  private setup(): void {
    this.topic = ''
    this.selected = []
    this.show('setup')
  }

  private records(): Conversation[] {
    const all = this.historyMode && this.all
    const list = timeline(this.local, this.remote, this.spaceId, all)
    if (!this.historyMode) return list.slice(0, 2)
    const q = this.search.trim().toLowerCase()
    return list.filter((r: Conversation) => ((r.title || '围炉时光') + when(r.startedAt)).toLowerCase().includes(q))
  }

  private item(id: string): RecordItem | undefined {
    return this.local.find((row: RecordItem) => row.id === id)
  }

  private label(row: Conversation): string {
    if (this.sending === row.id) return this.progress
    const local = this.item(row.id)
    if (local) {
      if (local.phase === 'held') return '云端已删除 · 等待确认'
      if (local.gap) return '本机分段回听'
      return local.state === 'recovered' ? '本机找回' : '等待同步'
    }
    if (row.readOnly && ['needs_model', 'needs_speech', 'failed'].includes(row.status)) return '等待发起人处理'
    return statusLabel(row.status)
  }

  private dateLabel(): string {
    const d = new Date()
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · 周' + '日一二三四五六'.charAt(d.getDay())
  }

  @Builder row(row: Conversation) {
    Row({ space: 12 }) {
      Column({ space: 1 }) {
        Text(String(new Date(row.startedAt).getDate()).padStart(2, '0')).fontSize(23).fontColor(green)
          .fontFamily('HearthSerif').fontWeight(FontWeight.Bold)
        Text((new Date(row.startedAt).getMonth() + 1) + ' 月').fontSize(12).fontColor(soft)
      }.width(38)
      Column({ space: 6 }) {
        Text(row.title || '围炉时光').fontSize(16).fontColor(ink).fontWeight(FontWeight.Medium)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(clock(row.durationMs / 1000) + ' · ' + (row.readOnly ? (row.ownerName || '对方') + '发起 · 只读' :
          row.spaceName || '个人空间') + ' · ' + this.label(row)).fontColor(this.item(row.id) ? warm : soft)
          .fontSize(12).lineHeight(19)
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      Text('›').fontSize(22).fontColor(soft)
    }.width('100%').padding({ top: 13, bottom: 13, left: 6, right: 8 }).borderRadius(14)
      .backgroundColor(this.detail === row.id && this.screen === 'review' ? mint : this.item(row.id) ? cream : Color.Transparent)
      .onClick(() => this.review(row.id))
  }

  @Builder scope(nested: boolean) {
    Row({ space: 10 }) {
      Avatar({ name: this.current()?.name || '私', diameter: 36, spaceId: this.spaceId, photoId: this.current()?.photoId })
      Column({ space: 3 }) {
        Text(this.current()?.name || '个人空间').fontSize(15).fontColor(ink).maxLines(1).fontWeight(FontWeight.Medium)
        Text(!this.spaceId ? '仅自己可见' : this.current()?.partnerName ? '与' + this.current()?.partnerName + '共享' :
          '日后加入的人可见').fontSize(12).fontColor(soft)
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
      link('切换 ›', () => this.show('spaces', nested))
    }.padding({ left: 12, right: 6, top: 8, bottom: 8 }).width('100%').borderRadius(16)
      .backgroundColor(Color.White).border({ width: 1, color: rule }).onClick(() => this.show('spaces', nested))
    if (this.spaceIssue) { note(this.spaceIssue, warm) }
  }

  @Builder intro() {
    Image($r('app.media.home')).width('100%').aspectRatio(1.95).borderRadius(18).objectFit(ImageFit.Cover)
    Column({ space: 4 }) {
      heading('慢慢说，慢慢听')
      note('各自静心十分钟，再聊聊今天的心事。')
    }.alignItems(HorizontalAlign.Start)
    this.scope(false)
    action(this.exporting() ? this.progress : '开始一次围炉', () => this.setup(), this.ready && !this.exporting())
    ForEach(this.local.filter((r: RecordItem) => r.state === 'recovered' && !this.records().some((v: Conversation) => v.id === r.id)),
      (r: RecordItem) => {
        Text('本机找回  ·  ' + r.title + '  ›').fontSize(15).fontColor(warm).padding(14).width('100%')
          .backgroundColor(cream).borderRadius(14).onClick(() => this.review(r.id))
      }, (r: RecordItem) => r.id)
  }

  @Builder list() {
    Column() {
      Refresh({ refreshing: $$this.syncing }) {
        Scroll() {
          Column({ space: 12 }) {
            Row({ space: 8 }) {
              Image($r('app.media.mark')).width(31).height(31)
              heading(this.historyMode ? '对话回顾' : '围炉')
              Blank()
              if (!this.historyMode) { Text(this.dateLabel()).fontColor(soft).fontSize(13) }
              else { link(this.all ? '全部空间 ▾' : '当前空间 ▾', () => { this.all = !this.all }) }
            }.width('100%').height(40)
            if (!this.historyMode) {
              this.intro()
            } else {
              Search({ value: this.search, placeholder: '搜索话题、日期' }).height(44).backgroundColor(Color.White)
                .onChange((v: string) => { this.search = v })
              if (!this.all) { this.scope(false) }
            }
            if (this.offline) { note('暂时离线，仍可录音。联网后下拉刷新。', warm) }
            if (this.issue) {
              Text(this.issue).fontSize(14).fontColor(warm).onClick(() => {
                if (this.item(this.problemId)) this.review(this.problemId)
              })
            }
            if (this.info) { note(this.info, warm) }
            if (!this.historyMode) {
              Row() {
                Text('最近的对话').fontFamily('HearthSerif').fontSize(20).fontWeight(FontWeight.Bold).fontColor(ink)
                Blank()
                link('查看全部 ›', () => { this.historyMode = true; this.show('') })
              }.width('100%')
            }
            Column({ space: 3 }) {
              ForEach(this.records(), (row: Conversation) => { this.row(row) },
                (row: Conversation) => row.id + row.updatedAt + row.status + row.title + row.spaceId)
              if (!this.records().length) {
                note(this.syncing ? '正在查找对话…' : this.search && this.historyMode ? '没有匹配的对话' : '第一次围炉后，可以在这里回听。')
              }
            }.width('100%')
          }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 19, right: 19, top: 14, bottom: 24 })
        }.width('100%').height('100%').scrollBar(BarState.Off).align(Alignment.Top)
      }.layoutWeight(1).onRefreshing(() => this.refresh(true))
      Divider().color(rule)
      Row() {
        this.tab('围炉', $r('sys.symbol.flame'), !this.historyMode && !['settings', 'review'].includes(this.screen), () => { this.historyMode = false; this.show('') })
        this.tab('回顾', $r('sys.symbol.clock'), (this.historyMode && this.screen !== 'settings') || this.screen === 'review', () => { this.historyMode = true; this.show('') })
        this.tab('我的', $r('sys.symbol.person'), this.screen === 'settings', () => { this.section = 'mine'; this.show('settings') })
      }.height(62).width('100%').backgroundColor(Color.White)
    }.height('100%').width('100%')
  }

  @Builder tab(label: string, symbol: Resource, selected: boolean, tap: () => void) {
    Column({ space: 2 }) {
      SymbolGlyph(symbol).fontSize(22).fontColor([selected ? green : soft])
      Text(label).fontSize(13).fontColor(selected ? green : soft).fontWeight(selected ? FontWeight.Bold : FontWeight.Normal)
    }.layoutWeight(1).height('100%').justifyContent(FlexAlign.Center).onClick(tap)
  }

  @Builder setupPage() {
    Scroll() {
      Column({ space: 18 }) {
        heading('今天，想聊些什么？')
        TextInput({ text: this.topic, placeholder: '写下话题，或留到开口时再说' }).maxLength(64)
          .height(52).backgroundColor(Color.White).onChange((v: string) => { this.topic = v; this.automatic = false })
        Row() {
          Text('在场的家人').fontSize(18).fontColor(ink).fontWeight(FontWeight.Bold)
          Blank()
          link('管理成员 ›', () => { this.section = 'family'; this.show('settings', true) })
        }.width('100%')
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(this.members, (m: Member) => {
            Row({ space: 6 }) {
              Avatar({ name: m.name, memberId: m.id, avatar: m.avatar, color: m.color, photoId: m.photoId, diameter: 34 })
              Text((this.selected.includes(m.id) ? '✓ ' : '') + m.name).fontColor(green).fontSize(15)
            }.padding(6).margin(4).backgroundColor(this.selected.includes(m.id) ? mint : Color.White).borderRadius(28)
              .onClick(() => {
                this.selected = this.selected.includes(m.id) ? this.selected.filter((id: string) => id !== m.id) :
                  [...this.selected, m.id].slice(0, 100)
                this.automatic = false
              })
          }, (m: Member) => m.id + m.name + m.photoId)
        }
        note('也可以稍后回听，再标记是谁说的。')
        this.scope(true)
        Column({ space: 10 }) {
          Text('录音前，先征得每个人同意').fontWeight(FontWeight.Bold).fontColor(ink).fontSize(17)
          note(audience(this.current()) + ' ' + destinations(this.cfg))
          note('每 10 分钟提示音可在录音中关闭。外放时提示音可能被录入。')
          Row({ space: 8 }) {
            Checkbox().enabled(!this.syncing).select(this.automatic).selectedColor(green).onChange((v: boolean) => { this.automatic = v })
            Text('大家已同意上述处理方式，静心提醒音结束后自动开始录音。').fontSize(14).fontColor(ink).lineHeight(22).layoutWeight(1)
          }.width('100%')
        }.alignItems(HorizontalAlign.Start).backgroundColor(Color.White).borderRadius(18).padding(16)
        action('开始 10 分钟思考', () => this.begin(), !this.preparing && !this.syncing && !this.exporting())
        note(this.automatic ? '思考期间不录音。请保持应用在前台。' : '未勾选时只提醒，等大家同意后再录音。')
      }.padding(21).width('100%').alignItems(HorizontalAlign.Start).enabled(!this.preparing)
    }.align(Alignment.Top).width('100%').height('100%')
  }

  private titleBar(): string {
    if (this.screen === 'review') return '对话回顾'
    if (this.screen === 'settings') return '我的'
    if (this.screen === 'spaces') return '空间'
    if (this.screen === 'ritual') return '围炉时光'
    return '准备围炉'
  }

  @Builder content() {
    if (this.screen === 'setup') {
      this.setupPage()
    } else if (this.screen === 'settings') {
      Settings({ user: this.user, members: this.members, initialSection: this.section, spaceName: this.current()?.name || '个人空间',
        onRefresh: () => this.refresh(), onLogout: () => this.onExit(false), onSpaces: () => this.show('spaces', true),
        setBack: (handler: () => boolean) => { this.childBack = handler } })
    } else if (this.screen === 'spaces') {
      Spaces({ spaces: this.spaces, currentId: this.spaceId, records: this.remote,
        onSelect: (id: string) => { this.choose(id); this.childBack = () => false; this.back() },
        onRefresh: () => { this.remote = []; this.refresh() }, setBack: (handler: () => boolean) => { this.childBack = handler } })
    } else if (this.screen === 'ritual') {
      Ritual({ journal: this.journal!, draft: this.draft, notice: this.notice, automatic: this.automatic,
        onDone: (row?: RecordItem) => this.finished(row), setBack: (handler: () => boolean) => { this.childBack = handler } })
    } else if (this.screen === 'review') {
      if (this.item(this.detail)) {
        LocalReview({ row: this.item(this.detail)!, dir: this.journal!.dir(this.detail),
          progress: this.sending === this.detail ? this.progress : '', busy: !!this.sending,
          issue: this.problemId === this.detail ? this.issue : '',
          submit: (item: RecordItem, remove: boolean) => this.transfer(item, true, remove) })
      } else {
        Review({ conversationId: this.detail, members: this.members, spaces: this.spaces,
          onRefresh: () => this.refresh(), onClose: () => { this.childBack = () => false; this.back() },
          onSettings: () => { this.section = 'mine'; this.show('settings', true) },
          onSpaces: () => this.show('spaces', true), setBack: (handler: () => boolean) => { this.childBack = handler } })
      }
    } else {
      Column({ space: 16 }) {
        Image($r('app.media.ritual')).width('100%').aspectRatio(1.8).objectFit(ImageFit.Cover).borderRadius(26)
        heading('此刻，想和谁聊一聊？')
        note('从左侧选择对话回听，或邀请家人坐下来聊聊。')
        if (this.historyMode) {
          action('开始一次围炉', () => this.setup(), this.ready && !this.exporting())
        } else {
          link('查看全部对话 ›', () => { this.historyMode = true })
        }
      }.width('100%').constraintSize({ maxWidth: 480 }).padding(24)
    }
  }

  private columns(): Columns { return new Columns(this.available, this.fold) }

  build() {
    Row() {
      Stack() {
        if (this.screen === 'ritual') {
          Column({ space: 18 }) {
            Image($r('app.media.ritual')).width('100%').aspectRatio(1.52).objectFit(ImageFit.Cover).borderRadius(20)
            heading(this.draft.title)
            note(this.notice)
          }.padding(24)
        } else { this.list() }
      }.width(this.columns().list || '100%').height('100%').visibility(this.columns().list || !this.screen ? Visibility.Visible : Visibility.None)
      Column().width(this.columns().gap).height('100%').backgroundColor(rule).visibility(this.columns().gap ? Visibility.Visible : Visibility.None)
      Column() {
        if (this.screen) {
          Row() {
            link('‹ 返回', () => this.back())
            Blank()
            Text(this.titleBar()).fontColor(ink).fontSize(17).fontWeight(FontWeight.Medium)
            Column().width(65)
          }.height(48).width('100%').padding({ left: 8, right: 8 })
          Divider().color(rule)
        }
        Stack() { this.content() }.layoutWeight(1).width('100%').constraintSize({ maxWidth: 880 })
      }.layoutWeight(1).height('100%').visibility(this.columns().list || this.screen ? Visibility.Visible : Visibility.None)
    }.height('100%').width('100%').backgroundColor(paper)
  }
}
