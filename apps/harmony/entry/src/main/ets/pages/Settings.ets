import { bundleManager, common } from '@kit.AbilityKit'
import { inputMethod } from '@kit.IMEKit'
import { closeAccount, remember } from '../core/Privacy'
import { Notice, Registration } from '../components/Notice'
import { DialogScope } from '../components/Dialog'
import { ModelChoice } from '../components/ModelChoice'
import { api, CancelToken, message, RequestError } from '../core/Api'
import { User, Member, Services } from '../core/Model'
import { Avatar, AvatarEditor } from '../components/Avatar'
import {
  SettingsData, Route, Protocol, Provider, Field, Schema, SchemaRequest, Draft, Evaluation, ChoiceItem,
  draftFrom, providerInput, savedDraft, legacySchema, validSchema, optionPatch, fieldHint,
  editField, evaluate, visible, valueOf, labelOf, changed, schemaVersionOf, activeRouteOf,
  hasLegacyCapabilities, protocolLabel, filterRouteProviders
} from '../core/SettingsModel'

interface PhotoInput { photo: string | null }
interface PhotoResult { photoId: string | null }
interface MemberInput { name: string; color: string; avatar: string; photo?: string | null }
interface SpeechInput { appKey: string; accessKeyId: string; accessKeySecret: string }

