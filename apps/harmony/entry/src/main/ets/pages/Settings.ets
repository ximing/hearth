import { common } from '@kit.AbilityKit'
import { closeAccount, remember } from '../core/Privacy'
import { Notice, Registration } from '../components/Notice'
import { api, message, RequestError } from '../core/Api'
import { User, Member } from '../core/Model'
import { Avatar, AvatarEditor } from '../components/Avatar'
import {
  SettingsData, Route, Protocol, Provider, Field, Schema, SchemaRequest, Draft, Evaluation,
  draftFrom, providerInput, savedDraft, legacySchema, validSchema, optionPatch, fieldHint,
  editField, evaluate, visible, valueOf, labelOf, changed, SelectItem, SelectList, searchable, modelOptions,
  enumOptions, filterOptions, changedSelection, protocolOptions, RouteGroup, routeGroups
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
export struct Settings {
  @Prop user: User
  @Prop members: Member[]
  @Prop initialSection: string = 'mine'
  @Prop spaceName: string = '个人空间'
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
  @State private picker: SelectList | undefined = undefined
  @State private optionQuery: string = ''
  private applySelection?: (value: string) => void
  private optionScroller: Scroller = new Scroller()
  private scroller: Scroller = new Scroller()
  private alive: boolean = true

  aboutToAppear(): void {
    this.section = this.initialSection
    this.accountPhoto = this.user.photoId || null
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
    this.applySelection = undefined
    this.setGuard((proceed: () => void) => proceed())
    this.clearSecrets()
  }

  private clearSecrets(): void {
    this.secret = ''
    this.keyId = ''
    this.appKey = ''
  }

  private navigate(page: string): void {
    this.finishPicker()
    this.clearSecrets()
    if (['terms', 'privacy', 'support'].includes(page)) this.noticeParent = this.section
    this.phrase = ''
    this.optionQuery = ''
    this.section = page
    this.error = ''
    this.personPhoto = undefined
    this.schema = undefined
    this.scroller.scrollTo({ xOffset: 0, yOffset: 0, animation: false })
  }

  private handleBack(): boolean {
    if (!this.alive) return false
    if (this.busy) return true
    if (this.picker) { this.finishPicker(); return true }
    if (this.section === 'mine' || this.section === this.initialSection) return false
    if (this.section === 'parameters') this.leaveDraft(() => this.navigate('ai'))
    else if (this.section === 'provider' || this.section === 'route') this.navigate('ai')
    else if (this.section === 'member') this.navigate('family')
    else if (this.section === 'erase') this.navigate('safety')
    else if (['terms', 'privacy', 'support'].includes(this.section)) this.navigate(this.noticeParent)
    else this.navigate('mine')
    return true
  }

  private confirm(title: string, detail: string, label: string, action: () => void): void {
    if (!this.alive) return
    this.getUIContext().showAlertDialog({
      title: title, message: detail,
      primaryButton: { value: '取消', fontColor: soft, action: () => {} },
      secondaryButton: { value: label, fontColor: label === '测试' || label === '重新读取' ? green : danger,
        action: () => { if (this.alive) action() } }
    })
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy || !this.alive) return
    this.busy = true
    this.error = ''
    try {
      await action()
    } catch (e) {
      if (!this.alive) return
      this.error = message(e)
      if (e instanceof RequestError && (e.status === 409 || e.status === 404) &&
        ['ai', 'provider', 'route', 'parameters'].includes(this.section)) {
        this.confirm('设置已更新', '重新读取会丢弃未保存的改动。请核对后再试。', '重新读取', () => {
          this.navigate('ai')
          this.config = undefined
          this.load()
        })
      }
    } finally {
      if (this.alive) this.busy = false
    }
  }

  private load(): void {
    this.run(async () => {
      const cfg = await api<SettingsData>('/api/settings')
      if (this.alive) this.config = cfg
      const me = await api<User>('/api/me')
      if (this.alive) this.accountPhoto = me.photoId || null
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
      this.onRefresh()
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
      this.navigate('family')
      this.onRefresh()
    })
  }

  private change(path: string, method: string, next: string, body?: Object): void {
    this.run(async () => {
      const updated = await api<SettingsData>('/api/settings/' + path, method, body)
      if (!this.alive) return
      this.config = updated
      if (path === 'speech' && this.initialSection === 'speech') {
        this.clearSecrets()
        this.onClose()
        return
      }
      this.navigate(next)
      this.onRefresh()
    })
  }

  private saveSpeech(): void {
    const body: SpeechInput = {
      appKey: this.appKey.trim(), accessKeyId: this.keyId.trim(), accessKeySecret: this.secret.trim()
    }
    this.change('speech', 'PUT', 'mine', body)
  }

  private test(path: string, hint: string, body?: SchemaRequest): void {
    this.run(async () => {
      await api<Object>('/api/settings/' + path + '/test', 'POST', body)
      if (this.alive) this.getUIContext().showAlertDialog({
        title: '连接成功', message: hint, confirm: { value: '知道了', fontColor: green, action: () => {} }
      })
    })
  }

  private testModel(id: string, model: string): void {
    this.confirm('测试模型', '向 ' + model + ' 发送一条简短测试消息，不发送家庭对话。测试可能产生少量费用。'
      + '输出上限为 20 个 Token，思考模式可能用完额度。', '测试', () => {
      const body: SchemaRequest = { model: model, version: this.version() }
      this.test('providers/' + id, '已收到模型回复。', body)
    })
  }

  private version(): string | undefined {
    return this.config?.modelSchemaVersion === 1 ? this.config.version : undefined
  }

  private preset(item: string[]): void {
    this.providerLabel = item[1] ? item[0] : ''
    this.baseUrl = item[1]
    this.modelIds = item[2]
    this.secret = ''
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
      this.confirm('移除部分模型？', '所移除模型的自定义参数将清空。若包含当前总结模型，需要重新选择。', '移除并保存', submit)
    } else submit()
  }

  private chooseRoute(id: string, model: string): void {
    const body: Route = { providerId: id, model: model }
    this.change('route', 'PUT', 'ai', body)
  }

  private selected(id: string, model: string): boolean {
    return this.config?.route?.model === model && this.config.route.providerId === id
  }

  private routeLabel(): string {
    const id = this.config?.route?.providerId || ''
    const p = this.config?.providers.find((item: Provider) => item.id === id)
    return p ? p.label + '  ·  切换模型' : '添加供应商后选择用于回顾的模型'
  }

  private async readSchema(): Promise<void> {
    const p = this.provider
    const version = this.version()
    this.schema = undefined
    if (!p) return
    if (!version) {
      this.schema = legacySchema(p, this.model)
      return
    }
    const body: SchemaRequest = { model: this.model, protocol: this.draft.protocol, version: version }
    const schema = await api<Schema>('/api/settings/providers/' + p.id + '/schema', 'POST', body)
    if (!validSchema(schema)) throw new RequestError(422, '无法识别模型参数格式。请检查应用是否需要更新。')
    if (this.alive) this.schema = schema
  }

  private stored(): Draft {
    return this.provider ? savedDraft(this.provider, this.model, !this.version()) : draftFrom()
  }

  private focusModel(p: Provider, model: string): void {
    this.provider = p
    this.model = model
    this.draft = this.stored()
    this.navigate('parameters')
    this.run(() => this.readSchema())
  }

  private evaluation(): Evaluation {
    if (this.schema) return evaluate(this.schema, this.draft)
    return { errors: new Map<string, string>() }
  }

  private dirty(): boolean {
    const options = this.evaluation().options
    return changed(this.stored(), options ? draftFrom(options) : this.draft)
  }

  private leaveDraft(next: () => void): void {
    if (this.dirty()) this.confirm('放弃参数修改？', '对 ' + this.model + ' 的修改还没有保存。', '放弃修改', next)
    else next()
  }

  private preview(draft: Draft): void {
    this.draft = draft
    this.run(() => this.readSchema())
  }

  private switchProtocol(protocol: string): void {
    if (protocol === this.draft.protocol) return
    const keep = this.schema && (this.schema.protocol === protocol ||
      (protocol === 'auto' && this.schema.allowedProtocols.length === 2))
    const next: Draft = { protocol: protocol, values: keep ? this.draft.values : {} }
    if (!keep && Object.keys(this.draft.values).length) {
      this.confirm('切换协议？', '该模型的自定义参数将清空，保存后生效。', '切换协议', () => this.preview(next))
    } else this.preview(next)
  }

  private saveParameters(): void {
    const p = this.provider
    const model = this.model
    const options = this.evaluation().options
    if (!p || !options) return
    if (!this.dirty()) {
      this.testModel(p.id, model)
      return
    }
    this.run(async () => {
      const updated = await api<SettingsData>('/api/settings/providers/' + p.id,
        'PATCH', optionPatch(p, model, options, this.version()))
      if (!this.alive) return
      const fresh = updated.providers.find((item: Provider) => item.id === p.id)
      if (!fresh?.models.includes(model)) throw new RequestError(409, '配置已变化，请重新读取。')
      this.config = updated
      this.provider = fresh
      this.draft = this.stored()
      this.onRefresh()
      await this.readSchema()
    })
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
              .onClick(() => this.editMember(m))
          }, (m: Member) => JSON.stringify(m))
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
        OptionRow({ label: '总结模型', detail: this.config.route?.model || '选择供应商与模型',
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
      this.confirm('退出当前账号？', '重新登录该账号后，才能继续上传未完成的录音。', '退出登录', () => this.onLogout())
    } })
  }

  private finishPrivacy(closed: boolean): void {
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
        Note('HarmonyOS 版　0.1.0')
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
        this.confirm('撤回隐私政策同意？', '本机会退出登录并停止自动同步。已保存的数据和已发起的任务会保留。再次登录需重新同意。', '撤回同意', () => this.finishPrivacy(false))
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
      this.confirm('确认永久注销围炉账号？', '将删除本账号的围炉数据，包括未上传的本机录音。删除后无法恢复。', '永久注销', () => this.finishPrivacy(true))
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
        }, (m: Member) => JSON.stringify(m))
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
      ForEach(avatars, (a: string) => {
        Text(a || '首字').width(44).height(44).fontSize(a ? 22 : 14).textAlign(TextAlign.Center)
          .fontColor(ink).margin({ right: 6, bottom: 6 }).borderRadius(15)
          .backgroundColor(this.person.avatar === a && !(this.personPhoto === undefined ?
            this.person.photoId : this.personPhoto) ? cream : '#FFFFFF')
          .onClick(() => {
            this.personPhoto = null
            this.person.avatar = a
          })
      })
    }.width('100%')
    SectionLabel('代表色')
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(colors, (color: string, i: number) => {
        Text(this.person.color === color ? '✓' : '').fontColor(i < 3 ? ink : '#FFFFFF').textAlign(TextAlign.Center)
          .fontWeight(FontWeight.Bold).width(42).height(42).borderRadius(21)
          .margin({ right: 8, bottom: 8 }).backgroundColor(color).accessibilityText(colorNames[i])
          .onClick(() => { this.person.color = color })
      })
    }.width('100%')
    Action({ label: '保存成员', ready: !!this.person.name.trim(), tap: () => this.saveMember(false) })
    if (this.person.id) {
      Action({ label: '移除成员', remove: true, tap: () => {
        this.confirm('移除成员？', '移除会影响关联的发言，原始录音仍会保留。', '移除', () => this.saveMember(true))
      } })
    }
  }

  @Builder
  private speechForm() {
    Text('阿里云 · 通义听悟').fontSize(23).fontFamily('HearthSerif').fontColor(ink)
    Note('使用个人听悟项目做会后转写。请使用仅有听悟任务权限的 RAM 用户，避免填写阿里云主账号密钥。')
    if (this.config?.speechConfigured) {
      Action({ label: '验证已保存的访问权限', quiet: true, tap: () => {
        this.test('speech', '签名和访问权限有效。项目 AppKey 需在首次实际转写时验证。')
      } })
      SectionLabel('更新凭据')
    }
    InputLine({ label: '项目 AppKey', text: this.appKey, secret: true, update: (v: string) => { this.appKey = v } })
    InputLine({ label: 'AccessKey ID', text: this.keyId, secret: true, update: (v: string) => { this.keyId = v } })
    InputLine({ label: 'AccessKey Secret', text: this.secret, secret: true, update: (v: string) => { this.secret = v } })
    Action({ label: '保存转写设置', ready: !!(this.appKey.trim() && this.secret.trim() && this.keyId.trim()),
      tap: () => this.saveSpeech() })
    if (this.config?.speechConfigured) {
      Action({ label: '移除转写配置', remove: true, tap: () => {
        this.confirm('停止使用听悟？', '移除后仍可录音和回听，未提交的转写将暂停。', '移除',
          () => this.change('speech', 'DELETE', 'mine'))
      } })
    }
  }

  @Builder
  private aiPanel() {
    SectionLabel('当前总结模型')
    Column() {
      OptionRow({ label: this.config?.route?.model || '选择总结模型', detail: this.routeLabel(), tap: () => {
        if (this.config?.providers.length) this.navigate('route')
        else this.editProvider()
      } })
    }.settingsPanel()
    if (this.config?.route) {
      Action({ label: '测试当前模型', quiet: true, tap: () => {
        const route = this.config?.route
        if (route) this.testModel(route.providerId, route.model)
      } })
    }
    SectionLabel('我的供应商')
    ForEach(this.config?.providers || [], (p: Provider) => {
      Column() {
        OptionRow({ label: p.label, detail: p.models.join('、'), tap: () => this.editProvider(p) })
        if (this.version() || (!this.config?.modelSchemaVersion && this.config?.modelParametersVersion === 1)) {
          Divider().color(line)
          OptionRow({ label: '模型参数与协议', detail: p.models.length + ' 个模型', tap: () => {
            const route = this.config?.route
            this.focusModel(p, route?.providerId === p.id ? route.model : p.models[0])
          } })
        }
      }.settingsPanel()
    }, (p: Provider) => p.id + this.config?.version)
    Action({ label: '添加供应商', tap: () => this.editProvider() })
    Note('总结只发送必要的转写文本和发言人代号。服务费用由你选择的供应商收取。')
  }

  private routeCount(): number {
    let count = 0
    for (const provider of this.config?.providers || []) count += provider.models.length
    return count
  }

  private routes(): RouteGroup[] {
    return routeGroups(this.config?.providers || [], this.optionQuery)
  }

  @Builder
  private routePanel() {
    if (searchable(this.routeCount())) {
      Search({ value: this.optionQuery, placeholder: '搜索供应商或模型' }).height(44).backgroundColor(Color.White)
        .accessibilityText('搜索供应商或模型').onChange((v: string) => { this.optionQuery = v })
    }
    if (!this.routes().length) {
      Note('没有匹配的模型')
    }
    ForEach(this.routes(), (p: RouteGroup) => {
      Text(p.label).fontSize(16).fontWeight(FontWeight.Medium).fontColor(green)
      Column() {
        ForEach(p.models, (model: string) => {
          OptionRow({ label: model, checked: this.selected(p.id, model), tap: () => this.chooseRoute(p.id, model) })
        })
      }.settingsPanel()
    })
  }

  @Builder
  private providerForm() {
    if (!this.provider) {
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(presets, (item: string[]) => {
          Choice({ label: item[0], chosen: this.baseUrl === item[1], tap: () => this.preset(item) })
        })
      }.width('100%')
    }
    InputLine({ label: '显示名称', text: this.providerLabel, hint: '我的供应商', limit: 64,
      update: (v: string) => { this.providerLabel = v } })
    InputLine({ label: '服务地址 · HTTPS', text: this.baseUrl, hint: 'https://…/v1', limit: 512,
      update: (v: string) => { this.baseUrl = v; this.secret = '' } })
    InputLine({ label: 'API Key', text: this.secret, secret: true,
      hint: this.provider?.apiKeySet && this.provider.baseUrl === this.baseUrl.trim() ? '已加密保存，留空不修改' : '请输入密钥',
      update: (v: string) => { this.secret = v } })
    InputLine({ label: '模型 ID · 多个用逗号分隔', text: this.modelIds, hint: '填写服务商提供的模型 ID',
      limit: 13000, update: (v: string) => { this.modelIds = v } })
    Note('请核实服务在中国大陆处理数据。更换服务地址需重新输入密钥。保存后可为各模型选择协议与参数。')
    Action({ label: '保存供应商', ready: !!providerInput(this.provider, this.providerLabel, this.baseUrl,
      this.modelIds, this.secret, this.version()), tap: () => this.saveProvider() })
    if (this.provider) {
      Action({ label: '删除供应商', remove: true, tap: () => {
        this.confirm('删除供应商？', '使用此配置的总结将停止，已生成的回顾会保留。', '删除',
          () => this.change('providers/' + this.provider?.id, 'DELETE', 'ai'))
      } })
    }
  }

  private openPicker(list: SelectList, apply: (value: string) => void): void {
    if (!this.alive || this.busy || this.picker) return
    this.applySelection = apply
    this.optionQuery = ''
    this.picker = list
  }

  private finishPicker(id?: string): void {
    const current = this.picker
    if (!current) return
    const apply = this.applySelection
    this.applySelection = undefined
    this.optionQuery = ''
    this.picker = undefined
    if (this.alive && !this.busy && apply && id !== undefined && changedSelection(current, id)) apply(id)
  }

  private pickModel(id: string): void {
    const p = this.provider
    if (p && this.model !== id) this.leaveDraft(() => this.focusModel(p, id))
  }

  private modelChoices(): SelectItem[] {
    const route = this.config?.route
    return modelOptions(this.provider?.models || [], route && route.providerId === this.provider?.id ? route.model : '')
  }

  private matchedOptions(): SelectItem[] {
    return filterOptions(this.picker?.items || [], this.optionQuery)
  }

  @Builder
  private pickerPage() {
    Column({ space: 10 }) {
      Row({ space: 10 }) {
        Text(this.picker?.title || '').fontColor(ink).fontWeight(FontWeight.Bold).fontSize(19).layoutWeight(1)
        Button('取消').height(42).fontSize(15).fontColor(green).backgroundColor(mint)
          .accessibilityText('取消选择').onClick(() => this.finishPicker())
      }.width('100%')
      Search({ value: this.optionQuery, placeholder: '输入名称或 ID 筛选' }).height(44)
        .backgroundColor(Color.White).accessibilityText('筛选选项')
        .onChange((v: string) => {
          this.optionQuery = v
          this.optionScroller.scrollTo({ xOffset: 0, yOffset: 0, animation: false })
        })
      Scroll(this.optionScroller) {
        Column() {
          if (!this.matchedOptions().length) {
            Text('没有匹配的选项').padding(18).fontSize(15).fontColor(soft)
          }
          ForEach(this.matchedOptions(), (item: SelectItem) => {
            OptionRow({ label: item.label, detail: item.detail || '', checked: this.picker?.selected === item.id,
              tap: () => this.finishPicker(item.id) })
            Divider().color(line)
          }, (item: SelectItem) => 'item:' + item.id)
        }.settingsPanel()
      }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Auto)
    }.width('100%').height('100%').constraintSize({ maxWidth: 680 })
      .padding({ left: 18, right: 18, top: 6, bottom: 12 }).backgroundColor(paper)
  }

  private fieldChanged(key: string, raw: string): void {
    if (this.schema) this.draft = editField(this.schema, this.draft, key, raw)
  }

  @Builder
  private parameter(field: Field) {
    Column({ space: 8 }) {
      if (field.type === 'enum') {
        Text(field.label).fontColor(ink).fontSize(16).fontWeight(FontWeight.Medium)
        if (searchable(1 + (field.values?.length || 0))) {
          PickerRow({ title: field.label, selected: valueOf(this.draft, field.key), items: enumOptions(field),
            open: (list: SelectList) => this.openPicker(list, (id: string) => this.fieldChanged(field.key, id)) })
        } else {
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach([''].concat(field.values || []), (v: string) => {
              Choice({ label: labelOf(field, v), chosen: valueOf(this.draft, field.key) === v,
                tap: () => this.fieldChanged(field.key, v) })
            })
          }.width('100%')
        }
      } else {
        InputLine({ label: field.label + '  ' + fieldHint(field), text: valueOf(this.draft, field.key),
          hint: labelOf(field, ''), update: (v: string) => this.fieldChanged(field.key, v), limit: 32,
          clearable: true, numeric: true })
      }
      if (this.evaluation().errors.has(field.key)) {
        Text(this.evaluation().errors.get(field.key) || '').fontSize(14).fontColor(danger).lineHeight(20)
      }
      if (field.description) {
        Text(field.description).fontColor(soft).fontSize(13).lineHeight(20)
      }
    }.alignItems(HorizontalAlign.Start).width('100%')
  }

  private protocols(): Protocol[] {
    return (this.config?.modelProtocols || []).filter((p: Protocol) => !!this.schema?.allowedProtocols.includes(p.id))
  }

  private resolved(): string {
    return this.protocols().find((p: Protocol) => p.id === this.schema?.protocol)?.label || this.schema?.protocol || ''
  }

  private customized(): boolean {
    return this.draft.protocol !== 'auto' || Object.keys(this.draft.values).length > 0
  }

  private visibleFields(): Field[] {
    return (this.schema?.fields || []).filter((f: Field) => visible(f, this.draft))
  }

  @Builder
  private parameterForm() {
    Text(this.provider?.label || '').fontSize(22).fontWeight(FontWeight.Medium).fontColor(ink)
    Text(this.selected(this.provider?.id || '', this.model) ? '正在用于总结' : '调整参数不会切换当前总结模型')
      .fontColor(soft).fontSize(14)
    if (searchable(this.provider?.models.length || 0)) {
      PickerRow({ title: '模型', selected: this.model, items: this.modelChoices(),
        open: (list: SelectList) => this.openPicker(list, (id: string) => this.pickModel(id)) })
    } else {
      Flex({ wrap: FlexWrap.Wrap }) {
        ForEach(this.provider?.models || [], (model: string) => {
          Choice({ label: model, chosen: model === this.model, tap: () => this.pickModel(model) })
        })
      }.width('100%')
    }
    if (this.schema) {
      SectionLabel('调用协议')
      if (this.version()) {
        if (searchable(this.protocols().length)) {
          PickerRow({ title: '调用协议', selected: this.draft.protocol,
            items: protocolOptions(this.protocols(), this.draft.protocol, this.resolved()),
            open: (list: SelectList) => this.openPicker(list, (id: string) => this.switchProtocol(id)) })
        } else {
          Flex({ wrap: FlexWrap.Wrap }) {
            ForEach(this.protocols(), (p: Protocol) => {
              Choice({ label: p.label, chosen: p.id === this.draft.protocol, tap: () => this.switchProtocol(p.id) })
            })
          }.width('100%')
        }
        Note('自动识别会根据服务地址匹配协议。使用中转服务时，请选择该服务明确支持的协议。')
      }
      Text('实际协议 · ' + this.resolved()).fontSize(14).fontColor(green)
      if (this.evaluation().errors.has('protocol')) {
        Text(this.evaluation().errors.get('protocol') || '').fontSize(14).fontColor(danger)
      }
      ForEach(this.schema.notes, (note: string) => {
        Note(note)
      })
      Row() {
        Text('生成设置').fontWeight(FontWeight.Medium).fontSize(17).fontColor(ink).layoutWeight(1)
        if (this.customized()) {
          Button('恢复默认').fontSize(14).fontColor(green).backgroundColor(mint).onClick(() => {
            this.confirm('恢复默认设置？', '将恢复自动识别协议并清空当前模型的自定义参数。保存后生效。', '恢复默认',
              () => this.preview(draftFrom()))
          })
        } else {
          Note('使用默认值')
        }
      }.width('100%')
      ForEach(this.visibleFields(), (f: Field) => {
        Divider().color(line)
        this.parameter(f)
      }, (f: Field) => this.model + this.draft.protocol + f.key)
      if (!this.visibleFields().length) {
        Note('此模型没有可调参数。')
      }

      if (this.dirty()) {
        Action({ label: '撤销修改', quiet: true, tap: () => this.preview(this.stored()) })
      }
      Action({ label: this.dirty() ? '保存模型参数' : '测试这个模型', ready: !!this.evaluation().options,
        tap: () => this.saveParameters() })
    } else if (!this.busy) {
      Action({ label: '重新读取参数', quiet: true, tap: () => this.run(() => this.readSchema()) })
      if (this.draft.protocol !== 'auto') {
        Action({ label: '改用自动识别', quiet: true, tap: () => this.switchProtocol('auto') })
      }
    }
  }

  build() {
    Column() {
      if (this.picker) {
        this.pickerPage()
      }
      this.form()
    }.width('100%').height('100%').backgroundColor(paper)
  }

  @Builder
  private form() {
    Column() {
      if (this.section !== 'mine') {
        Row({ space: 10 }) {
          Text(titles[this.section]).fontSize(19).fontWeight(FontWeight.Bold).fontColor(ink).layoutWeight(1)
        }.width('100%').padding({ left: 16, right: 16, top: 6, bottom: 10 })
      }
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
          .padding({ left: 18, right: 18, top: 10, bottom: 40 }).enabled(!this.busy)
      }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Auto)
    }.width('100%').height('100%').backgroundColor(paper)
      .visibility(this.picker ? Visibility.None : Visibility.Visible)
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
  tap: () => void = () => {}

  build() {
    Row({ space: 10 }) {
      Column({ space: 5 }) {
        Text(this.label).fontColor(this.checked ? green : ink).fontSize(16).fontWeight(FontWeight.Medium)
        if (this.detail) {
          Text(this.detail).fontColor(soft).fontSize(13).maxLines(2).textOverflow({ overflow: TextOverflow.Ellipsis })
        }
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      Text(this.checked ? '✓' : '›').fontColor(this.checked ? green : soft).fontSize(21)
    }.constraintSize({ minHeight: 57 }).padding({ top: 12, bottom: 12 }).width('100%').onClick(() => this.tap())
  }
}

