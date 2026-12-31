import { common } from '@kit.AbilityKit'
import { api, CancelToken, RequestError } from '../core/Api'
import { User, Space, Conversation, Member, Services, ProviderInfo, statusLabel, clock, when, Draft, destinations } from '../core/Model'
import { SettingsData, Provider } from '../core/SettingsModel'
import { audience, sameSpace, RecordItem, timeline, Fold, Columns } from '../core/Policy'
import { CancelRegistration, Journal, preference, savePreference } from '../core/Journal'
import { action, backButton, link, heading, note, green, paper, ink, rule, mint, warm, cream, soft } from '../components/Style'
import { Avatar } from '../components/Avatar'
import { DialogScope } from '../components/Dialog'
import { Settings, MineTab } from './Settings'
import { Review } from './Review'
import { Ritual, permission } from './Ritual'
import { Spaces } from './Spaces'
import { LocalReview } from './LocalReview'

interface ActiveTransfer {
  id: string
  owner: string
  remove: boolean
  token: CancelToken
  promise: Promise<void>
  label: string
  percent: number
}

interface TransferJob {
  id: string
  progress: string
  percent: number
  issue: string
}

interface QueueSummary {
  changed: boolean
  failures: string[]
}

type TransferListener = (id: string, progress: string, percent: number, issue: string) => void

class TransferCancel implements CancelRegistration {
  private token: CancelToken

  constructor(token: CancelToken) {
    this.token = token
  }

  register(fn: () => void): void {
    this.token.onCancel(fn)
  }
}

// A session can expire or Home can rebuild while a signed PUT is still in flight.
const transfers = new Map<string, ActiveTransfer>()
const transferListeners = new Map<string, TransferListener>()

@Component
export struct Home {
  @Prop @Watch('userChanged') user: User
  @Prop @Watch('layoutChanged') available: number
  @Prop @Watch('layoutChanged') tall: number
  @Prop @Watch('layoutChanged') fold: Fold
  setBack: (handler: () => boolean) => void = () => {}
  onExit: (expired: boolean) => void = () => {}
  onPrivacyExit: (closed: boolean, clean: boolean) => void = () => {}
  @StorageProp('hearth.active') @Watch('focusChanged') active: boolean = true
  @StorageProp('hearth.expired') @Watch('checkExpiry') expired: boolean = false
  @State private accountUser: User = { id: '', name: '', email: '', photoId: null }
  @State private userPhotoId: string = ''
  @State private layout: Columns = new Columns(360, new Fold(), 760)
  @State private members: Member[] = []
  @State @Watch('rebuildDerived') private spaces: Space[] = []
  @State private cfg: Services | null = null
  @State @Watch('rebuildDerived') private remote: Conversation[] = []
  @State @Watch('rebuildDerived') private local: RecordItem[] = []
  @State @Watch('rebuildDerived') private spaceId: string = ''
  @State private spaceIssue: string = ''
  @State private offline: boolean = false
  @State private screen: string = ''
  @State @Watch('rebuildDerived') private activeTab: string = 'home'
  @State @Watch('rebuildDerived') private search: string = ''
  @State @Watch('rebuildDerived') private all: boolean = false
  @State private detail: string = ''
  @State private section: string = 'family'
  @State private sectionSeq: number = 0
  @State private editPerson: Member | null = null
  @State private settingsTitle: string = '我的'
  @State private topic: string = ''
  @State private selected: string[] = []
  @State private automatic: boolean = false
  @State private micDenied: boolean = false
  @State private preparing: boolean = false
  @State private draft: Draft = { title: '', memberIds: [], settingsVersion: null }
  @State private notice: string = ''
  @State private localNotice: string = ''
  @State private syncing: boolean = false
  @State private pulling: boolean = false
  @State private scopeOpen: boolean = false
  @State private setupScopeOpen: boolean = false
  @State private jobs: TransferJob[] = []
  @State private fallback: string[] = []
  @State private issue: string = ''
  @State private info: string = ''
  @State private ready: boolean = false
  @State private cachedRecords: Conversation[] = []
  @State private cachedBackups: RecordItem[] = []
  @State private hasDeleting: boolean = false
  private localById: Map<string, RecordItem> = new Map()
  private membersFp: string = ''
  private spacesFp: string = ''
  private localSeq: number = 0
  private prefSeq: number = 0
  private retrying: boolean = false
  private settingsGuard: (proceed: () => void) => void = (proceed: () => void) => proceed()
  private dialogs: DialogScope = new DialogScope()
  private journal?: Journal
  private timer: number = -1
  private generation: number = 0
  private cloudSeq: number = 0
  private alive: boolean = true
  private stack: string[] = []
  private held: Set<string> = new Set()
  private privacyBusy: boolean = false
  private childBack: () => boolean = () => false
  private transferListener?: TransferListener
  private listenerOwner: string = ''

  private context(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext
  }

  aboutToAppear(): void {
    this.alive = true
    this.userChanged()
    this.layoutChanged()
    this.setBack(() => this.back())
    this.registerTransferListener()
    this.hydrateActiveJobs()
    try { this.journal = new Journal(this.context(), this.user.id) } catch { this.issue = '本机录音目录不可用，请检查存储。' }
    this.rebuildDerived()
    this.refresh()
    this.timer = setInterval(() => {
      if (!this.active) return
      if (this.screen === '' || (this.screen === 'review' && this.layout.list > 0)) {
        this.refresh()
      }
    }, 30000)
  }

  aboutToDisappear(): void {
    this.alive = false
    this.generation++
    this.dialogs.dismiss()
    clearInterval(this.timer)
    if (this.listenerOwner && transferListeners.get(this.listenerOwner) === this.transferListener) {
      transferListeners.delete(this.listenerOwner)
    }
  }

