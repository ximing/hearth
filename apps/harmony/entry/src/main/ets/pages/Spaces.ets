import { pasteboard } from '@kit.BasicServicesKit'
import { api, message } from '../core/Api'
import { Space, Conversation, when } from '../core/Model'
import { inviteCode, audience, canMove } from '../core/Policy'
import { Avatar, AvatarEditor } from '../components/Avatar'
import { action, link, heading, note, ink, green, mint, warm, danger, soft } from '../components/Style'

interface Edit { name: string; photo?: string | null; conversationIds?: string[] }
interface Code { code: string }
interface Invitation extends Code { expiresAt: string }
interface JoinInfo { name: string; inviterName: string }
interface Move { ids: string[]; spaceId: string | null }

@Component
export struct Spaces {
  @Prop spaces: Space[]
  @Prop currentId: string
  @Prop records: Conversation[]
  onSelect: (id: string) => void = () => {}
  onRefresh: () => void = () => {}
  setBack: (handler: () => boolean) => void = () => {}
  @State private panel: string = ''
  @State private space: Space | null = null
  @State private name: string = ''
  @State private photo: string | null | undefined = undefined
  @State private code: string = ''
  @State private invitation: Invitation | null = null
  @State private selection: string[] = []
  @State private destination: Space | null = null
  @State private busy: boolean = false
  @State private issue: string = ''
  private scroll: Scroller = new Scroller()
  private alive: boolean = true

  aboutToAppear(): void {
    this.setBack(() => {
      if (this.busy) return true
      if (!this.panel) return false
      if (['edit', 'in', 'out'].includes(this.panel)) this.open('manage', this.space)
      else this.open('')
      return true
    })
  }
  aboutToDisappear(): void { this.alive = false }

  private open(panel: string, space: Space | null = null): void {
    this.panel = panel
    this.space = space
    this.name = space?.name || ''
    this.code = ''
    this.issue = ''
    this.photo = undefined
    this.invitation = null
    this.selection = []
    this.destination = panel === 'in' ? space : null
    this.scroll.scrollEdge(Edge.Top)
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.issue = ''
    try { await operation() } catch (e) { this.issue = message(e as Object) }
    finally { this.busy = false }
  }

  private ask(title: string, content: string, accept: () => Promise<void>): void {
    if (!this.alive) return
    this.getUIContext().showAlertDialog({ title, message: content,
      primaryButton: { value: '取消', action: () => {} },
      secondaryButton: { value: '确认', action: () => { if (this.alive) this.run(accept) } }
    })
  }

  private route(): string { return '/api/spaces/' + this.space?.id }

  private async save(): Promise<void> {
    const create = this.panel === 'create'
    const body: Edit = { name: this.name.trim(), photo: this.photo }
    if (create) body.conversationIds = this.selection
    const result = await api<Space>(create ? '/api/spaces' : this.route(), create ? 'POST' : 'PATCH', body)
    this.open('manage', result)
    this.onRefresh()
  }

  private async preview(): Promise<void> {
    const body: Code = { code: inviteCode(this.code) }
    const info = await api<JoinInfo>('/api/spaces/preview', 'POST', body)
    this.ask('加入「' + info.name + '」？', '邀请人是「' + info.inviterName + '」。加入后可以回听已共享的对话。个人记录不会自动共享。', async () => {
      const space = await api<Space>('/api/spaces/join', 'POST', body)
      this.open('manage', space)
      this.onRefresh()
    })
  }

  private async invite(revoke: boolean): Promise<void> {
    if (revoke) {
      await api<Object>(this.route() + '/invite', 'DELETE')
      this.invitation = null
    } else {
      this.invitation = await api<Invitation>(this.route() + '/invite', 'POST')
    }
    if (this.space) this.space.inviteExpiresAt = this.invitation?.expiresAt ?? null
    this.onRefresh()
  }