// Keep the displayed choice reactive when a filter sheet changes an existing field.
@Component
struct PickerRow {
  @Prop title: string
  @Prop selected: string
  @Prop items: SelectItem[]
  open: (list: SelectList) => void = () => {}

  private currentLabel(): string {
    return this.items.find((item: SelectItem) => item.id === this.selected)?.label || this.selected
  }

  build() {
    Column() {
      OptionRow({ label: this.currentLabel(), detail: this.title + ' · 搜索 ' + this.items.length + ' 个选项',
        tap: () => this.open({ title: this.title, selected: this.selected, items: this.items }) })
    }.settingsPanel()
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
  @Prop numeric: boolean = false
  update: (value: string) => void = () => {}

  build() {
    Column({ space: 8 }) {
      Text(this.label).fontSize(14).fontColor(ink).fontWeight(FontWeight.Medium)
      Row({ space: 8 }) {
        TextInput({ text: this.text, placeholder: this.hint }).layoutWeight(1).height(47)
          .fontColor(ink).fontSize(16).placeholderColor(soft).borderRadius(13)
          .backgroundColor('#FFFFFF').border({ width: 1, color: line }).padding({ left: 12, right: 12 })
          .type(this.secret ? InputType.Password : this.numeric ? InputType.NUMBER_DECIMAL : InputType.Normal)
          .enableAutoFill(false).accessibilityText(this.label)
          .maxLength(this.limit).onChange((v: string) => this.update(v))
        if (this.clearable && this.text.length > 0) {
          Button('清除').fontSize(14).fontColor(green).backgroundColor(mint).height(44)
            .accessibilityText('清除' + this.label + '，使用默认值').onClick(() => this.update(''))
        }
      }.width('100%')
    }.width('100%').alignItems(HorizontalAlign.Start)
  }
}