  private userChanged(): void {
    this.userPhotoId = this.user.photoId || ''
    this.accountUser = {
      id: this.user.id,
      name: this.user.name,
      email: this.user.email,
      photoId: this.user.photoId ?? null
    }
  }

  private applyPhoto(photoId: string): void {
    this.userPhotoId = photoId
    this.accountUser = {
      id: this.user.id,
      name: this.user.name,
      email: this.user.email,
      photoId: photoId || null
    }
  }

  private applyConfig(config: SettingsData): void {
    const providers: ProviderInfo[] = config.providers.map((p: Provider): ProviderInfo => ({
      id: p.id,
      label: p.label,
      baseUrl: p.baseUrl
    }))
    this.cfg = {
      version: config.version,
      speechConfigured: config.speechConfigured,
      providers,
      route: config.route ? { providerId: config.route.providerId, model: config.route.model } : null
    }
  }

  private layoutChanged(): void {
    this.layout = new Columns(this.available, this.fold, this.tall)
  }

  private registerTransferListener(): void {
    const owner = this.user.id
    this.listenerOwner = owner
    const listener: TransferListener = (id: string, progress: string, percent: number, issue: string) => {
      if (this.alive) this.updateJob(id, progress, percent, issue)
    }
    this.transferListener = listener
    transferListeners.set(owner, listener)
  }

  private hydrateActiveJobs(): void {
    const prefix = this.user.id + ':'
    const activeEntries: ActiveTransfer[] = []
    transfers.forEach((entry: ActiveTransfer, key: string) => {
      if (key.startsWith(prefix)) activeEntries.push(entry)
    })
    if (!activeEntries.length) return
    const next: TransferJob[] = []
    for (const entry of activeEntries) {
      next.push({ id: entry.id, progress: entry.label, percent: entry.percent, issue: '' })
      entry.promise.finally(() => {
        if (this.alive) {
          this.reloadLocal()
          if (this.active) this.loadCloud(this.generation)
        }
      })
    }
    this.jobs = next
  }

  private membersFingerprint(rows: Member[]): string {
    return rows.map((m: Member) =>
      m.id + '\x1f' + m.name + '\x1f' + m.color + '\x1f' + m.avatar + '\x1f' + (m.photoId || '')
    ).join('\x1e')
  }

  private spacesFingerprint(rows: Space[]): string {
    return rows.map((s: Space) =>
      s.id + '\x1f' + s.name + '\x1f' + (s.photoId || '') + '\x1f' + (s.owner ? '1' : '0') +
      '\x1f' + (s.partnerName || '') + '\x1f' + (s.inviteExpiresAt || '')
    ).join('\x1e')
  }

  private spacesCloudFingerprint(rows: Space[]): string {
    return rows.map((s: Space) => s.id + '\x1f' + s.name + '\x1f' + (s.partnerName || '')).join('\x1e')
  }

  private setMembersIfChanged(rows: Member[]): boolean {
    const fp = this.membersFingerprint(rows)
    if (fp === this.membersFp) return false
    this.membersFp = fp
    this.members = rows
    return true
  }

  private setSpacesIfChanged(rows: Space[]): boolean {
    const fp = this.spacesFingerprint(rows)
    if (fp === this.spacesFp) return false
    this.spacesFp = fp
    this.spaces = rows
    return true
  }

  private needsAttention(r: RecordItem): boolean {
    return r.state === 'recovered' || r.phase === 'held' || r.gap || r.state === 'deleting'
  }

  private rebuildDerived(): void {
    const history = this.activeTab === 'history'
    const showAll = history && this.all
    const list = timeline(this.local, this.remote, this.spaceId, showAll)
    let nextRecords: Conversation[]
    if (!history) {
      nextRecords = list.slice(0, 2)
    } else {
      const q = this.search.trim().toLowerCase()
      nextRecords = q
        ? list.filter((r: Conversation) => ((r.title || '围炉时光') + when(r.startedAt)).toLowerCase().includes(q))
        : list
    }
    const visibleIds = new Set<string>()
    for (const row of nextRecords) visibleIds.add(row.id)
    const map = new Map<string, RecordItem>()
    let deleting = false
    for (const item of this.local) {
      map.set(item.id, item)
      if (item.state === 'deleting') deleting = true
    }
    this.localById = map
    this.hasDeleting = deleting
    this.cachedRecords = nextRecords
    this.cachedBackups = this.local.filter((r: RecordItem) => this.needsAttention(r) && !visibleIds.has(r.id))
  }

  private focusChanged(): void {
    this.generation++
    this.syncing = false
    this.pulling = false
    if (this.active) {
      if (this.screen !== 'ritual') this.refresh()
    } else {
      this.automatic = false
      this.remote = this.remote.filter((row: Conversation) => !row.readOnly)
    }
  }

  private checkExpiry(): void {
    if (!this.privacyBusy && this.expired && this.screen !== 'ritual') this.onExit(true)
  }

  private back(): boolean {
    if (this.dialogs.isOpen()) {
      this.dialogs.dismiss()
      return true
    }
    if (this.preparing || this.childBack()) return true
    if (this.screen === 'ritual') return true
    if (this.screen) {
      this.childBack = () => false
      this.setupScopeOpen = false
      this.screen = this.stack.pop() || ''
      if (this.screen !== 'review') this.localNotice = ''
      this.refresh()
      return true
    }
    if (this.scopeOpen) { this.scopeOpen = false; return true }
    if (this.activeTab !== 'home') { this.activeTab = 'home'; return true }
    return false
  }

  private navigate(proceed: () => void): void {
    if (this.screen === 'settings') this.settingsGuard(proceed)
    else proceed()
  }

  private tabTo(target: string): void {
    if (this.preparing || this.screen === 'ritual') return
    this.navigate(() => {
      this.scopeOpen = false
      this.activeTab = target
      this.show('')
      this.refresh()
    })
  }

