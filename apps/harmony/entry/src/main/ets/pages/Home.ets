import { common } from '@kit.AbilityKit'
import { api, RequestError } from '../core/Api'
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

interface TransferState {
  id: string
  progress: string
  issue: string
}

@Component
export struct Home {
  @Prop user: User
  @Prop available: number
  @Prop tall: number
  @Prop fold: Fold
  setBack: (handler: () => boolean) => void = () => {}
  onExit: (expired: boolean) => void = () => {}
  onPrivacyExit: (closed: boolean, clean: boolean) => void = () => {}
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
  @State private jobs: TransferState[] = []
  @State private fallback: string[] = []
  @State private issue: string = ''
  private localSeq: number = 0
  private retrying: boolean = false
  private settingsGuard: (proceed: () => void) => void = (proceed: () => void) => proceed()
  @State private info: string = ''
  @State private ready: boolean = false
  private journal?: Journal
  private timer: number = -1
  private generation: number = 0
  private cloudSeq: number = 0
  private alive: boolean = true
  private stack: string[] = []
  private held: Set<string> = new Set()
  private privacyBusy: boolean = false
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
    if (this.active) {
      if (this.screen !== 'ritual') this.refresh()
    }
    else {
      this.automatic = false
      this.remote = this.remote.filter((row: Conversation) => !row.readOnly)
    }
  }

  private checkExpiry(): void {
    if (!this.privacyBusy && this.expired && this.screen !== 'ritual') this.onExit(true)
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

  private navigate(proceed: () => void): void {
    if (this.screen === 'settings') this.settingsGuard(proceed)
    else proceed()
  }

  private tabTo(history: boolean): void {
    this.navigate(() => { this.historyMode = history; this.show('') })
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
    this.navigate(() => {
      this.detail = id
      if (this.screen !== 'review') this.show('review')
    })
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
      this.fallback = this.fallback.filter((id: string) => rows.some((row: Conversation) => row.id === id && !row.spaceId))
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

  private async reloadLocal(): Promise<void> {
    if (!this.journal || !this.alive || this.screen === 'ritual') return
    const seq = ++this.localSeq
    try {
      const rows = await this.journal.list(true)
      if (seq === this.localSeq && this.alive && this.screen !== 'ritual') {
        this.issue = ''
        this.local = rows
        this.ready = true
        if (this.journal.damaged) this.info = '部分录音的本机索引无法读取，已保留原声。'
      }
    } catch { this.issue = '暂时无法核对本机录音，请检查存储并刷新。' }
  }

  private async refresh(manual: boolean = false): Promise<void> {
    if (this.privacyBusy || this.screen === 'ritual' || !this.alive || !this.active) return
    const seq = ++this.generation
    this.syncing = true
    this.automatic = false
    if (manual) { this.held.clear(); this.info = '' }
    await this.reloadLocal()
    if (seq !== this.generation) return
    const network = Promise.all([this.loadCloud(seq), this.loadSpaces(seq),
      api<Member[]>('/api/members').then((rows: Member[]) => {
        if (seq === this.generation) this.members = rows
      }).catch(() => {}),
      api<Services>('/api/settings').then((settings: Services) => {
        if (seq === this.generation) this.cfg = settings
      }).catch(() => { if (seq === this.generation) this.cfg = null })
    ])
    const pending = this.resumeTransfers(seq)
    await network
    if (seq !== this.generation) return
    this.syncing = false
    if (await pending && seq === this.generation && this.active) this.loadCloud(seq)
  }

  // Automatic retries stay sequential to avoid exhausting storage. Manual
  // actions on other recordings take their own lock and never wait for HTTP.
  private async resumeTransfers(seq: number): Promise<boolean> {
    if (this.retrying) return false
    this.retrying = true
    try { return await this.runQueue(seq) } finally { this.retrying = false }
  }

  private async runQueue(seq: number): Promise<boolean> {
    let changed = false
    for (const item of this.local) {
      if (seq !== this.generation || !this.active || !['', 'review'].includes(this.screen)) break
      if ((item.state === 'pending' && !this.held.has(item.id)) || item.state === 'deleting') {
        await this.transfer(item, false, item.state === 'deleting')
        changed = true
      }
    }
    return changed
  }

  private job(id: string): TransferState | undefined {
    return this.jobs.find((job: TransferState) => job.id === id)
  }

  private updateJob(id: string, progress: string, issue: string = ''): void {
    const next = this.jobs.filter((job: TransferState) => job.id !== id)
    if (progress || issue) next.push({ id, progress, issue })
    this.jobs = next
  }

  private async transfer(item: RecordItem, confirm: boolean, remove: boolean): Promise<void> {
    const latest = this.item(item.id)
    if (!this.journal || !this.alive || !latest || this.screen === 'ritual' ||
      latest.state !== item.state || latest.durationMs !== item.durationMs || latest.phase !== item.phase) return
    const key = this.user.id + '/' + item.id
    if (transfers.has(key)) return
    transfers.add(key)
    this.updateJob(item.id, remove ? '正在删除' : '检查本机原声')
    let problem = ''
    this.held.delete(item.id)
    try {
      if (remove) {
        await this.journal.remove(item.id)
        this.cloudSeq++
        this.remote = this.remote.filter((r: Conversation) => r.id !== item.id)
      } else {
        const result = await this.journal.send(item.id, confirm && item.state === 'recovered',
          (state: string) => this.updateJob(item.id, state), item.durationMs)
        this.cloudSeq++
        if (item.spaceId && !result.spaceId) {
          this.info = '共同空间已失效，本次录音已存入个人空间。'
          if (!this.fallback.includes(item.id)) this.fallback = [...this.fallback, item.id]
        }
        this.remote = [result, ...this.remote.filter((r: Conversation) => r.id !== result.id)]
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 422) this.held.add(item.id)
      problem = e instanceof RequestError ? e.message : '本机原声已保留，请检查存储和网络后重试。'
    } finally {
      await this.reloadLocal()
      transfers.delete(key)
      this.updateJob(item.id, '', problem)
      if (remove && !problem && this.screen === 'review' && this.detail === item.id) this.back()
    }
  }

  private exportLabel(): string {
    return this.jobs.find((job: TransferState) => job.progress.startsWith('正在导出原声') ||
      job.progress === '检查本机原声' || job.progress === '正在核对文件')?.progress || ''
  }

  private renamed(id: string, title: string): void {
    this.cloudSeq++
    const target = this.remote.find((r: Conversation) => r.id === id)
    if (target) {
      target.title = title
      this.remote = this.remote.slice()
    }
  }

  private async begin(): Promise<void> {
    if (this.preparing || !this.ready || this.exportLabel()) return
    this.preparing = true
    const space = this.current()
    const revision = this.generation
    const services = this.cfg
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
        settingsVersion: services?.version ?? null, spaceId: space?.id ?? null,
        spaceName: space?.name ?? null, partnerName: space?.partnerName ?? null
      }
      this.notice = audience(space) + ' ' + destinations(services)
      this.draft = draft
      this.generation++
      this.syncing = false
      this.screen = 'ritual'
    } finally { this.preparing = false }
  }

  private finished(item?: RecordItem): void {
    this.childBack = () => false
    this.stack = []
    this.screen = ''
    this.automatic = false
    if (this.expired) { this.checkExpiry(); return }
    if (item) {
      this.local = [item, ...this.local.filter((r: RecordItem) => r.id !== item.id)]
      this.review(item.id)
      if (item.state === 'pending' && this.active) this.transfer(item, false, false)
      else this.refresh()
    } else this.refresh()
  }

  private setup(): void {
    if (this.screen === 'setup') return
    this.navigate(() => {
      this.topic = ''
      this.selected = []
      this.show('setup')
    })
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
    const job = this.job(row.id)
    if (job?.progress) return job.progress
    if (job?.issue) return '同步遇到问题 · 点此处理'
    if (!row.spaceId && this.fallback.includes(row.id)) return '原空间失效，已转为个人 · ' + statusLabel(row.status)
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
      link('切换 ›', () => this.navigate(() => this.show('spaces', nested)))
    }.padding({ left: 12, right: 6, top: 8, bottom: 8 }).width('100%').borderRadius(16)
      .backgroundColor(Color.White).border({ width: 1, color: rule }).onClick(() => this.navigate(() => this.show('spaces', nested)))
    if (this.spaceIssue) { note(this.spaceIssue, warm) }
  }

  @Builder intro() {
    if (!this.columns().stacked) {
      Image($r('app.media.home')).width('100%').aspectRatio(1.95).borderRadius(18).objectFit(ImageFit.Cover)
    }
    Column({ space: 4 }) {
      heading('慢慢说，慢慢听')
      note('各自静心十分钟，再聊聊今天的心事。')
    }.alignItems(HorizontalAlign.Start)
    this.scope(false)
    if (this.screen !== 'setup') {
      action(this.exportLabel() || '开始一次围炉', () => this.setup(), this.ready && !this.exportLabel())
    }
    ForEach(this.local.filter((r: RecordItem) => ['pending', 'recovered'].includes(r.state) && !this.records().some((v: Conversation) => v.id === r.id)),
      (r: RecordItem) => {
        Text((this.job(r.id)?.progress || (this.job(r.id)?.issue ? '同步遇到问题' :
          r.state === 'recovered' ? '本机找回' : '等待同步')) + '  ·  ' + r.title + '  ›').fontSize(15).fontColor(warm).padding(14).width('100%')
          .backgroundColor(cream).borderRadius(14).onClick(() => this.review(r.id))
      }, (r: RecordItem) => r.id + r.state)
    if (this.local.some((r: RecordItem) => r.state === 'deleting')) {
      note('部分对话等待删除，联网后会自动继续。也可以下拉刷新。', warm)
    }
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
            if (this.issue) { note(this.issue, warm) }
            if (this.info) { note(this.info, warm) }
            if (!this.historyMode) {
              Row() {
                Text('最近的对话').fontFamily('HearthSerif').fontSize(20).fontWeight(FontWeight.Bold).fontColor(ink)
                Blank()
                link('查看全部 ›', () => this.tabTo(true))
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
        this.tab('围炉', $r('sys.symbol.flame'), !this.historyMode && !['settings', 'review'].includes(this.screen), () => this.tabTo(false))
        this.tab('回顾', $r('sys.symbol.clock'), (this.historyMode && this.screen !== 'settings') || this.screen === 'review', () => this.tabTo(true))
        this.tab('我的', $r('sys.symbol.person'), this.screen === 'settings', () => {
          if (this.screen !== 'settings') { this.section = 'mine'; this.show('settings') }
        })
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
        action('开始 10 分钟思考', () => this.begin(), this.ready && !this.preparing && !this.exportLabel())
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
        onClose: () => { this.childBack = () => false; this.back() },
        setGuard: (handler: (proceed: () => void) => void) => { this.settingsGuard = handler },
        onPrivacyExit: this.onPrivacyExit,
        setPrivacyBusy: (busy: boolean) => {
          this.privacyBusy = busy
          if (busy) { this.generation++; this.syncing = false }
          else this.checkExpiry()
        },
        transferring: () => Array.from(transfers).some((k: string) => k.startsWith(this.user.id + '/')),
        onRefresh: () => this.refresh(), onLogout: () => this.onExit(false), onSpaces: () => this.show('spaces', true),
        setBack: (handler: () => boolean) => { this.childBack = handler } })
    } else if (this.screen === 'spaces') {
      Spaces({ spaces: this.spaces, syncing: this.syncing, spaceIssue: this.spaceIssue,
        onPoll: () => { if (!this.syncing) this.refresh() }, currentId: this.spaceId, records: this.remote,
        onSelect: (id: string) => { this.choose(id); this.childBack = () => false; this.back() },
        onRefresh: () => { this.remote = []; this.refresh() }, setBack: (handler: () => boolean) => { this.childBack = handler } })
    } else if (this.screen === 'ritual') {
      Ritual({ journal: this.journal!, draft: this.draft, notice: this.notice, automatic: this.automatic,
        onDone: (row?: RecordItem) => this.finished(row), setBack: (handler: () => boolean) => { this.childBack = handler } })
    } else if (this.screen === 'review') {
      if (this.item(this.detail)) {
        LocalReview({ row: this.item(this.detail)!, dir: this.journal!.dir(this.detail),
          progress: this.job(this.detail)?.progress || '', busy: !!this.job(this.detail)?.progress,
          issue: this.job(this.detail)?.issue || '',
          submit: (item: RecordItem, remove: boolean) => this.transfer(item, true, remove) })
      } else {
        Review({ conversationId: this.detail, members: this.members, spaces: this.spaces,
          onRefresh: () => this.refresh(), onClose: () => { this.childBack = () => false; this.back() },
          fallbackPrivate: this.fallback.includes(this.detail),
          onTopic: (id: string, topic: string) => this.renamed(id, topic),
          onSettings: (section: string) => { this.section = section; this.show('settings', true) },
          onSpaces: () => this.show('spaces', true), setBack: (handler: () => boolean) => { this.childBack = handler } })
      }
    } else {
      Column({ space: 16 }) {
        Image($r('app.media.ritual')).width('100%').aspectRatio(1.8).objectFit(ImageFit.Cover).borderRadius(26)
        heading('此刻，想和谁聊一聊？')
        note('从左侧选择对话回听，或邀请家人坐下来聊聊。')
        if (this.historyMode) {
          action('开始一次围炉', () => this.setup(), this.ready && !this.exportLabel())
        } else {
          link('查看全部对话 ›', () => { this.historyMode = true })
        }
      }.width('100%').constraintSize({ maxWidth: 480 }).padding(24)
    }
  }

  @Builder companion() {
    Scroll() {
      Column({ space: 18 }) {
        Image($r('app.media.ritual')).width('100%').aspectRatio(1.55).borderRadius(18).objectFit(ImageFit.Cover)
        if (this.screen === 'setup' || this.screen === 'ritual') {
          heading(this.topic.trim() || '围炉时光')
          note('在场的家人 · ' + this.selected.length + ' 位', green)
          ForEach(this.members.filter((m: Member) => this.selected.includes(m.id)), (m: Member) => {
            Row({ space: 12 }) {
              Avatar({ name: m.name, memberId: m.id, avatar: m.avatar, color: m.color, photoId: m.photoId, diameter: 38 })
              Text(m.name).fontColor(ink).fontSize(17)
            }.width('100%').padding(10).borderRadius(16).backgroundColor(Color.White)
          }, (m: Member) => m.id + m.name + m.photoId)
          note(this.screen === 'ritual' ? this.notice : audience(this.current()))
        } else {
          heading('下一次围炉')
          note(audience(this.current()))
          note(destinations(this.cfg))
          action('开始一次围炉', () => this.setup(), this.ready && !this.exportLabel())
        }
      }.padding(24).alignItems(HorizontalAlign.Start).width('100%')
    }
  }

  private columns(): Columns { return new Columns(this.available, this.fold, this.tall) }

  build() {
    Flex({ direction: this.columns().stacked ? FlexDirection.Column : FlexDirection.Row }) {
      Stack() {
        if (this.screen === 'ritual') {
          Scroll() {
            Column({ space: 18 }) {
              Image($r('app.media.ritual')).width('100%').aspectRatio(1.52).constraintSize({ maxHeight: 210 })
                .objectFit(ImageFit.Cover).borderRadius(20)
              heading(this.draft.title)
              note(this.notice)
            }.padding(24)
          }.height('100%')
        } else { this.list() }
      }.width(this.columns().stacked ? '100%' : this.columns().list || '100%')
        .height(this.columns().stacked ? this.columns().list : '100%').flexShrink(0)
        .visibility(this.columns().list || !this.screen ? Visibility.Visible : Visibility.None)
      Column().width(this.columns().stacked ? '100%' : this.columns().gap)
        .height(this.columns().stacked ? this.columns().gap : '100%').flexShrink(0)
        .backgroundColor(rule).visibility(this.columns().gap ? Visibility.Visible : Visibility.None)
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
      }.flexGrow(1).flexBasis(0).alignSelf(ItemAlign.Stretch)
        .visibility(this.columns().list || this.screen ? Visibility.Visible : Visibility.None)
      if (this.columns().extra) {
        Column().width(this.columns().stacked ? '100%' : this.columns().extraGap)
          .height(this.columns().stacked ? this.columns().extraGap : '100%').flexShrink(0).backgroundColor(rule)
        Stack() {
          if (this.columns().extra >= 240) { this.companion() }
        }.width(this.columns().stacked ? '100%' : this.columns().extra)
          .height(this.columns().stacked ? this.columns().extra : '100%').flexShrink(0)
      }
    }.height('100%').width('100%').backgroundColor(paper)
  }
}