const green = '#277059'
const ink = '#203C34'
const mint = '#E4F1E5'
const soft = '#5D736A'
const line = '#E3E7DC'
const danger = '#AE3E34'
const cream = '#FAEED7'
const sky = '#E2F1F6'
const paper = '#FCFAF4'
const avatars = ['', '🌲', '🐻', '🦊', '🐳', '🌙', '🍊', '🌻', '🐈', '🐼']
const avatarNames = ['使用首字头像', '松树表情', '小熊表情', '狐狸表情', '鲸鱼表情', '月亮表情', '橘子表情', '向日葵表情', '猫咪表情', '熊猫表情']
const colors = [mint, cream, sky, '#B94929', '#526C56', '#526A87', '#965777', '#876332', '#665B90']
const colorNames = ['薄荷', '浅杏', '天蓝', '炉红', '松绿', '湖蓝', '莓紫', '赭黄', '丁香']
const presets: string[][] = [
  ['阿里云百炼', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-plus-2025-12-01'],
  ['DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-flash'],
  ['火山方舟', 'https://ark.cn-beijing.volces.com/api/v3', ''],
  ['自定义', '', '']
]
const titles: Record<string, string> = {
  'safety': '隐私与账号', 'erase': '注销围炉账号', 'about': '关于围炉', 'privacy': '隐私政策',
  'terms': '用户协议', 'support': '帮助与反馈',
  'mine': '我的', 'family': '家庭成员', 'member': '成员档案', 'speech': '语音转写',
  'ai': '总结模型', 'provider': '供应商设置', 'parameters': '模型参数与协议', 'route': '选择总结模型'
}
@Component
export struct MineTab {
  @Prop user: User
  @Prop members: Member[]
  @Prop spaceName: string = '个人空间'
  @Prop cfg: Services | null = null
  @Prop accountPhoto: string | null = null
  @Prop syncing: boolean = false
  @Prop activeSection: string = ''
  @Prop showActive: boolean = false
  onPhotoChange: (photoId: string) => void = () => {}
  onRefresh: () => void = () => {}
  onOpenSection: (section: string, member?: Member) => void = () => {}
  onSpaces: () => void = () => {}
  onLogout: () => void = () => {}
  @State private busy: boolean = false
  @State private error: string = ''
  @State private panelWidth: number = 0
  private alive: boolean = true

  aboutToDisappear(): void {
    this.alive = false
  }

  private async savePhoto(photo: string | null): Promise<void> {
    if (!this.alive || this.busy) throw new RequestError(409, '请稍后重试。')
    this.busy = true
    this.error = ''
    try {
      const body: PhotoInput = { photo: photo }
      const result = await api<PhotoResult>('/api/me/photo', 'PUT', body)
      if (!this.alive) return
      this.onPhotoChange(result.photoId || '')
      this.onRefresh()
    } catch (e) {
      if (this.alive) this.error = message(e)
      throw e as Error
    } finally {
      if (this.alive) this.busy = false
    }
  }

  private confirmLogout(): void {
    if (!this.alive) return
    this.getUIContext().showAlertDialog({
      title: '退出当前账号？', message: '重新登录该账号后，才能继续上传未完成的录音。',
      primaryButton: { value: '取消', fontColor: soft, action: () => {} },
      secondaryButton: { value: '退出登录', fontColor: danger, action: () => { if (this.alive) this.onLogout() } }
    })
  }

  private highlighted(group: string[]): boolean {
    return this.showActive && group.includes(this.activeSection)
  }

  build() {
    Column({ space: 15 }) {
      if (this.error) {
        Text(this.error).width('100%').fontSize(14).fontColor(danger).padding(12).backgroundColor('#FBE7E2')
          .borderRadius(12)
      }
      Row({ space: 14 }) {
        AvatarEditor({ name: this.user.name || '我', photoId: this.accountPhoto,
          onCommit: (data: string | null) => this.savePhoto(data) })
        Column({ space: 6 }) {
          Text(this.user.name || '我的围炉').fontSize(25).fontFamily('HearthSerif').fontWeight(FontWeight.Bold)
            .fontColor(ink).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
          Text(this.user.email || '围炉账号已登录').fontSize(13).fontColor(soft)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        if (this.panelWidth >= 380) {
          Image($r('app.media.flower')).width(92).height(106).objectFit(ImageFit.Contain)
        }
      }.width('100%').constraintSize({ minHeight: 108 })
      SectionLabel('家人与空间')
      Column() {
        Row({ space: 8 }) {
          Text('家庭成员').fontSize(16).fontWeight(FontWeight.Medium)
            .fontColor(this.highlighted(['family', 'member']) ? green : ink).layoutWeight(1)
          if (this.members.length) {
            ForEach(this.members.slice(0, 3), (m: Member) => {
              Avatar({ diameter: 32, memberId: m.id, name: m.name, avatar: m.avatar, color: m.color, photoId: m.photoId })
                .onClick(() => this.onOpenSection('member', m))
            }, (m: Member) => m.id + '|' + m.name + '|' + (m.photoId || ''))
            if (this.members.length > 3) {
              Text('+' + (this.members.length - 3)).fontSize(13).fontColor(soft)
            }
          } else {
            Text('添加家人').fontSize(13).fontColor(soft)
          }
          Text('›').fontColor(soft).fontSize(21)
        }.width('100%').constraintSize({ minHeight: 60 }).onClick(() => this.onOpenSection('family'))
        Divider().color(line)
        OptionRow({ label: '共同空间', detail: this.spaceName, active: this.highlighted(['spaces']),
          tap: () => this.onSpaces() })
      }.settingsPanel()
      SectionLabel('转写与总结')
      if (this.cfg) {
        Column() {
          OptionRow({ label: '语音转写', detail: this.cfg.speechConfigured ? '通义听悟 · 已配置' : '配置个人听悟项目',
            active: this.highlighted(['speech']), tap: () => this.onOpenSection('speech') })
          Divider().color(line)
          OptionRow({ label: '总结模型', detail: this.cfg.route?.model || '选择供应商与模型',
            active: this.highlighted(['ai', 'provider', 'route', 'parameters']), tap: () => this.onOpenSection('ai') })
        }.settingsPanel()
      } else if (!this.syncing) {
        Action({ label: '重新加载设置', quiet: true, tap: () => this.onRefresh() })
      }
      Note('个人空间仅自己可见。只有选入共同空间的对话才会分享。家庭成员档案用于标注发言，围炉不注册声纹。')
      Column() {
        OptionRow({ label: '隐私与账号', detail: '政策、撤回与注销', active: this.highlighted(['safety', 'erase']),
          tap: () => this.onOpenSection('safety') })
        Divider().color(line)
        OptionRow({ label: '关于围炉', detail: '使用帮助与反馈', active: this.highlighted(['about']),
          tap: () => this.onOpenSection('about') })
      }.settingsPanel()
      Action({ label: '退出登录', remove: true, tap: () => this.confirmLogout() })
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ left: 19, right: 19, top: 14, bottom: 28 })
      .backgroundColor(paper)
      .onAreaChange((_old: Area, next: Area) => { this.panelWidth = Number(next.width) })
  }
}

const defaultTitle = (_title: string): void => {}
const defaultMembersChange = (_members: Member[]): void => {}
const defaultConfigChange = (_config: SettingsData): void => {}
const defaultPhotoChange = (_photoId: string): void => {}
const memberAvatarHitRegion: Rectangle = { x: -4, y: -6, width: 40, height: 44 }

@Component
export struct Settings {
  @Prop user: User
  @Prop members: Member[]
  @Prop initialSection: string = 'mine'
  @Prop initialMember: Member | null = null
  @Prop @Watch('sectionChanged') sectionSeq: number = 0
  @Prop spaceName: string = '个人空间'
  onTitle: (title: string) => void = defaultTitle
  onMembersChange: (members: Member[]) => void = defaultMembersChange
  onConfigChange: (config: SettingsData) => void = defaultConfigChange
  onPhotoChange: (photoId: string) => void = defaultPhotoChange
  onRefresh: () => void = () => {}
  onLogout: () => void = () => {}
  onPrivacyExit: (closed: boolean, clean: boolean) => void = () => {}
  transferring: () => boolean = () => false
  setPrivacyBusy: (busy: boolean) => void = () => {}
  @State private phrase: string = ''
  private noticeParent: string = 'safety'
  onSpaces?: () => void
  onClose: () => void = () => {}
  setGuard: (handler: (proceed: () => void) => void) => void = () => {}
  setBack: (handler: () => boolean) => void = () => {}

  @State private section: string = 'mine'
  @State private busy: boolean = false
  @State private error: string = ''
  @State private panelWidth: number = 0
  @State private config: SettingsData | undefined = undefined
  @State private accountPhoto: string | null = null
  @State private person: Member = { id: '', name: '', avatar: '', color: mint }
  @State private personPhoto: string | null | undefined = undefined
  @State private secret: string = ''
  @State private keyId: string = ''
  @State private appKey: string = ''
  @State private provider: Provider | undefined = undefined
  @State private providerLabel: string = ''
  @State private baseUrl: string = ''
  @State private modelIds: string = ''
  @State private model: string = ''
  @State private draft: Draft = draftFrom()
  @State private schema: Schema | undefined = undefined
  @State private schemaLoading: boolean = false
  @State private schemaError: string = ''
  @State private evalResult: Evaluation = { errors: new Map<string, string>() }
  @State private isDirty: boolean = false
  @State private isCustomized: boolean = false
  @State private visibleFieldList: Field[] = []
  @State private modelChoiceList: ChoiceItem[] = []
  @State private protocolChoiceList: ChoiceItem[] = []
  @State private routeSearch: string = ''
  @State private routeProviderId: string = ''
  @State private routeGroups: Provider[] = []
  @State private appVersion: string = '0.1.0'
  private scroller: Scroller = new Scroller()
  private dialogs: DialogScope = new DialogScope()
  private schemaSeq: number = 0
  private schemaCancel: CancelToken | null = null
  private enumChoiceCache: Map<string, ChoiceItem[]> = new Map<string, ChoiceItem[]>()
  private alive: boolean = true

  aboutToAppear(): void {
    this.section = this.initialSection
    this.applyInitialMember()
    this.accountPhoto = this.user.photoId || null
    try {
      const info = bundleManager.getBundleInfoForSelfSync(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT)
      if (info.versionName) this.appVersion = info.versionName
    } catch {}
    this.emitTitle(this.section)
    this.setBack(() => this.handleBack())
    this.setGuard((proceed: () => void) => {
      if (!this.alive || this.busy) return
      if (this.section === 'parameters') this.leaveDraft(proceed)
      else proceed()
    })
    this.load()
  }

  aboutToDisappear(): void {
    this.alive = false
    this.dialogs.dismiss()
    this.cancelSchema()
    this.setBack(() => false)
    this.setGuard((proceed: () => void) => proceed())
    this.onTitle(titles['mine'])
    this.clearSecrets()
  }

  private emitTitle(page: string): void {
    this.onTitle(titles[page] || titles['mine'])
  }

  private applyInitialMember(): void {
    if (this.initialSection === 'member' && this.initialMember) {
      this.person = {
        id: this.initialMember.id, color: this.initialMember.color, name: this.initialMember.name,
        avatar: this.initialMember.avatar, photoId: this.initialMember.photoId
      }
    }
  }

  private sectionChanged(): void {
    if (!this.alive) return
    this.applyInitialMember()
    this.setBack(() => this.handleBack())
    this.navigate(this.initialSection)
  }

  private dismissKeyboard(): void {
    try { this.getUIContext().getFocusController().clearFocus() } catch {}
    try { inputMethod.getController().stopInputSession().catch(() => {}) } catch {}
  }

  private clearSecrets(): void {
    this.secret = ''
    this.keyId = ''
    this.appKey = ''
  }

  private cancelSchema(): void {
    this.schemaSeq++
    if (this.schemaCancel) {
      this.schemaCancel.cancel()
      this.schemaCancel = null
    }
    if (this.alive) this.schemaLoading = false
  }

  private notifyConfig(updated: SettingsData): void {
    if (this.onConfigChange !== defaultConfigChange) this.onConfigChange(updated)
    else this.onRefresh()
  }

  private notifyMembers(updated: Member[]): void {
    if (this.onMembersChange !== defaultMembersChange) this.onMembersChange(updated)
    else this.onRefresh()
  }

  private notifyPhoto(photoId: string): void {
    if (this.onPhotoChange !== defaultPhotoChange) this.onPhotoChange(photoId)
    else this.onRefresh()
  }

  private navigate(page: string): void {
    this.dismissKeyboard()
    this.dialogs.dismiss()
    this.cancelSchema()
    this.clearSecrets()
    if (['terms', 'privacy', 'support'].includes(page)) this.noticeParent = this.section
    this.phrase = ''
    this.routeSearch = ''
    this.routeProviderId = ''
    this.section = page
    this.error = ''
    this.personPhoto = undefined
    this.schema = undefined
    this.schemaError = ''
    this.enumChoiceCache.clear()
    if (page === 'route') this.recomputeRoute()
    this.recompute()
    this.emitTitle(page)
    this.scroller.scrollTo({ xOffset: 0, yOffset: 0, animation: false })
  }

  private handleBack(): boolean {
    if (!this.alive) return false
    if (this.busy) return true
    if (this.section === 'mine' || this.section === this.initialSection) return false
    if (this.section === 'parameters') this.leaveDraft(() => this.navigate('ai'))
    else if (this.section === 'provider' || this.section === 'route') this.navigate('ai')
    else if (this.section === 'member') this.navigate('family')
    else if (this.section === 'erase') this.navigate('safety')
    else if (['terms', 'privacy', 'support'].includes(this.section)) this.navigate(this.noticeParent)
    else if (this.initialSection === 'mine') this.navigate('mine')
    else return false
    return true
  }

  private confirm(title: string, detail: string, label: string, action: () => void, destructive: boolean = false): void {
    if (!this.alive) return
    this.dismissKeyboard()
    this.dialogs.show(this.getUIContext(), {
      title: title,
      message: detail,
      cancelLabel: '取消',
      confirmLabel: label,
      destructive: destructive,
      onConfirm: () => { if (this.alive) action() }
    })
  }

  private alert(title: string, detail: string): void {
    if (!this.alive) return
    this.dismissKeyboard()
    this.dialogs.show(this.getUIContext(), {
      title: title,
      message: detail,
      confirmLabel: '知道了'
    })
  }

  private promptStale(): void {
    this.confirm('设置已更新', '当前配置已变化。重新读取会丢弃未保存的改动，请核对后再试。', '重新读取', () => {
      this.navigate('ai')
      this.load()
    }, false)
  }

  private async run(action: () => Promise<void>, dialogError: boolean = false): Promise<void> {
    if (this.busy || !this.alive) return
    this.busy = true
    this.error = ''
    try {
      await action()
    } catch (e) {
      if (!this.alive) return
      if (e instanceof RequestError && e.canceled) return
      if (e instanceof RequestError && (e.status === 409 || e.status === 404) &&
        ['ai', 'provider', 'route', 'parameters'].includes(this.section)) {
        this.promptStale()
      } else if (dialogError || this.section === 'ai' || this.section === 'parameters') {
        this.alert('未能完成操作', message(e))
      } else {
        this.error = message(e)
      }
    } finally {
      if (this.alive) this.busy = false
    }
  }

  private load(): void {
    this.run(async () => {
      const settingsTask = api<SettingsData>('/api/settings')
      const meTask = api<User>('/api/me')
      const membersTask = api<Member[]>('/api/members')
      await Promise.all([
        settingsTask.then(() => {}),
        meTask.then(() => {}),
        membersTask.then(() => {})
      ])
      const cfg = await settingsTask
      const me = await meTask
      const people = await membersTask
      if (!this.alive) return
      this.config = cfg
      this.accountPhoto = me.photoId || null
      this.members = people
      this.recomputeRoute()
      this.onConfigChange(cfg)
      this.onPhotoChange(me.photoId || '')
      this.onMembersChange(people)
    })
  }

  private async savePhoto(photo: string | null): Promise<void> {
    // Let the editor keep the crop until the server accepts it.
    if (!this.alive || this.busy) throw new RequestError(409, '请稍后重试。')
    this.busy = true
    this.error = ''
    try {
      const body: PhotoInput = { photo: photo }
      const result = await api<PhotoResult>('/api/me/photo', 'PUT', body)
      if (!this.alive) return
      this.accountPhoto = result.photoId
      this.notifyPhoto(result.photoId || '')
    } finally {
      if (this.alive) this.busy = false
    }
  }

  private editMember(member?: Member): void {
    if (member) {
      this.person = { id: member.id, color: member.color, name: member.name, avatar: member.avatar,
        photoId: member.photoId }
    } else {
      this.person = { id: '', name: '', avatar: '', color: colors[this.members.length % 3] }
    }
    this.navigate('member')
  }

  private saveMember(remove: boolean): void {
    this.dismissKeyboard()
    this.run(async () => {
      const path = '/api/members' + (this.person.id ? '/' + this.person.id : '')
      const id = this.person.id
      if (remove) {
        await api<Object>(path, 'DELETE')
        if (!this.alive) return
        this.members = this.members.filter((m: Member) => m.id !== id)
      } else {
        const body: MemberInput = { name: this.person.name.trim(), color: this.person.color,
          avatar: this.person.avatar, photo: this.personPhoto }
        const saved = await api<Member>(path, id ? 'PATCH' : 'POST', body)
        if (!this.alive) return
        this.members = id ? this.members.map((m: Member) => m.id === id ? saved : m) : this.members.concat(saved)
      }
      this.notifyMembers(this.members)
      if (this.initialSection === 'member') {
        this.onClose()
        return
      }
      this.navigate('family')
    })
  }

  private change(path: string, method: string, next: string, body?: Object): void {
    this.dismissKeyboard()
    this.run(async () => {
      const updated = await api<SettingsData>('/api/settings/' + path, method, body)
      if (!this.alive) return
      this.config = updated
      this.recomputeRoute()
      this.notifyConfig(updated)
      if (path === 'speech' && this.initialSection === 'speech') {
        this.clearSecrets()
        this.onClose()
        return
      }
      this.navigate(next)
    })
  }

  private saveSpeech(): void {
    const body: SpeechInput = {
      appKey: this.appKey.trim(), accessKeyId: this.keyId.trim(), accessKeySecret: this.secret.trim()
    }
    this.change('speech', 'PUT', 'mine', body)
  }

  private test(path: string, hint: string, body?: SchemaRequest): void {
    this.dismissKeyboard()
    this.run(async () => {
      await api<Object>('/api/settings/' + path + '/test', 'POST', body)
      if (this.alive) this.alert('连接成功', hint)
    }, true)
  }

  private testModel(id: string, model: string): void {
    this.confirm('测试模型', '向 ' + model + ' 发送一条简短测试消息，不发送家庭对话。测试可能产生少量费用。'
      + '输出上限为 20 个 Token，思考模式可能用完额度。', '测试', () => {
      const body: SchemaRequest = { model: model, version: this.version() }
      this.test('providers/' + id, '已收到模型回复。', body)
    }, false)
  }

  private version(): string | undefined {
    return schemaVersionOf(this.config)
  }

  private activeRoute(): Route | undefined {
    return activeRouteOf(this.config)
  }

  private totalRouteModels(): number {
    const list = this.config?.providers || []
    let total = 0
    for (let i = 0; i < list.length; i++) total += list[i].models.length
    return total
  }

  private recomputeRoute(): void {
    this.routeGroups = filterRouteProviders(this.config?.providers || [], this.routeProviderId, this.routeSearch)
  }

  private providerCanEditParams(p: Provider): boolean {
    if (!p.models.length) return false
    if (this.version()) return true
    return !this.config?.modelSchemaVersion && this.config?.modelParametersVersion === 1 && hasLegacyCapabilities(p)
  }

  private initialModelFor(p: Provider): string {
    const route = this.activeRoute()
    if (route?.providerId === p.id && p.models.includes(route.model)) {
      if (this.version() || (p.modelCapabilities && p.modelCapabilities[route.model] !== undefined)) {
        return route.model
      }
    }
    if (!this.version()) {
      const capModel = p.models.find((id: string) => !!p.modelCapabilities && p.modelCapabilities[id] !== undefined)
      if (capModel) return capModel
    }
    return p.models[0] || ''
  }

  private preset(item: string[]): void {
    this.providerLabel = item[1] ? item[0] : ''
    this.baseUrl = item[1]
    this.modelIds = item[2]
    this.secret = ''
  }

  private presetChosen(item: string[]): boolean {
    return item[1] ? this.baseUrl === item[1] : !presets.some((p: string[]) => !!p[1] && p[1] === this.baseUrl)
  }

  private editProvider(item?: Provider): void {
    this.provider = item
    if (item) {
      this.providerLabel = item.label
      this.baseUrl = item.baseUrl
      this.modelIds = item.models.join(', ')
    } else {
      this.preset(presets[0])
    }
    this.navigate('provider')
  }

  private saveProvider(): void {
    const p = this.provider
    const body = providerInput(p, this.providerLabel, this.baseUrl, this.modelIds, this.secret, this.version())
    if (!body) return
    const submit = (): void => this.change(p ? 'providers/' + p.id : 'providers', p ? 'PATCH' : 'POST', 'ai', body)
    if (p?.models.some((id: string) => !body.models.includes(id))) {
      this.confirm('移除部分模型？', '所移除模型的自定义参数将清空。若包含当前总结模型，需要重新选择。', '移除并保存', submit, true)
    } else submit()
  }

  private chooseRoute(id: string, model: string): void {
    const body: Route = { providerId: id, model: model }
    this.change('route', 'PUT', 'ai', body)
  }

  private selected(id: string, model: string): boolean {
    const route = this.activeRoute()
    return !!route && route.model === model && route.providerId === id
  }

  private routeLabel(): string {
    const route = this.activeRoute()
    const p = route ? this.config?.providers.find((item: Provider) => item.id === route.providerId) : undefined
    return p ? p.label + '  ·  切换模型' : '添加供应商后选择用于回顾的模型'
  }

  private async readSchema(silent: boolean = false): Promise<void> {
    this.cancelSchema()
    const p = this.provider
    const model = this.model
    const protocol = this.draft.protocol
    const version = this.version()
    if (!p) {
      if (!silent) {
        this.schema = undefined
        this.schemaError = ''
        this.enumChoiceCache.clear()
        this.recompute()
      }
      return
    }
    if (!version) {
      this.schema = legacySchema(p, model)
      this.schemaError = ''
      this.enumChoiceCache.clear()
      this.recompute()
      return
    }
    const seq = ++this.schemaSeq
    const token = new CancelToken()
    this.schemaCancel = token
    if (!silent) {
      this.schema = undefined
      this.schemaError = ''
      this.schemaLoading = true
      this.enumChoiceCache.clear()
      this.recompute()
    }
    try {
      const body: SchemaRequest = { model: model, protocol: protocol, version: version }
      const schema = await api<Schema>('/api/settings/providers/' + p.id + '/schema', 'POST', body, token)
      if (seq !== this.schemaSeq || !this.alive || this.section !== 'parameters') return
      if (!validSchema(schema)) {
        if (!silent) {
          this.schema = undefined
          this.schemaError = '无法识别模型参数格式。请检查应用是否需要更新。'
          this.enumChoiceCache.clear()
          this.recompute()
        }
        return
      }
      this.schema = schema
      this.schemaError = ''
      this.enumChoiceCache.clear()
      this.recompute()
    } catch (e) {
      if (seq !== this.schemaSeq || !this.alive || this.section !== 'parameters') return
      if (e instanceof RequestError && e.canceled) return
      if (e instanceof RequestError && (e.status === 409 || e.status === 404)) {
        if (!silent) this.schemaError = message(e)
        this.promptStale()
        return
      }
      if (!silent) {
        this.schema = undefined
        this.schemaError = message(e)
        this.enumChoiceCache.clear()
        this.recompute()
      }
    } finally {
      if (seq === this.schemaSeq) {
        this.schemaCancel = null
        if (this.alive) this.schemaLoading = false
      }
    }
  }

  private stored(): Draft {
    return this.provider ? savedDraft(this.provider, this.model, !this.version()) : draftFrom()
  }

  private focusModel(p: Provider, model: string): void {
    this.provider = p
    this.model = model
    this.draft = this.stored()
    this.navigate('parameters')
    this.readSchema(false)
  }

  private protocols(): Protocol[] {
    return (this.config?.modelProtocols || []).filter((p: Protocol) =>
      !this.schema || this.schema.allowedProtocols.includes(p.id)
    )
  }

  private resolved(): string {
    return protocolLabel(this.schema?.protocol, this.config?.modelProtocols)
  }

  private buildModelChoices(): ChoiceItem[] {
    const p = this.provider
    if (!p) return []
    const route = this.activeRoute()
    return p.models.map((id: string): ChoiceItem => ({
      value: id,
      label: id,
      detail: route?.providerId === p.id && route.model === id ? '正在使用' : undefined
    }))
  }

  private buildProtocolChoices(): ChoiceItem[] {
    const resolvedName = this.resolved()
    return this.protocols().map((p: Protocol): ChoiceItem => ({
      value: p.id,
      label: p.id === 'auto' && this.draft.protocol === 'auto' && resolvedName
        ? p.label + ' · ' + resolvedName
        : p.label
    }))
  }

  private enumChoices(field: Field): ChoiceItem[] {
    const cached = this.enumChoiceCache.get(field.key)
    if (cached) return cached
    const items: ChoiceItem[] = [{ value: '', label: labelOf(field, '') }]
    const values = field.values || []
    for (let i = 0; i < values.length; i++) {
      const id = values[i]
      const label = labelOf(field, id)
      items.push({ value: id, label: label, detail: label !== id ? id : undefined })
    }
    this.enumChoiceCache.set(field.key, items)
    return items
  }

  private recompute(): void {
    const res: Evaluation = this.schema ? evaluate(this.schema, this.draft) : { errors: new Map<string, string>() }
    this.evalResult = res
    const base = this.stored()
    this.isDirty = changed(base, res.options ? draftFrom(res.options) : this.draft)
    this.isCustomized = this.draft.protocol !== 'auto' || Object.keys(this.draft.values).length > 0
    this.visibleFieldList = (this.schema?.fields || []).filter((f: Field) => visible(f, this.draft))
    this.modelChoiceList = this.buildModelChoices()
    this.protocolChoiceList = this.buildProtocolChoices()
  }

  private leaveDraft(next: () => void): void {
    if (this.isDirty) this.confirm('放弃参数修改？', '对 ' + this.model + ' 的修改还没有保存。', '放弃修改', next, true)
    else next()
  }

  private preview(next: Draft): void {
    const needSchema = next.protocol !== this.draft.protocol || !this.schema
    this.draft = next
    this.recompute()
    if (needSchema) this.readSchema(false)
  }

  private switchProtocol(protocol: string): void {
    if (protocol === this.draft.protocol) return
    const keep = this.schema && (this.schema.protocol === protocol ||
      (protocol === 'auto' && this.schema.allowedProtocols.length === 2))
    const next: Draft = { protocol: protocol, values: keep ? this.draft.values : {} }
    if (!keep && Object.keys(this.draft.values).length) {
      this.confirm('切换协议？', '不同协议支持的参数有差异。将清空这个模型的自定义参数，保存后生效。', '切换协议', () => this.preview(next), true)
    } else this.preview(next)
  }

  private saveParameters(): void {
    this.dismissKeyboard()
    const p = this.provider
    const model = this.model
    const options = this.evalResult.options
    if (!p || !options) return
    if (!this.isDirty) {
      this.testModel(p.id, model)
      return
    }
    const enteredV1 = !!this.version()
    const prevBaseUrl = p.baseUrl
    const prevProtocol = this.draft.protocol
    this.run(async () => {
      const updated = await api<SettingsData>('/api/settings/providers/' + p.id,
        'PATCH', optionPatch(p, model, options, this.version()))
      if (!this.alive) return
      const fresh = updated.providers.find((item: Provider) => item.id === p.id)
      const stillV1 = updated.modelSchemaVersion === 1 && !!updated.modelProtocols?.length
      if (!fresh?.models.includes(model) || (enteredV1 && !stillV1)) {
        throw new RequestError(409, '配置已变化，请重新读取。')
      }
      this.config = updated
      this.provider = fresh
      this.draft = this.stored()
      this.recomputeRoute()
      this.notifyConfig(updated)
      const keepSchema = fresh.baseUrl === prevBaseUrl && this.model === model &&
        this.draft.protocol === prevProtocol && !!this.schema
      this.recompute()
      if (keepSchema) {
        this.readSchema(true)
      } else {
        this.readSchema(false)
      }
    })
  }

  private fieldInputType(field: Field): InputType {
    if (field.minimum === undefined || field.minimum < 0) return InputType.Normal
    if (field.type === 'integer') return InputType.Number
    return InputType.NUMBER_DECIMAL
  }

  @Builder
  private account() {
    Row({ space: 14 }) {
      AvatarEditor({ name: this.user.name || '我', photoId: this.accountPhoto,
        onCommit: (data: string | null) => this.savePhoto(data) })
      Column({ space: 6 }) {
        Text(this.user.name || '我的围炉').fontSize(25).fontFamily('HearthSerif').fontWeight(FontWeight.Bold)
          .fontColor(ink).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(this.user.email || '围炉账号已登录').fontSize(13).fontColor(soft)
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      if (this.panelWidth >= 380) {
        Image($r('app.media.flower')).width(92).height(106).objectFit(ImageFit.Contain)
      }
    }.width('100%').constraintSize({ minHeight: 108 })
    SectionLabel('家人与空间')
    Column() {
      Row({ space: 8 }) {
        Text('家庭成员').fontSize(16).fontWeight(FontWeight.Medium).fontColor(ink).layoutWeight(1)
        if (this.members.length) {
          ForEach(this.members.slice(0, 3), (m: Member) => {
            Avatar({ diameter: 32, memberId: m.id, name: m.name, avatar: m.avatar, color: m.color, photoId: m.photoId })
              .responseRegion(memberAvatarHitRegion)
              .accessibilityText('编辑' + m.name)
              .onClick(() => this.editMember(m))
          }, (m: Member) => `${m.id}|${m.name}|${m.avatar}|${m.color}|${m.photoId ?? ''}`)
          if (this.members.length > 3) {
            Text('+' + (this.members.length - 3)).fontSize(13).fontColor(soft)
          }
        } else {
          Text('添加家人').fontSize(13).fontColor(soft)
        }
        Text('›').fontColor(soft).fontSize(21)
      }.width('100%').constraintSize({ minHeight: 60 }).onClick(() => this.navigate('family'))
      if (this.onSpaces) {
        Divider().color(line)
        OptionRow({ label: '共同空间', detail: this.spaceName, tap: () => this.onSpaces?.() })
      }
    }.settingsPanel()
    SectionLabel('转写与总结')
    if (this.config) {
      Column() {
        OptionRow({ label: '语音转写', detail: this.config.speechConfigured ? '通义听悟 · 已配置' : '配置个人听悟项目',
          tap: () => this.navigate('speech') })
        Divider().color(line)
        OptionRow({ label: '总结模型', detail: this.activeRoute()?.model || '选择供应商与模型',
          tap: () => this.navigate('ai') })
      }.settingsPanel()
    } else if (!this.busy) {
      Action({ label: '重新加载设置', tap: () => this.load(), quiet: true })
    }
    Note('个人空间仅自己可见。只有选入共同空间的对话才会分享。家庭成员档案用于标注发言，围炉不注册声纹。')
    Column() {
      OptionRow({ label: '隐私与账号', detail: '政策、撤回与注销', tap: () => this.navigate('safety') })
      Divider().color(line)
      OptionRow({ label: '关于围炉', detail: '使用帮助与反馈', tap: () => this.navigate('about') })
    }.settingsPanel()
    Action({ label: '退出登录', remove: true, tap: () => {
      this.confirm('退出当前账号？', '重新登录该账号后，才能继续上传未完成的录音。', '退出登录', () => this.onLogout(), true)
    } })
  }

  private finishPrivacy(closed: boolean): void {
    this.dismissKeyboard()
    this.run(async () => {
      if (closed && this.transferring()) throw new RequestError(409, '还有录音正在处理，请等传输完成后再注销。')
      this.setPrivacyBusy(true)
      try {
        const host = this.getUIContext().getHostContext() as common.UIAbilityContext
        if (closed) {
          const clean = await closeAccount(host, this.user.id, this.phrase)
          this.onPrivacyExit(true, clean)
        } else {
          await remember(host, false)
          this.onPrivacyExit(false, true)
        }
      } catch (error) {
        this.setPrivacyBusy(false)
        throw error as Error
      }
    })
  }

  @Builder
  private information() {
    if (this.section === 'about') {
      Column({ space: 10 }) {
        Image($r('app.media.mark')).width(68).height(68)
        Text('围炉').fontFamily('HearthSerif').fontSize(26).fontColor(ink)
        Note('HarmonyOS 版　' + this.appVersion)
        Registration()
      }.width('100%').padding(16)
    }
    Column() {
      OptionRow({ label: '隐私政策', detail: '信息收集与使用', tap: () => this.navigate('privacy') })
      Divider().color(line)
      OptionRow({ label: '用户协议', detail: '服务与使用约定', tap: () => this.navigate('terms') })
      Divider().color(line)
      OptionRow({ label: '帮助与反馈', detail: '联系开发者', tap: () => this.navigate('support') })
    }.settingsPanel()
    if (this.section === 'safety') {
      SectionLabel('管理数据')
      Note('可以在对话回顾中删除自己的录音，在「我的」编辑头像、家人资料和服务配置。单独关闭麦克风权限请前往系统设置。')
      Action({ label: '撤回同意并退出本机', quiet: true, tap: () => {
        this.confirm('撤回隐私政策同意？', '本机会退出登录并停止自动同步。已保存的数据和已发起的任务会保留。再次登录需重新同意。',
          '撤回同意', () => this.finishPrivacy(false), true)
      } })
      Action({ label: '注销围炉账号', remove: true, tap: () => this.navigate('erase') })
    }
  }

  @Builder
  private eraseAccount() {
    SectionLabel('请核对当前账号　' + this.user.name)
    Note('将退出所有设备，删除你的围炉资料、家人档案、服务配置、本人发起的全部对话及本机此账号未上传的录音。原声和临时文件将在后台清理。')
    Note('所有共同空间都会解散，对方发起的对话会回到对方个人空间。不会注销其他应用使用的统一账号。再次登录会创建空白围炉账号。')
    Note('其他设备的本机文件需在对应设备清理。已发给第三方的任务、备份及他人已另存的内容不会同步删除。')
    Text('此操作无法撤销。请输入「注销围炉」确认。').fontColor(danger).fontSize(15).lineHeight(23)
    TextInput({ text: this.phrase, placeholder: '注销围炉' }).height(50).backgroundColor(Color.White)
      .onChange((v: string) => { this.phrase = v })
    Action({ label: '保留账号', quiet: true, tap: () => this.navigate('safety') })
    Action({ label: '继续注销', ready: this.phrase === '注销围炉', remove: true, tap: () => {
      this.confirm('确认永久注销围炉账号？', '将删除本账号的围炉数据，包括未上传的本机录音。删除后无法恢复。',
        '永久注销', () => this.finishPrivacy(true), true)
    } })
  }

  @Builder
  private family() {
    Note('转写后先试听，再把发言关联到这里的成员。添加成员不会分享任何录音。')
    if (this.members.length) {
      Column() {
        ForEach(this.members, (m: Member) => {
          Row({ space: 12 }) {
            Avatar({ name: m.name, memberId: m.id, color: m.color, avatar: m.avatar, photoId: m.photoId })
            Text(m.name).fontSize(16).fontWeight(FontWeight.Medium).fontColor(ink).layoutWeight(1)
            Text('›').fontColor(soft).fontSize(21)
          }.width('100%').constraintSize({ minHeight: 64 }).onClick(() => this.editMember(m))
        }, (m: Member) => `${m.id}|${m.name}|${m.avatar}|${m.color}|${m.photoId ?? ''}`)
      }.settingsPanel()
    } else {
      Column({ space: 8 }) {
        Image($r('app.media.flower')).width(128).height(126).objectFit(ImageFit.Contain)
        Text('今天和谁一起聊？').fontSize(21).fontColor(ink).fontFamily('HearthSerif')
        Note('可以从你自己开始。')
      }.width('100%').padding({ top: 8, bottom: 18 })
    }
    Action({ label: '添加成员', tap: () => this.editMember() })
  }

  @Builder
  private memberForm() {
    Row() {
      AvatarEditor({ name: this.person.name, avatar: this.person.avatar, color: this.person.color,
        memberId: this.person.id, photoId: this.person.photoId, photo: this.personPhoto,
        onChange: (data: string | null) => { this.personPhoto = data } })
    }.width('100%').justifyContent(FlexAlign.Center)
    InputLine({ label: '昵称', hint: '你平时怎么称呼对方？', text: this.person.name, limit: 60,
      update: (v: string) => { this.person.name = v } })
    SectionLabel('使用表情或首字')
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(avatars, (a: string, i: number) => {
        Text(a || '首字').width(44).height(44).fontSize(a ? 22 : 14).textAlign(TextAlign.Center)
          .fontColor(ink).margin({ right: 6, bottom: 6 }).borderRadius(15)
          .backgroundColor(this.person.avatar === a && !(this.personPhoto === undefined ?
            this.person.photoId : this.personPhoto) ? cream : '#FFFFFF')
          .accessibilityText(avatarNames[i] || (a ? '表情 ' + a : '使用首字头像'))
          .onClick(() => {
            this.personPhoto = null
            this.person.avatar = a
          })
      }, (a: string) => a || 'initial')
    }.width('100%')
    SectionLabel('代表色')
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(colors, (color: string, i: number) => {
        Text(this.person.color === color ? '✓' : '').fontColor(i < 3 ? ink : '#FFFFFF').textAlign(TextAlign.Center)
          .fontWeight(FontWeight.Bold).width(42).height(42).borderRadius(21)
          .margin({ right: 8, bottom: 8 }).backgroundColor(color).accessibilityText(colorNames[i])
          .onClick(() => { this.person.color = color })
      }, (color: string) => color)
    }.width('100%')
    Action({ label: '保存成员', ready: !!this.person.name.trim(), tap: () => this.saveMember(false) })
    if (this.person.id) {
      Action({ label: '移除成员', remove: true, tap: () => {
        this.confirm('移除成员？', '移除会影响关联的发言，原始录音仍会保留。', '移除', () => this.saveMember(true), true)
      } })
    }
  }

  @Builder
  private speechForm() {
    Text('阿里云 · 通义听悟').fontSize(23).fontFamily('HearthSerif').fontColor(ink)
    Note('使用个人听悟项目做会后转写。请使用仅有听悟任务权限的 RAM 用户，避免填写阿里云主账号密钥。')
    if (this.config?.speechConfigured) {
      SectionLabel('已保存个人配置')
      Action({ label: '验证已保存的访问权限', quiet: true, tap: () => {
        this.test('speech', '签名和访问权限有效。项目 AppKey 需在首次实际转写时验证。')
      } })
      SectionLabel('更新凭据')
    } else {
      SectionLabel('配置凭据')
    }
    InputLine({ label: '项目 AppKey', text: this.appKey, secret: true, update: (v: string) => { this.appKey = v } })
    InputLine({ label: 'AccessKey ID', text: this.keyId, secret: true, update: (v: string) => { this.keyId = v } })
    InputLine({ label: 'AccessKey Secret', text: this.secret, secret: true, update: (v: string) => { this.secret = v } })
    Action({ label: '保存转写设置', ready: !!(this.appKey.trim() && this.secret.trim() && this.keyId.trim()),
      tap: () => this.saveSpeech() })
    if (this.config?.speechConfigured) {
      Action({ label: '移除转写配置', remove: true, tap: () => {
        this.confirm('停止使用听悟？', '移除后仍可录音和回听，未提交的转写将暂停。', '移除',
          () => this.change('speech', 'DELETE', 'mine'), true)
      } })
    }
  }

  @Builder
  private aiPanel() {
    SectionLabel('当前总结模型')
    Column() {
      OptionRow({ label: this.activeRoute()?.model || '选择总结模型', detail: this.routeLabel(), tap: () => {
        if (this.totalRouteModels() > 0) this.navigate('route')
        else this.editProvider()
      } })
    }.settingsPanel()
    if (this.activeRoute()) {
      Action({ label: '测试当前模型', quiet: true, tap: () => {
        const route = this.activeRoute()
        if (route) this.testModel(route.providerId, route.model)
      } })
    }
    SectionLabel('我的供应商')
    ForEach(this.config?.providers || [], (p: Provider) => {
      Column() {
        OptionRow({ label: p.label, detail: p.models.join('、'), tap: () => this.editProvider(p) })
        if (this.providerCanEditParams(p)) {
          Divider().color(line)
          OptionRow({ label: '模型参数与协议', detail: p.models.length + ' 个模型', tap: () => {
            const target = this.initialModelFor(p)
            if (target) this.focusModel(p, target)
          } })
        }
      }.settingsPanel()
    }, (p: Provider) => `${p.id}|${p.label}|${p.models.join(',')}|${this.providerCanEditParams(p) ? '1' : '0'}`)
    Action({ label: '添加供应商', tap: () => this.editProvider() })
    Note('总结只发送必要的转写文本和发言人代号。服务费用由你选择的供应商收取。')
  }

  @Builder
  private routePanel() {
    if (this.totalRouteModels() > 10) {
      Search({ value: this.routeSearch, placeholder: '搜索模型名称或供应商' })
        .height(44)
        .backgroundColor(Color.White)
        .width('100%')
        .accessibilityText('搜索总结模型')
        .onChange((v: string) => {
          if (v === this.routeSearch) return
          this.routeSearch = v
          this.recomputeRoute()
        })
      if ((this.config?.providers.length || 0) > 1) {
        Flex({ wrap: FlexWrap.Wrap }) {
          Choice({ label: '全部', chosen: this.routeProviderId === '', tap: () => {
            if (this.routeProviderId !== '') {
              this.routeProviderId = ''
              this.recomputeRoute()
            }
          } })
          ForEach(this.config?.providers || [], (p: Provider) => {
            if (p.models.length > 0) {
              Choice({ label: p.label, chosen: this.routeProviderId === p.id, tap: () => {
                if (this.routeProviderId !== p.id) {
                  this.routeProviderId = p.id
                  this.recomputeRoute()
                }
              } })
            }
          }, (p: Provider) => `${p.id}|${p.label}|${p.models.length}`)
        }.width('100%')
      }
    }
    if (this.routeGroups.length === 0) {
      Note('没有匹配的模型')
    } else {
      ForEach(this.routeGroups, (p: Provider) => {
        Text(p.label).fontSize(16).fontWeight(FontWeight.Medium).fontColor(green)
        Column() {
          ForEach(p.models, (model: string, idx: number) => {
            if (idx > 0) {
              Divider().color(line)
            }
            OptionRow({
              label: model,
              detail: (this.config?.providers.length || 0) > 1 ? p.label : '',
              checked: this.selected(p.id, model),
              tap: () => this.chooseRoute(p.id, model)
            })
          }, (model: string) => `${p.id}|${model}|${this.selected(p.id, model) ? '1' : '0'}`)
        }.settingsPanel()
      }, (p: Provider) => `${p.id}|${p.label}|${p.models.join(',')}`)
    }
  }

  private providerNote(): string {
    if (this.version()) {
      return '请核实服务在中国大陆处理数据。更换服务地址需重新输入密钥。保存后可为各模型选择协议与参数。'
    }
    if (!this.config?.modelSchemaVersion && this.config?.modelParametersVersion === 1) {
      return '请核实服务在中国大陆处理数据。更换服务地址需重新输入密钥。保存后可为支持的模型调整采样温度。'
    }
    return '请核实服务在中国大陆处理数据。更换服务地址需重新输入密钥。'
  }

  @Builder
  private providerForm() {
    if (!this.provider) {
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(presets, (item: string[]) => {
          Choice({ label: item[0], chosen: this.presetChosen(item), tap: () => this.preset(item) })
        }, (item: string[]) => item[0])
      }.width('100%')
    }
    InputLine({ label: '显示名称', text: this.providerLabel, hint: '我的供应商', limit: 64,
      update: (v: string) => { this.providerLabel = v } })
    InputLine({ label: '服务地址 · HTTPS', text: this.baseUrl, hint: 'https://…/v1', limit: 512,
      update: (v: string) => {
        if (v !== this.baseUrl) {
          this.baseUrl = v
          this.secret = ''
        }
      } })
    InputLine({ label: 'API Key', text: this.secret, secret: true,
      hint: this.provider?.apiKeySet && this.provider.baseUrl === this.baseUrl.trim() ? '已加密保存，留空不修改' : '请输入密钥',
      update: (v: string) => { this.secret = v } })
    InputLine({ label: '模型 ID · 多个用逗号分隔', text: this.modelIds, hint: '填写服务商提供的模型 ID',
      limit: 13000, update: (v: string) => { this.modelIds = v } })
    Note(this.providerNote())
    Action({ label: '保存供应商', ready: !!providerInput(this.provider, this.providerLabel, this.baseUrl,
      this.modelIds, this.secret, this.version()), tap: () => this.saveProvider() })
    if (this.provider) {
      Action({ label: '删除供应商', remove: true, tap: () => {
        this.confirm('删除供应商？', '使用此配置的总结将停止，已生成的回顾会保留。', '删除',
          () => this.change('providers/' + this.provider?.id, 'DELETE', 'ai'), true)
      } })
    }
  }

  private fieldChanged(key: string, raw: string): void {
    if (!this.schema) return
    const next = editField(this.schema, this.draft, key, raw)
    if (next === this.draft) return
    this.draft = next
    this.recompute()
  }

  @Builder
  private parameter(field: Field) {
    Column({ space: 6 }) {
      if (field.type === 'enum') {
        ModelChoice({
          title: field.label,
          value: valueOf(this.draft, field.key),
          items: this.enumChoices(field),
          detail: field.description,
          disabled: this.busy,
          onChange: (v: string) => this.fieldChanged(field.key, v)
        })
      } else {
        InputLine({
          label: field.label + (fieldHint(field) ? '  ' + fieldHint(field) : ''),
          text: valueOf(this.draft, field.key),
          hint: labelOf(field, ''),
          update: (v: string) => this.fieldChanged(field.key, v),
          limit: 32,
          clearable: true,
          inputType: this.fieldInputType(field),
          invalid: this.evalResult.errors.has(field.key)
        })
      }
      if (this.evalResult.errors.has(field.key)) {
        Text(this.evalResult.errors.get(field.key) || '').fontSize(14).fontColor(danger).lineHeight(20)
      }
      if (field.description) {
        Text(field.description).fontColor(soft).fontSize(13).lineHeight(20)
      }
    }.alignItems(HorizontalAlign.Start).width('100%')
  }

  @Builder
  private parameterForm() {
    Column({ space: 4 }) {
      Text(this.provider?.label || '').fontSize(22).fontWeight(FontWeight.Medium).fontColor(ink)
      Text(this.selected(this.provider?.id || '', this.model) ? '正在用于总结' : '调整参数不会切换当前总结模型')
        .fontColor(this.selected(this.provider?.id || '', this.model) ? green : soft).fontSize(14)
    }.alignItems(HorizontalAlign.Start).width('100%')
    Column() {
      if ((this.provider?.models.length || 0) > 1) {
        ModelChoice({
          title: '模型',
          value: this.model,
          items: this.modelChoiceList,
          disabled: this.busy,
          onChange: (nextModel: string) => {
            const p = this.provider
            if (p && this.model !== nextModel) this.leaveDraft(() => this.focusModel(p, nextModel))
          }
        })
      } else {
        Row({ space: 10 }) {
          Text('模型').fontSize(16).fontWeight(FontWeight.Medium).fontColor(ink)
          Text(this.model).fontSize(15).fontColor(green).layoutWeight(1).textAlign(TextAlign.End)
            .maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        }.width('100%').constraintSize({ minHeight: 50 }).padding({ top: 10, bottom: 10 })
      }
      Divider().color(line)
      if (this.version()) {
        ModelChoice({
          title: '调用协议',
          value: this.draft.protocol,
          items: this.protocolChoiceList,
          detail: '自动识别会根据服务地址匹配协议。若使用中转服务，请选择它明确支持的协议。',
          disabled: this.busy || !this.schema,
          onChange: (nextProtocol: string) => this.switchProtocol(nextProtocol)
        })
      } else {
        Row({ space: 10 }) {
          Text('调用协议').fontSize(16).fontWeight(FontWeight.Medium).fontColor(ink)
          Text(this.resolved() || '自动识别').fontSize(15).fontColor(green).layoutWeight(1).textAlign(TextAlign.End)
        }.width('100%').constraintSize({ minHeight: 50 }).padding({ top: 10, bottom: 10 })
      }
    }.settingsPanel()
    if (this.schema) {
      Row() {
        Text('生成设置').fontWeight(FontWeight.Medium).fontSize(17).fontColor(ink).layoutWeight(1)
        Button(this.isCustomized ? '恢复默认' : '使用默认值')
          .fontSize(14)
          .fontColor(this.isCustomized ? green : soft)
          .backgroundColor(this.isCustomized ? mint : Color.Transparent)
          .enabled(!this.busy && this.isCustomized)
          .opacity(this.isCustomized ? 1 : 0.65)
          .onClick(() => {
            this.dismissKeyboard()
            this.confirm(
              '恢复此模型的默认设置？',
              this.version()
                ? '将恢复自动识别协议并清空 ' + this.model + ' 的自定义参数。保存后生效，其他模型保持不变。'
                : '将清空 ' + this.model + ' 的自定义采样温度。保存后生效，其他模型保持不变。',
              '恢复默认',
              () => this.preview(draftFrom()),
              true
            )
          })
      }.width('100%')
      if (this.evalResult.errors.has('protocol')) {
        Text(this.evalResult.errors.get('protocol') || '').fontSize(14).fontColor(danger).lineHeight(20)
      }
      if (!this.visibleFieldList.length) {
        Note('此模型没有可调参数。')
      } else {
        ForEach(this.visibleFieldList, (f: Field) => {
          Divider().color(line)
          this.parameter(f)
        }, (f: Field) => `${this.provider?.id ?? ''}|${this.model}|${f.key}`)
      }
      ForEach(this.schema.notes, (note: string, i: number) => {
        Note(note)
      }, (note: string, i: number) => `${i}|${note}`)
    } else if (this.schemaLoading) {
      Row({ space: 10 }) {
        LoadingProgress().width(24).height(24).color(green)
        Text('正在读取模型参数…').fontSize(14).fontColor(soft)
      }.width('100%').padding({ top: 12, bottom: 12 })
    } else {
      Column({ space: 12 }) {
        Text(this.schemaError || '未能读取模型参数，请稍后重试。').fontSize(14).fontColor(danger).lineHeight(21)
        Action({ label: '重新读取参数', quiet: true, tap: () => this.readSchema(false) })
        if (this.draft.protocol !== 'auto') {
          Action({ label: '改用自动识别', quiet: true, tap: () => this.switchProtocol('auto') })
        }
      }.settingsPanel().padding(15).alignItems(HorizontalAlign.Start)
    }
  }

  @Builder
  private parameterFooter() {
    Divider().color(line)
    Column({ space: 8 }) {
      if (this.isDirty) {
        Row({ space: 10 }) {
          Text('保存后可测试此模型').fontSize(13).fontColor(soft).layoutWeight(1)
          Button('撤销修改', { type: ButtonType.Capsule, stateEffect: true })
            .fontSize(14)
            .fontWeight(FontWeight.Medium)
            .fontColor(green)
            .backgroundColor(Color.Transparent)
            .height(38)
            .padding({ left: 10, right: 10 })
            .enabled(!this.busy)
            .onClick(() => {
              this.dismissKeyboard()
              this.preview(this.stored())
            })
        }.width('100%')
      }
      Action({
        label: this.isDirty ? '保存模型参数' : '测试这个模型',
        ready: !this.busy && !!this.evalResult.options,
        tap: () => this.saveParameters()
      })
    }
    .width('100%')
    .constraintSize({ maxWidth: 680 })
    .padding({ left: 18, right: 18, top: 10, bottom: 14 })
    .backgroundColor(paper)
  }

  build() {
    Column() {
      if (this.busy) {
        LoadingProgress().width(28).height(28).color(green)
      }
      if (this.error) {
        Text(this.error).width('100%').fontSize(14).fontColor(danger).padding(12).backgroundColor('#FBE7E2')
      }
      Scroll(this.scroller) {
        Column({ space: 15 }) {
          if (this.section === 'mine') {
            this.account()
          } else if (['privacy', 'terms', 'support'].includes(this.section)) {
            Notice({ page: this.section })
          } else if (this.section === 'erase') {
            this.eraseAccount()
          } else if (this.section === 'about' || this.section === 'safety') {
            this.information()
          } else if (this.section === 'family') {
            this.family()
          } else if (this.section === 'member') {
            this.memberForm()
          } else if (!this.config) {
            if (!this.busy) {
              Action({ label: '重新加载设置', tap: () => this.load() })
            }
          } else if (this.section === 'speech') {
            this.speechForm()
          } else if (this.section === 'ai') {
            this.aiPanel()
          } else if (this.section === 'route') {
            this.routePanel()
          } else if (this.section === 'provider') {
            this.providerForm()
          } else if (this.section === 'parameters') {
            this.parameterForm()
          }
        }.width('100%').constraintSize({ maxWidth: 680 }).alignItems(HorizontalAlign.Start)
          .padding({ left: 18, right: 18, top: 12, bottom: this.section === 'parameters' ? 24 : 40 })
          .enabled(!this.busy)
      }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Auto)
      if (this.section === 'parameters' && this.schema) {
        this.parameterFooter()
      }
    }.width('100%').height('100%').backgroundColor(paper)
      .onAreaChange((_old: Area, next: Area) => { this.panelWidth = Number(next.width) })
  }
}