  private openSettings(section: string, nested: boolean = false, member?: Member): void {
    if (this.preparing || this.screen === 'ritual') return
    this.navigate(() => {
      this.section = section
      this.editPerson = member ?? null
      this.sectionSeq++
      this.show('settings', nested)
    })
  }

  private show(page: string, nested: boolean = false): void {
    if (this.preparing || this.screen === 'ritual') return
    if (nested && this.screen) this.stack.push(this.screen)
    else this.stack = []
    this.childBack = () => false
    this.scopeOpen = false
    this.setupScopeOpen = false
    this.screen = page
    if (page !== 'review' && !nested) {
      this.detail = ''
      this.localNotice = ''
    }
    if (page === 'setup') {
      this.automatic = false
      this.micDenied = false
    }
    if (page === 'settings') {
      this.settingsTitle = this.section === 'family' ? '家庭成员' : '我的'
    }
  }

  private review(id: string, preserveNotice: boolean = false): void {
    if (this.screen === 'ritual' || this.preparing) return
    this.navigate(() => {
      if (!preserveNotice) this.localNotice = ''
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
    const seq = ++this.prefSeq
    savePreference(this.context(), 'space/' + this.user.id, id).catch(() => {
      if (this.alive && seq === this.prefSeq) {
        this.spaceIssue = '选择未保存，下次开始前请核对空间。'
      }
    })
  }

  private async handleSpaceRemoved(removedId: string): Promise<void> {
    this.setSpacesIfChanged(this.spaces.filter((s: Space) => s.id !== removedId))
    this.remote = this.remote.filter((r: Conversation) => !(r.readOnly && (r.spaceId || '') === removedId))
    let clearPref = this.spaceId === removedId
    if (!clearPref) {
      try { clearPref = preference(this.context(), 'space/' + this.user.id) === removedId } catch {}
    }
    if (this.spaceId === removedId) {
      this.spaceId = ''
      this.all = false
      this.automatic = false
      this.spaceIssue = ''
    }
    if (clearPref) {
      const seq = ++this.prefSeq
      try {
        await savePreference(this.context(), 'space/' + this.user.id, '')
      } catch {
        if (this.alive && seq === this.prefSeq) {
          this.spaceIssue = '选择未保存，下次开始前请核对空间。'
        }
      }
    }
    if (this.alive) this.refresh()
  }

  private async loadCloud(seq: number): Promise<void> {
    const query = ++this.cloudSeq
    try {
      const rows = await api<Conversation[]>('/api/conversations?shared=1')
      if (!this.alive || seq !== this.generation || query !== this.cloudSeq) return
      this.remote = rows
      this.fallback = this.fallback.filter((id: string) => rows.some((row: Conversation) => row.id === id && !row.spaceId))
      this.offline = false
    } catch {
      if (!this.alive || seq !== this.generation || query !== this.cloudSeq) return
      this.offline = true
      this.remote = this.remote.filter((r: Conversation) => !r.readOnly)
    }
  }

  private async loadSpaces(seq: number): Promise<void> {
    try {
      const spaces = await api<Space[]>('/api/spaces')
      if (!this.alive || seq !== this.generation) return
      const id = preference(this.context(), 'space/' + this.user.id)
      this.setSpacesIfChanged(spaces)
      this.spaceIssue = ''
      if (id && !spaces.some((s: Space) => s.id === id)) {
        this.choose('')
        this.spaceIssue = '原空间已失效，已返回个人空间。'
      } else {
        this.spaceId = id
      }
    } catch {
      if (!this.alive || seq !== this.generation) return
      this.setSpacesIfChanged([])
      this.spaceId = ''
      this.spaceIssue = '无法核对空间，新录音仅自己可见。'
    }
  }

  private async pollSpacesOnly(): Promise<void> {
    if (this.privacyBusy || this.screen === 'ritual' || !this.alive || !this.active) return
    const seq = this.generation
    const prevCloudFp = this.spacesCloudFingerprint(this.spaces)
    const wasOffline = this.offline
    try {
      const spaces = await api<Space[]>('/api/spaces')
      if (!this.alive || seq !== this.generation) return
      const nextCloudFp = this.spacesCloudFingerprint(spaces)
      this.setSpacesIfChanged(spaces)
      const id = preference(this.context(), 'space/' + this.user.id)
      this.spaceIssue = ''
      if (id && !spaces.some((s: Space) => s.id === id)) {
        this.choose('')
        this.spaceIssue = '原空间已失效，已返回个人空间。'
      } else if (this.spaceId !== id) {
        this.spaceId = id
      }
      if (prevCloudFp !== nextCloudFp || wasOffline) this.loadCloud(seq)
    } catch {
      if (!this.alive || seq !== this.generation) return
      if (this.spaceId) {
        this.setSpacesIfChanged([])
        this.spaceId = ''
        this.spaceIssue = '无法核对空间，新录音仅自己可见。'
      }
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
    } catch {
      if (this.alive) this.issue = '暂时无法核对本机录音，请检查存储并刷新。'
    }
  }

  private async refresh(manual: boolean = false): Promise<void> {
    if (this.privacyBusy || this.screen === 'ritual' || !this.alive || !this.active) {
      if (manual || this.pulling) this.pulling = false
      return
    }
    const seq = ++this.generation
    this.syncing = true
    if (manual) {
      this.pulling = true
      this.held.clear()
      this.info = ''
    }
    this.automatic = false
    await this.reloadLocal()
    if (!this.alive || seq !== this.generation) {
      if (manual) this.pulling = false
      return
    }
    const network = Promise.all([
      this.loadCloud(seq),
      this.loadSpaces(seq),
      api<Member[]>('/api/members').then((rows: Member[]) => {
        if (this.alive && seq === this.generation) this.setMembersIfChanged(rows)
      }).catch(() => {}),
      api<Services>('/api/settings').then((settings: Services) => {
        if (this.alive && seq === this.generation) this.cfg = settings
      }).catch(() => { if (this.alive && seq === this.generation) this.cfg = null })
    ])
    const pending = this.resumeTransfers(seq)
    await network
    if (!this.alive || seq !== this.generation) {
      if (manual) this.pulling = false
      return
    }
    this.syncing = false
    if (manual) this.pulling = false
    const summary = await pending
    if (summary.changed && this.alive && seq === this.generation && this.active) {
      this.loadCloud(seq)
    }
    if (manual && summary.failures.length > 0 && this.alive) {
      const first = summary.failures[0]
      this.info = summary.failures.length === 1
        ? '同步未完成：' + first
        : '有 ' + summary.failures.length + ' 条录音未能同步：' + first
      if (this.active && this.screen === '') {
        const preview = summary.failures.slice(0, 3).join('\n') +
          (summary.failures.length > 3 ? '\n…共 ' + summary.failures.length + ' 条未完成' : '')
        this.dialogs.show(this.getUIContext(), {
          title: '部分录音未能同步',
          message: preview,
          confirmLabel: '知道了'
        })
      }
    }
  }

  // Automatic retries stay sequential to avoid exhausting storage. Manual
  // actions on other recordings take their own lock and never wait for HTTP.
  private async resumeTransfers(seq: number): Promise<QueueSummary> {
    if (this.retrying) return { changed: false, failures: [] }
    this.retrying = true
    try { return await this.runQueue(seq) } finally { this.retrying = false }
  }

  private async runQueue(seq: number): Promise<QueueSummary> {
    let changed = false
    const failures: string[] = []
    const snapshot = this.local.slice()
    for (const item of snapshot) {
      if (!this.alive || seq !== this.generation || !this.active || !['', 'review'].includes(this.screen)) break
      if ((item.state === 'pending' && !this.held.has(item.id)) || item.state === 'deleting') {
        const err = await this.transfer(item, false, item.state === 'deleting')
        changed = true
        if (err) failures.push((item.title || '围炉时光') + '：' + err)
      }
    }
    return { changed, failures }
  }

  private jobFor(id: string): TransferJob | undefined {
    return this.jobs.find((job: TransferJob) => job.id === id)
  }

  private updateJob(id: string, progress: string, percent: number = -1, issue: string = ''): void {
    const pct = Number.isFinite(percent) && percent >= 0 ? Math.min(100, Math.floor(percent)) : -1
    const prev = this.jobFor(id)
    if (!progress && !issue) {
      if (!prev) return
      this.jobs = this.jobs.filter((job: TransferJob) => job.id !== id)
      return
    }
    if (prev && prev.progress === progress && prev.percent === pct && prev.issue === issue) return
    const next = this.jobs.filter((job: TransferJob) => job.id !== id)
    next.push({ id, progress, percent: pct, issue })
    this.jobs = next
  }

  private notifyTransfer(owner: string, id: string, progress: string, percent: number, issue: string): void {
    const listener = transferListeners.get(owner)
    if (listener) listener(id, progress, percent, issue)
  }

  private async transfer(item: RecordItem, confirm: boolean, remove: boolean): Promise<string> {
    if (!this.journal || !this.alive || this.screen === 'ritual') return ''
    const owner = this.user.id
    const key = owner + ':' + item.id
    const existing = transfers.get(key)
    if (existing) {
      if (remove && !existing.remove) {
        existing.token.cancel()
        try { this.journal.cancelSend(item.id) } catch {}
        this.notifyTransfer(owner, item.id, '正在取消上传并删除', -1, '')
        await existing.promise
        if (!this.alive || !this.journal) return ''
        if (!this.item(item.id)) {
          if (this.remote.some((r: Conversation) => r.id === item.id)) {
            try {
              await api<Object>('/api/conversations/' + item.id, 'DELETE')
              this.cloudSeq++
              this.remote = this.remote.filter((r: Conversation) => r.id !== item.id)
              this.notifyTransfer(owner, item.id, '', -1, '')
              if (this.screen === 'review' && this.detail === item.id) this.back()
            } catch (e) {
              const problem = e instanceof RequestError ? e.message : '删除失败，请检查网络后重试。'
              this.notifyTransfer(owner, item.id, '', -1, problem)
              return problem
            }
          }
          return ''
        }
      } else {
        this.notifyTransfer(owner, item.id, existing.label, existing.percent, '')
        await existing.promise
        return ''
      }
    }

    const latest = this.item(item.id)
    if (!this.journal || !this.alive || !latest || this.screen === 'ritual') return ''
    if (!remove && (latest.state !== item.state || latest.durationMs !== item.durationMs || latest.phase !== item.phase)) {
      return ''
    }
    if (transfers.has(key)) {
      const concurrent = transfers.get(key)!
      this.notifyTransfer(owner, item.id, concurrent.label, concurrent.percent, '')
      await concurrent.promise
      return ''
    }

    const token = new CancelToken()
    let resolveDone: () => void = () => {}
    const done = new Promise<void>((resolve: () => void) => { resolveDone = resolve })
    const initialLabel = remove ? '正在删除' : '检查本机原声'
    const entry: ActiveTransfer = {
      id: item.id,
      owner,
      remove,
      token,
      promise: done,
      label: initialLabel,
      percent: -1
    }
    transfers.set(key, entry)
    this.notifyTransfer(owner, item.id, initialLabel, -1, '')
    let problem = ''
    this.held.delete(item.id)
    try {
      if (remove) {
        await this.journal.remove(item.id)
        this.cloudSeq++
        if (this.alive) this.remote = this.remote.filter((r: Conversation) => r.id !== item.id)
      } else {
        const result = await this.journal.send(
          item.id,
          confirm && latest.state === 'recovered',
          (state: string, percent?: number) => {
            const pct = percent !== undefined && Number.isFinite(percent)
              ? Math.min(100, Math.max(0, Math.floor(percent)))
              : -1
            if (entry.label === state && entry.percent === pct) return
            entry.label = state
            entry.percent = pct
            this.notifyTransfer(owner, item.id, state, pct, '')
          },
          latest.durationMs,
          new TransferCancel(token)
        )
        this.cloudSeq++
        if (this.alive) {
          if (latest.spaceId && !result.spaceId) {
            this.info = '共同空间已失效，本次录音已存入个人空间。'
            if (!this.fallback.includes(item.id)) this.fallback = [...this.fallback, item.id]
          }
          this.remote = [result, ...this.remote.filter((r: Conversation) => r.id !== result.id)]
        }
      }
    } catch (e) {
      if (token.aborted || (e instanceof RequestError && e.canceled)) {
        problem = ''
      } else {
        if (e instanceof RequestError && e.status === 422) this.held.add(item.id)
        problem = e instanceof RequestError ? e.message : '本机原声已保留，请检查存储和网络后重试。'
      }
    } finally {
      await this.reloadLocal()
      transfers.delete(key)
      this.notifyTransfer(owner, item.id, '', -1, problem)
      resolveDone()
      if (this.alive && remove && !problem && this.screen === 'review' && this.detail === item.id) this.back()
    }
    return problem
  }

  private exportLabel(): string {
    return this.jobs.find((job: TransferJob) => job.progress.startsWith('正在导出原声') ||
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
      this.micDenied = false
      let allow = false
      if (this.automatic) {
        allow = await permission(this.context())
        if (!allow) this.micDenied = true
      }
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
      this.pulling = false
      this.scopeOpen = false
      this.setupScopeOpen = false
      this.screen = 'ritual'
    } finally { this.preparing = false }
  }

  private finished(item?: RecordItem, notice?: string): void {
    this.childBack = () => false
    this.stack = []
    this.screen = ''
    this.automatic = false
    this.micDenied = false
    if (this.expired) { this.checkExpiry(); return }
    if (item) {
      this.localNotice = notice || ''
      this.local = [item, ...this.local.filter((r: RecordItem) => r.id !== item.id)]
      this.review(item.id, true)
      if (item.state === 'pending' && this.active) this.transfer(item, false, false)
      else this.refresh()
    } else {
      this.localNotice = ''
      if (notice && this.alive) {
        this.info = notice
        if (this.active) {
          this.dialogs.show(this.getUIContext(), {
            title: '围炉提示',
            message: notice,
            confirmLabel: '知道了'
          })
        }
      }
      this.refresh()
    }
  }

  private setup(): void {
    if (this.screen === 'setup') return
    this.navigate(() => {
      this.topic = ''
      this.selected = []
      this.micDenied = false
      this.show('setup')
    })
  }

  private item(id: string): RecordItem | undefined {
    return this.localById.get(id)
  }

  private label(row: Conversation): string {
    const job = this.jobFor(row.id)
    if (job?.progress) return job.percent >= 0 ? job.progress + ' ' + job.percent + '%' : job.progress
    if (job?.issue) return '同步遇到问题 · 点此处理'
    if (!row.spaceId && this.fallback.includes(row.id)) return '原空间失效，已转为个人 · ' + statusLabel(row.status)
    const local = this.item(row.id)
    if (local) {
      if (local.state === 'deleting') return '待清理'
      if (local.phase === 'held') return '云端已删除 · 等待确认'
      if (local.gap) return '本机分段回听'
      return local.state === 'recovered' ? '本机找回' : '等待同步'
    }
    if (row.readOnly && ['needs_model', 'needs_speech', 'failed'].includes(row.status)) return '等待发起人处理'
    return statusLabel(row.status)
  }

  private backupReason(r: RecordItem): string {
    const job = this.jobFor(r.id)
    if (job?.progress) return job.percent >= 0 ? job.progress + ' ' + job.percent + '%' : job.progress
    if (job?.issue) return '同步遇到问题'
    if (r.state === 'deleting') return '待清理'
    if (r.phase === 'held') return '云端会话已不存在'
    if (r.gap) return '原声有缺口'
    if (r.state === 'recovered') return '本机找回'
    return '等待同步'
  }

  private yearText(iso: string): string {
    const y = new Date(iso).getFullYear()
    if (!Number.isFinite(y) || y === new Date().getFullYear()) return ''
    return y + '年'
  }

  private rowMeta(row: Conversation): string {
    const scopeText = row.readOnly
      ? ((this.activeTab === 'history' && this.all && row.spaceName ? row.spaceName + ' · ' : '') +
        (row.ownerName || '对方') + '发起 · 只读')
      : (row.spaceName || '个人空间')
    return clock(row.durationMs / 1000) + ' · ' + scopeText + ' · ' + this.label(row)
  }

  private recordKey(row: Conversation): string {
    const local = this.item(row.id)
    return row.id + '|' + row.updatedAt + '|' + row.status + '|' + (row.title || '') + '|' +
      (row.spaceId || '') + '|' + (row.spaceName || '') + '|' + (row.readOnly ? '1' : '0') + '|' +
      (row.ownerName || '') + '|' + row.durationMs + '|' + (this.activeTab === 'history' && this.all ? '1' : '0') + '|' +
      (local ? local.state + '|' + local.phase + '|' + (local.gap ? '1' : '0') : '')
  }

  private backupKey(r: RecordItem): string {
    return r.id + '|' + r.state + '|' + r.title + '|' + r.phase + '|' + (r.gap ? '1' : '0') + '|' + r.durationMs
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
        if (this.yearText(row.startedAt)) {
          Text(this.yearText(row.startedAt)).fontSize(10).fontColor(soft)
        }
      }.width(44).alignItems(HorizontalAlign.Center)
      Column({ space: 6 }) {
        Text(row.title || '围炉时光').fontSize(16).fontColor(ink).fontWeight(FontWeight.Medium)
          .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.rowMeta(row)).fontColor(this.item(row.id) ? warm : soft)
          .fontSize(12).lineHeight(19)
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      Text('›').fontSize(22).fontColor(soft)
    }.width('100%').padding({ top: 13, bottom: 13, left: 6, right: 8 }).borderRadius(14)
      .backgroundColor(this.detail === row.id && this.screen === 'review' ? mint : this.item(row.id) ? cream : Color.Transparent)
      .onClick(() => this.review(row.id))
  }