  private async copy(): Promise<void> {
    if (!this.invitation) return
    const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, this.invitation.code)
    await pasteboard.getSystemPasteboard().setData(data)
    this.getUIContext().getPromptAction().showToast({ message: '邀请码已复制，请私下交给对方。' })
  }

  private move(): void {
    const count = this.selection.length
    const dest = this.destination
    const body: Move = { ids: this.selection, spaceId: dest?.id ?? null }
    this.ask('移动 ' + count + ' 条对话？', '原空间的对方将无法继续查看。' + audience(dest) +
      (dest ? '请确认所有参与者同意分享。' : ''), async () => {
      await api<Object>('/api/conversations/move', 'POST', body)
      this.open('manage', this.space)
      this.onRefresh()
    })
  }

  private eligibleRows(): Conversation[] {
    return this.records.filter((r: Conversation) => canMove(r) && (this.panel === 'create' ||
      (this.panel === 'in' ? r.spaceId !== this.space?.id : r.spaceId === this.space?.id)))
  }

  private toggle(id: string): void {
    if (this.selection.includes(id)) this.selection = this.selection.filter((s: string) => s !== id)
    else if (this.selection.length < 1000) this.selection = [...this.selection, id]
    else this.issue = '每次最多移动 1000 条对话。'
  }

  @Builder checklist() {
    note('只显示我发起且已上传的对话。默认不选中。')
    ForEach(this.eligibleRows(), (r: Conversation) => {
      Row({ space: 10 }) {
        Text(this.selection.includes(r.id) ? '✓' : '○').fontSize(22).fontColor(green)
        Column({ space: 5 }) {
          Text(r.title || '围炉时光').fontSize(16).fontColor(ink)
          Text(when(r.startedAt) + ' · ' + (r.spaceName || '个人空间')).fontSize(12).fontColor(soft)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%').padding(12).backgroundColor(this.selection.includes(r.id) ? mint : Color.White)
        .borderRadius(14).onClick(() => this.toggle(r.id))
    }, (r: Conversation) => r.id + r.updatedAt + r.spaceId)
    if (!this.eligibleRows().length) { note('暂无可移动的对话。') }
  }

  @Builder editor() {
    heading(this.panel === 'create' ? '创建共同空间' : '编辑共同空间')
    AvatarEditor({ name: this.name || '家', spaceId: this.space?.id || '', photoId: this.space?.photoId, photo: this.photo,
      onChange: (v: string | null) => { this.photo = v } })
    TextInput({ text: this.name, placeholder: '空间名称' }).height(48).maxLength(60).backgroundColor(Color.White)
      .onChange((v: string) => { this.name = v })
    if (this.panel === 'create') {
      note('也可选入已有对话。对方接受邀请后即可查看所选原声、逐字稿和总结。')
      this.checklist()
    }
    action(this.panel === 'create' ? '创建空间' : '保存', () => {
      if (this.selection.length) this.ask('共享 ' + this.selection.length + ' 条历史对话？',
        '移出后原空间将不可见。请确认所有参与者同意分享给日后加入新空间的人。', () => this.save())
      else this.run(() => this.save())
    }, this.name.trim().length > 0)
  }

  @Builder manage() {
    heading(this.space?.name || '')
    note(audience(this.space))
    if (this.currentId !== this.space?.id) {
      action('切换到这个空间', () => this.onSelect(this.space!.id))
    } else { note('已选为录音目的地', green) }
    if (this.space?.owner) {
      link('编辑名称和头像', () => this.open('edit', this.space))
      if (!this.space?.partnerName) {
        if (this.invitation) {
          Text(this.invitation.code.replace(/(.{4})(?=.)/g, '$1 ')).fontFamily('monospace').fontSize(19).fontColor(green)
          note('有效至 ' + when(this.invitation.expiresAt) + '，仅限使用一次。')
          link('复制邀请码', () => this.run(() => this.copy()))
        }
        if (this.space?.inviteExpiresAt) {
          link('重新生成邀请码', () => this.ask('替换邀请码？', '旧码将立即失效。', () => this.invite(false)))
          link('撤销邀请码', () => this.ask('撤销邀请码？', '对方将不能凭旧码加入。', () => this.invite(true)), warm)
        } else { action('生成 24 小时邀请码', () => this.run(() => this.invite(false)), true, true) }
      }
    }
    link('从其他空间移入', () => this.open('in', this.space))
    link('移出或转到其他空间', () => this.open('out', this.space))
    link(this.space?.owner ? '解散空间' : '退出空间', () => this.ask('关闭这个共同空间？',
      '双方失去访问权限，录音会退回各自个人空间。已签发的回听链接最多还能使用 5 分钟。', async () => {
        await api<Object>(this.route(), 'DELETE')
        this.open('')
        this.onRefresh()
      }), danger)
  }

  @Builder picker() {
    heading('选择录音空间')
    note('切换不会搬动已有对话。共同空间只连接两个账号，在场家人可以更多。')
    action((!this.currentId ? '✓  ' : '') + '个人空间 · 仅自己可见', () => this.onSelect(''), true, true)
    ForEach(this.spaces, (space: Space) => {
      Row({ space: 10 }) {
        Avatar({ name: space.name, photoId: space.photoId, spaceId: space.id })
        Column({ space: 4 }) {
          Text((this.currentId === space.id ? '✓ ' : '') + space.name).fontColor(ink).fontSize(16).fontWeight(FontWeight.Medium)
          Text(space.partnerName || '等待对方加入').fontColor(soft).fontSize(13)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start).onClick(() => this.onSelect(space.id))
        link('管理 ›', () => this.open('manage', space))
      }.padding(12).borderRadius(16).backgroundColor(Color.White).width('100%')
    }, (s: Space) => s.id + s.name + s.photoId + s.partnerName + s.inviteExpiresAt)
    action('创建空间', () => this.open('create'))
    link('输入邀请码', () => this.open('join'))
  }

  build() {
    Scroll(this.scroll) {
      Column({ space: 16 }) {
        if (this.panel === 'join') {
          heading('接受邀请')
          TextInput({ text: this.code, placeholder: '输入 16 位邀请码' }).maxLength(80).backgroundColor(Color.White)
            .height(50).onChange((v: string) => { this.code = v })
          action('核对邀请人', () => this.run(() => this.preview()), !!inviteCode(this.code))
        } else if (this.panel === 'manage') { this.manage() }
        else if (this.panel === 'create' || this.panel === 'edit') { this.editor() }
        else if (this.panel === 'in' || this.panel === 'out') {
          heading(this.panel === 'in' ? '移入对话' : '移出对话')
          if (this.panel === 'out') {
            note('移到 ' + (this.destination?.name || '个人空间'))
            link('个人空间', () => { this.destination = null })
            ForEach(this.spaces.filter((s: Space) => s.id !== this.space?.id), (s: Space) => {
              link(s.name, () => { this.destination = s })
            }, (s: Space) => s.id)
          }
          this.checklist()
          action('移动 ' + this.selection.length + ' 条对话', () => this.move(), this.selection.length > 0)
        } else { this.picker() }
        if (this.busy) { note('正在处理…') }
        if (this.issue) { note(this.issue, warm) }
      }.width('100%').padding(21).alignItems(HorizontalAlign.Start).enabled(!this.busy)
    }.align(Alignment.Top).height('100%').width('100%')
  }
}