@Styles
function settingsPanel() {
  .width('100%').padding({ left: 15, right: 15, top: 4, bottom: 4 })
  .backgroundColor('#FFFFFF').borderRadius(18).border({ width: 1, color: '#E3E7DC' })
}

@Builder
function SectionLabel(label: string) {
  Text(label).fontSize(16).fontWeight(FontWeight.Bold).fontColor(green)
}

@Builder
function Note(value: string) {
  Text(value).fontSize(14).fontColor(soft).lineHeight(22)
}

@Component
struct Action {
  @Prop label: string
  @Prop quiet: boolean = false
  @Prop remove: boolean = false
  @Prop ready: boolean = true
  tap: () => void = () => {}

  build() {
    Button(this.label).width('100%').height(46).fontSize(16)
      .fontColor(this.remove ? danger : this.quiet ? green : '#FFFFFF')
      .backgroundColor(this.remove ? paper : this.quiet ? mint : green)
      .enabled(this.ready).opacity(this.ready ? 1 : 0.5).onClick(() => this.tap())
  }
}

@Component
struct OptionRow {
  @Prop label: string
  @Prop detail: string = ''
  @Prop checked: boolean = false
  @Prop active: boolean = false
  tap: () => void = () => {}

  build() {
    Row({ space: 10 }) {
      Column({ space: 5 }) {
        Text(this.label).fontColor(this.checked || this.active ? green : ink).fontSize(16).fontWeight(FontWeight.Medium)
        if (this.detail) {
          Text(this.detail).fontColor(soft).fontSize(13).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      Text(this.checked ? '✓' : '›').fontColor(this.checked || this.active ? green : soft).fontSize(21)
    }.constraintSize({ minHeight: 57 }).padding({ top: 12, bottom: 12 }).width('100%').onClick(() => this.tap())
  }
}

@Component
struct Choice {
  @Prop label: string
  @Prop chosen: boolean = false
  tap: () => void = () => {}

  build() {
    Text(this.label).fontSize(14).fontColor(this.chosen ? '#FFFFFF' : green)
      .backgroundColor(this.chosen ? green : mint).borderRadius(18)
      .padding({ left: 12, right: 12, top: 9, bottom: 9 }).margin({ right: 6, bottom: 6 })
      .constraintSize({ maxWidth: '96%' }).onClick(() => this.tap())
  }
}

@Component
struct InputLine {
  @Prop label: string
  @Prop text: string
  @Prop secret: boolean = false
  @Prop hint: string = ''
  @Prop limit: number = 4096
  @Prop clearable: boolean = false
  @Prop inputType: InputType = InputType.Normal
  @Prop invalid: boolean = false
  update: (value: string) => void = () => {}

  build() {
    Column({ space: 8 }) {
      Text(this.label).fontSize(14).fontColor(ink).fontWeight(FontWeight.Medium)
      Row({ space: 8 }) {
        TextInput({ text: this.text, placeholder: this.hint }).layoutWeight(1).height(47)
          .fontColor(ink).fontSize(16).placeholderColor(soft).borderRadius(13)
          .backgroundColor('#FFFFFF').border({ width: 1, color: this.invalid ? danger : line }).padding({ left: 12, right: 12 })
          .type(this.secret ? InputType.Password : this.inputType)
          .enableAutoFill(false).accessibilityText(this.label)
          .maxLength(this.limit).onChange((v: string) => {
            if (v === this.text) return
            this.update(v)
          })
        if (this.clearable && this.text.length > 0) {
          Button('清除').fontSize(14).fontColor(green).backgroundColor(mint).height(44)
            .accessibilityText('清除' + this.label + '，使用默认值').onClick(() => this.update(''))
        }
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