  @Builder scopeOption(name: string, sub: string, id: string, photoId: string | null, selected: boolean, nested: boolean) {
    Row({ space: 10 }) {
      Avatar({ name: name || '私', diameter: 30, spaceId: id, photoId })
      Column({ space: 2 }) {
        Text(name).fontSize(14).fontColor(selected ? green : ink)
          .fontWeight(selected ? FontWeight.Medium : FontWeight.Normal)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(sub).fontSize(12).fontColor(selected ? green : soft)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
      if (selected) {
        Text('✓').fontSize(16).fontColor(green).fontWeight(FontWeight.Bold)
      }
    }
    .width('100%').padding({ left: 8, right: 10, top: 8, bottom: 8 }).borderRadius(12)
    .backgroundColor(selected ? mint : Color.Transparent)
    .onClick(() => {
      if (nested) this.setupScopeOpen = false
      else this.scopeOpen = false
      this.choose(id)
    })
  }

  @Builder scope(nested: boolean) {
    Column({ space: 0 }) {
      Row({ space: 10 }) {
        Avatar({ name: this.current()?.name || '私', diameter: 36, spaceId: this.spaceId, photoId: this.current()?.photoId })
        Column({ space: 3 }) {
          Text(this.current()?.name || '个人空间').fontSize(15).fontColor(ink).maxLines(1).fontWeight(FontWeight.Medium)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(!this.spaceId ? '仅自己可见' : this.current()?.partnerName ? '与' + this.current()?.partnerName + '共享' :
            '日后加入的人可见').fontSize(12).fontColor(soft).maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.alignItems(HorizontalAlign.Start).layoutWeight(1)
        Text((nested ? this.setupScopeOpen : this.scopeOpen) ? '收起 ▴' : '切换 ▾')
          .fontSize(14).fontColor(green).padding({ left: 8, right: 8 })
      }
      .padding({ left: 12, right: 10, top: 8, bottom: 8 }).width('100%')
      .onClick(() => {
        if (nested) this.setupScopeOpen = !this.setupScopeOpen
        else this.scopeOpen = !this.scopeOpen
      })

      if (nested ? this.setupScopeOpen : this.scopeOpen) {
        Divider().color(rule)
        Column({ space: 4 }) {
          this.scopeOption('个人空间', '仅自己可见', '', null, !this.spaceId, nested)
          ForEach(this.spaces, (s: Space) => {
            this.scopeOption(
              s.name,
              s.partnerName ? '与' + s.partnerName + '共享' : '等待对方加入',
              s.id,
              s.photoId,
              this.spaceId === s.id,
              nested
            )
          }, (s: Space) => s.id + '|' + s.name + '|' + (s.photoId || '') + '|' + (s.partnerName || '') + '|' + (this.spaceId === s.id ? '1' : '0'))
          Divider().color(rule).margin({ top: 4, bottom: 2 })
          Row() {
            Blank()
            link('管理空间 ›', () => {
              if (nested) this.setupScopeOpen = false
              else this.scopeOpen = false
              this.navigate(() => this.show('spaces', nested))
            })
          }.width('100%')
        }.width('100%').padding({ left: 8, right: 8, top: 6, bottom: 6 })
      }
    }
    .width('100%').borderRadius(16)
    .backgroundColor(Color.White).border({ width: 1, color: rule })
    if (this.spaceIssue) { note(this.spaceIssue, warm) }
  }

  @Builder intro() {
    if (!this.layout.stacked) {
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
    ForEach(this.cachedBackups, (r: RecordItem) => {
      Row({ space: 10 }) {
        Column({ space: 4 }) {
          Text(this.backupReason(r) + ' · ' + (r.title || '围炉时光'))
            .fontSize(15).fontColor(warm).fontWeight(FontWeight.Medium)
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(clock(r.durationMs / 1000) + ' · ' + when(r.startedAt) + (r.spaceName ? ' · ' + r.spaceName : ''))
            .fontSize(12).fontColor(soft)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Text('›').fontSize(20).fontColor(warm)
      }
      .width('100%').padding(14).backgroundColor(cream).borderRadius(14)
      .onClick(() => this.review(r.id))
    }, (r: RecordItem) => this.backupKey(r))
    if (this.hasDeleting) {
      note('部分对话等待删除，联网后会自动继续。也可以下拉刷新。', warm)
    }
  }

  @Builder list() {
    Column() {
      if (this.activeTab === 'mine') {
        Scroll() {
          MineTab({
            user: this.accountUser,
            members: this.members,
            spaceName: this.current()?.name || '个人空间',
            cfg: this.cfg,
            accountPhoto: this.userPhotoId || null,
            syncing: this.syncing,
            activeSection: this.screen === 'spaces' ? 'spaces' : this.screen === 'settings' ? this.section : '',
            showActive: this.layout.list > 0,
            onPhotoChange: (photoId: string) => { this.applyPhoto(photoId) },
            onRefresh: () => this.refresh(true),
            onOpenSection: (section: string, member?: Member) => this.openSettings(section, false, member),
            onSpaces: () => this.navigate(() => this.show('spaces')),
            onLogout: () => this.onExit(false)
          })
        }.width('100%').layoutWeight(1).scrollBar(BarState.Off).align(Alignment.Top)
      } else {
        Refresh({ refreshing: $$this.pulling }) {
          Scroll() {
            Column({ space: 12 }) {
              Row({ space: 8 }) {
                Image($r('app.media.mark')).width(31).height(31)
                heading(this.activeTab === 'history' ? '对话回顾' : '围炉')
                Blank()
                if (this.activeTab !== 'history') { Text(this.dateLabel()).fontColor(soft).fontSize(13) }
                else { link(this.all ? '全部空间 ▾' : '当前空间 ▾', () => { this.all = !this.all }) }
              }.width('100%').height(40)
              if (this.activeTab !== 'history') {
                this.intro()
              } else {
                Search({ value: this.search, placeholder: '搜索话题、日期' }).height(44).backgroundColor(Color.White)
                  .onChange((v: string) => { this.search = v })
                if (!this.all) { this.scope(false) }
              }
              if (this.offline) { note('暂时离线，仍可录音。联网后下拉刷新。', warm) }
              if (this.issue) { note(this.issue, warm) }
              if (this.info) { note(this.info, warm) }
              if (this.activeTab !== 'history') {
                Row() {
                  Text('最近的对话').fontFamily('HearthSerif').fontSize(20).fontWeight(FontWeight.Bold).fontColor(ink)
                  Blank()
                  link('查看全部 ›', () => this.tabTo('history'))
                }.width('100%')
              }
              Column({ space: 3 }) {
                ForEach(this.cachedRecords, (row: Conversation) => { this.row(row) },
                  (row: Conversation) => this.recordKey(row))
                if (!this.cachedRecords.length) {
                  note(this.syncing ? '正在查找对话…' : this.search && this.activeTab === 'history' ? '没有匹配的对话' : '第一次围炉后，可以在这里回听。')
                }
              }.width('100%')
            }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 19, right: 19, top: 14, bottom: 24 })
          }.width('100%').height('100%').scrollBar(BarState.Off).align(Alignment.Top)
        }.layoutWeight(1).onRefreshing(() => this.refresh(true))
      }
      Divider().color(rule)
      Row() {
        this.tab('围炉', $r('sys.symbol.flame'), this.activeTab === 'home', () => this.tabTo('home'))
        this.tab('回顾', $r('sys.symbol.clock'), this.activeTab === 'history', () => this.tabTo('history'))
        this.tab('我的', $r('sys.symbol.person'), this.activeTab === 'mine', () => this.tabTo('mine'))
      }.height(62).width('100%').backgroundColor(paper)
    }.height('100%').width('100%').backgroundColor(paper)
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
          .height(52).backgroundColor(Color.White).onChange((v: string) => { this.topic = v })
        Row() {
          Text('在场的家人').fontSize(18).fontColor(ink).fontWeight(FontWeight.Bold)
          Blank()
          link('管理成员 ›', () => this.openSettings('family', true))
        }.width('100%')
        if (!this.members.length) {
          Row({ space: 8 }) {
            note('还没有添加家庭成员。')
            Blank()
            link('+ 添加家人', () => this.openSettings('family', true))
          }.width('100%').padding({ left: 12, right: 6, top: 6, bottom: 6 })
            .backgroundColor(Color.White).borderRadius(14).border({ width: 1, color: rule })
        } else {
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
            }, (m: Member) => m.id + '|' + m.name + '|' + (m.photoId || '') + '|' + (this.selected.includes(m.id) ? '1' : '0'))
          }
        }
        note('也可以稍后回听，再标记是谁说的。')
        this.scope(true)
        Column({ space: 10 }) {
          Text('录音前，先征得每个人同意').fontWeight(FontWeight.Bold).fontColor(ink).fontSize(17)
          note(audience(this.current()) + ' ' + destinations(this.cfg))
          note('每 10 分钟提示音可在录音中关闭。外放时提示音可能被录入。')
          Row({ space: 8 }) {
            Checkbox()
              .enabled(!this.syncing)
              .select(this.automatic)
              .selectedColor(green)
              .hitTestBehavior(HitTestMode.None)
            Text('大家已同意上述处理方式，静心提醒音结束后自动开始录音。')
              .fontSize(14).fontColor(ink).lineHeight(22).layoutWeight(1)
          }
          .width('100%')
          .padding({ top: 4, bottom: 4 })
          .enabled(!this.syncing)
          .onClick(() => {
            if (!this.syncing) this.automatic = !this.automatic
          })
        }.alignItems(HorizontalAlign.Start).backgroundColor(Color.White).borderRadius(18).padding(16)
        action('开始 10 分钟思考', () => this.begin(), this.ready && !this.preparing && !this.exportLabel())
        note(this.automatic ? '思考期间不录音。请保持应用在前台。' : '未勾选时只提醒，等大家同意后再录音。')
      }.padding(21).width('100%').alignItems(HorizontalAlign.Start).enabled(!this.preparing)
    }.align(Alignment.Top).width('100%').height('100%')
  }

  private titleBar(): string {
    if (this.screen === 'review') return '对话回顾'
    if (this.screen === 'settings') return this.settingsTitle || '我的'
    if (this.screen === 'spaces') return '空间'
    if (this.screen === 'ritual') return '围炉时光'
    return '准备围炉'
  }

  @Builder content() {
    if (this.screen === 'setup') {
      this.setupPage()
    } else if (this.screen === 'settings') {
      Settings({
        user: this.accountUser,
        members: this.members,
        initialSection: this.section,
        initialMember: this.editPerson,
        sectionSeq: this.sectionSeq,
        spaceName: this.current()?.name || '个人空间',
        onTitle: (title: string) => { this.settingsTitle = title },
        onMembersChange: (members: Member[]) => { this.setMembersIfChanged(members) },
        onConfigChange: (config: SettingsData) => { this.applyConfig(config) },
        onPhotoChange: (photoId: string) => { this.applyPhoto(photoId) },
        onClose: () => { this.childBack = () => false; this.back() },
        setGuard: (handler: (proceed: () => void) => void) => { this.settingsGuard = handler },
        onPrivacyExit: this.onPrivacyExit,
        setPrivacyBusy: (busy: boolean) => {
          this.privacyBusy = busy
          if (busy) { this.generation++; this.syncing = false; this.pulling = false }
          else this.checkExpiry()
        },
        transferring: () => Array.from(transfers.keys()).some((k: string) => k.startsWith(this.user.id + ':')),
        onRefresh: () => this.refresh(),
        onLogout: () => this.onExit(false),
        onSpaces: () => this.show('spaces', true),
        setBack: (handler: () => boolean) => { this.childBack = handler }
      })
    } else if (this.screen === 'spaces') {
      Spaces({
        spaces: this.spaces,
        syncing: this.syncing,
        spaceIssue: this.spaceIssue,
        onPoll: () => { if (!this.syncing) this.refresh() },
        onSpacesPoll: () => { this.pollSpacesOnly() },
        onSpaceRemoved: (removedId: string) => { this.handleSpaceRemoved(removedId) },
        currentId: this.spaceId,
        records: this.remote,
        onSelect: (id: string) => { this.choose(id); this.childBack = () => false; this.back() },
        onRefresh: () => { this.refresh() },
        setBack: (handler: () => boolean) => { this.childBack = handler }
      })
    } else if (this.screen === 'ritual') {
      Ritual({
        journal: this.journal!,
        draft: this.draft,
        notice: this.notice,
        automatic: this.automatic,
        initialDenied: this.micDenied,
        onDone: (row?: RecordItem, notice?: string) => this.finished(row, notice),
        setBack: (handler: () => boolean) => { this.childBack = handler }
      })
    } else if (this.screen === 'review') {
      if (this.item(this.detail)) {
        LocalReview({
          row: this.item(this.detail)!,
          dir: this.journal!.dir(this.detail),
          progress: this.jobFor(this.detail)?.progress || '',
          percent: this.jobFor(this.detail)?.percent ?? -1,
          busy: !!this.jobFor(this.detail)?.progress,
          issue: this.jobFor(this.detail)?.issue || '',
          notice: this.localNotice,
          submit: (item: RecordItem, remove: boolean) => { this.transfer(item, true, remove) }
        })
      } else {
        Review({
          conversationId: this.detail,
          members: this.members,
          spaces: this.spaces,
          onRefresh: () => this.refresh(),
          onClose: () => { this.childBack = () => false; this.back() },
          fallbackPrivate: this.fallback.includes(this.detail),
          onTopic: (id: string, topic: string) => this.renamed(id, topic),
          onSettings: (section: string) => this.openSettings(section, true),
          onSpaces: () => this.show('spaces', true),
          setBack: (handler: () => boolean) => { this.childBack = handler }
        })
      }
    } else {
      Column({ space: 16 }) {
        Image($r('app.media.ritual')).width('100%').aspectRatio(1.8).objectFit(ImageFit.Cover).borderRadius(26)
        heading('此刻，想和谁聊一聊？')
        note(this.activeTab === 'mine' ? '从左侧选择设置项，或邀请家人坐下来聊聊。' : '从左侧选择对话回听，或邀请家人坐下来聊聊。')
        if (this.activeTab !== 'home') {
          action('开始一次围炉', () => this.setup(), this.ready && !this.exportLabel())
        } else {
          link('查看全部对话 ›', () => { this.activeTab = 'history' })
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
          }, (m: Member) => m.id + '|' + m.name + '|' + (m.photoId || ''))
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

  build() {
    Flex({ direction: this.layout.stacked ? FlexDirection.Column : FlexDirection.Row }) {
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
      }.width(this.layout.stacked ? '100%' : this.layout.list || '100%')
        .height(this.layout.stacked ? this.layout.list : '100%').flexShrink(0)
        .visibility(this.layout.list || !this.screen ? Visibility.Visible : Visibility.None)
      Column().width(this.layout.stacked ? '100%' : this.layout.gap)
        .height(this.layout.stacked ? this.layout.gap : '100%').flexShrink(0)
        .backgroundColor(rule).visibility(this.layout.gap ? Visibility.Visible : Visibility.None)
      Column() {
        if (this.screen) {
          Stack({ alignContent: Alignment.Start }) {
            Text(this.titleBar())
              .fontColor(ink).fontSize(17).fontWeight(FontWeight.Medium)
              .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
              .textAlign(TextAlign.Center).width('100%').padding({ left: 72, right: 72 })
            backButton(() => this.back())
          }.height(48).width('100%').padding({ left: 8, right: 8 }).backgroundColor(paper)
          Divider().color(rule)
        }
        Stack() { this.content() }.layoutWeight(1).width('100%').constraintSize({ maxWidth: 880 })
      }.flexGrow(1).flexBasis(0).alignSelf(ItemAlign.Stretch).backgroundColor(paper)
        .visibility(this.layout.list || this.screen ? Visibility.Visible : Visibility.None)
      if (this.layout.extra) {
        Column().width(this.layout.stacked ? '100%' : this.layout.extraGap)
          .height(this.layout.stacked ? this.layout.extraGap : '100%').flexShrink(0).backgroundColor(rule)
        Stack() {
          if (this.layout.extra >= 240) { this.companion() }
        }.width(this.layout.stacked ? '100%' : this.layout.extra)
          .height(this.layout.stacked ? this.layout.extra : '100%').flexShrink(0)
      }
    }.height('100%').width('100%').backgroundColor(paper)
  }
}
