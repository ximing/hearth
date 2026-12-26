import { pasteboard } from '@kit.BasicServicesKit'
import { api, message } from '../core/Api'
import { Space, Conversation, when } from '../core/Model'
import { inviteCode, audience, canMove } from '../core/Policy'
import { activeInvitation, moveChoices, validDestination } from '../core/SpaceState'
import { Avatar, AvatarEditor } from '../components/Avatar'
import { action, link, heading, note, ink, green, mint, warm, danger, soft } from '../components/Style'

interface Edit { name: string; photo?: string | null; conversationIds?: string[] }
interface Code { code: string }
interface Invitation extends Code { expiresAt: string }
interface JoinInfo { name: string; inviterName: string }
interface Move { ids: string[]; spaceId: string | null }

@Component
export struct Spaces {
  @StorageProp('hearth.active') @Watch('focusChanged') active: boolean = true
  @Prop @Watch('spacesChanged') spaces: Space[]
  @Prop spaceIssue: string = ''
  @Prop syncing: boolean = false
  @Prop currentId: string
  @Prop @Watch('recordsChanged') records: Conversation[]
  onPoll: () => void = () => {}
  onSelect: (id: string) => void = () => {}
  onRefresh: () => void = () => {}
  setBack: (handler: () => boolean) => void = () => {}
  @State private panel: string = ''
  @State private space: Space | null = null
  @State private name: string = ''
  @State private photo: string | null | undefined = undefined
  @State private code: string = ''
  @State private invitation: Invitation | null = null
  @State private expires: string = ''
  @State private selection: string[] = []
  @State private destination: Space | null = null
  @State private busy: boolean = false
  @State private issue: string = ''
  private scroll: Scroller = new Scroller()
  private alive: boolean = true
  private poll: number = -1
  private expiry: number = -1
  private page: number = 0

  aboutToAppear(): void {
    this.alive = true
    this.poll = setInterval(() => {
      if (this.expires) this.refresh()
    }, 12000)
    setTimeout(() => this.refresh(), 0)
    this.setBack(() => {
      if (this.busy) return true
      if (!this.panel) return false
      if (['edit', 'in', 'out'].includes(this.panel)) this.open('manage', this.space)
      else this.open('')
      return true
    })
  }
  aboutToDisappear(): void {
    this.alive = false
    clearInterval(this.poll)
    clearTimeout(this.expiry)
  }

  private refresh(): void {
    if (this.alive && this.active && !this.busy && !this.syncing) this.onPoll()
  }

  private focusChanged(): void {
    if (this.active && this.expires && Date.parse(this.expires) <= Date.now()) this.setExpiry('')
  }

  private setExpiry(expires: string): void {
    clearTimeout(this.expiry)
    if (!this.alive) return
    this.expires = expires
    if (this.invitation?.expiresAt !== expires) this.invitation = null
    if (expires) {
      this.expiry = setTimeout(() => {
        this.setExpiry('')
        this.refresh()
      }, Math.max(0, Date.parse(expires) - Date.now()))
    }
  }

  private spacesChanged(): void {
    if (this.space) {
      const id = this.space.id
      const fresh = this.spaces.find((s: Space) => s.id === id)
      if (!fresh) {
        this.open('')
        this.issue = '暂时无法确认原空间，请刷新后重试。'
        return
      }
      this.space = fresh
      if (this.panel === 'manage') this.setExpiry(activeInvitation(fresh, Date.now()))
      if (this.panel === 'in') this.destination = fresh
    }
    if (this.panel === 'out' && this.destination && !this.canMoveOut()) {
      this.destination = null
      this.issue = '目标空间已变化，请重新选择。'
    }
  }

  private recordsChanged(): void {
    if (!this.selection.length) return
    const ids = new Set(this.eligibleRows().map((r: Conversation) => r.id))
    this.selection = this.selection.filter((id: string) => ids.has(id))
  }

  private open(panel: string, space: Space | null = null): void {
    if (!this.alive) return
    this.page++
    this.panel = panel
    this.space = space
    this.name = space?.name || ''
    this.code = ''
    this.issue = ''
    this.photo = undefined
    this.invitation = null
    this.setExpiry(panel === 'manage' ? activeInvitation(space, Date.now()) : '')
    this.selection = []
    this.destination = panel === 'in' ? space : null
    this.scroll.scrollEdge(Edge.Top)
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (!this.alive || !this.active || this.busy) return
    this.busy = true
    this.issue = ''
    try { await operation() } catch (e) { this.issue = message(e as Object) }
    finally { this.busy = false }
  }

  private ask(title: string, content: string, accept: () => Promise<void>): void {
    if (!this.alive) return
    const page = this.page
    this.getUIContext().showAlertDialog({ title, message: content,
      primaryButton: { value: '取消', action: () => {} },
      secondaryButton: { value: '确认', action: () => { if (page === this.page) this.run(accept) } }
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
    this.setExpiry(this.invitation?.expiresAt ?? '')
    this.onRefresh()
  }

  private async copy(): Promise<void> {
    if (!this.invitation || Date.parse(this.expires) <= Date.now()) return
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, this.invitation.code)
      await pasteboard.getSystemPasteboard().setData(data)
    } catch {
      this.issue = '复制失败，请手动输入邀请码。'
      return
    }
    try {
      if (this.alive) this.getUIContext().getPromptAction().showToast({ message: '邀请码已复制，请私下交给对方。' })
    } catch { this.issue = '邀请码已复制，请私下交给对方。' }
  }

  private canMoveOut(): boolean {
    return validDestination(this.space, this.destination, this.spaces)
  }

  private move(): void {
    const dest = this.destination
    const body: Move = { ids: this.selection, spaceId: dest?.id ?? null }
    this.ask('移到「' + (dest?.name || '个人空间') + '」？',
      '将移动 ' + body.ids.length + ' 条对话，原空间的对方将无法继续查看。' + audience(dest) +
      (dest ? '请确认所有参与者同意分享。' : ''), async () => {
      if ((dest && !validDestination(null, dest, this.spaces)) ||
        (this.panel === 'out' && !this.canMoveOut()) ||
        body.ids.some((id: string) => !this.selection.includes(id))) {
        this.issue = '对话或目标空间已变化，请重新核对。'
        return
      }
      await api<Object>('/api/conversations/move', 'POST', body)
      this.open('manage', this.space)
      this.onRefresh()
    })
  }

  private eligibleRows(): Conversation[] {
    return moveChoices(this.records.filter(canMove), this.space, this.panel)
  }

  private toggle(id: string): void {
    if (this.selection.includes(id)) this.selection = this.selection.filter((s: string) => s !== id)
    else if (this.selection.length < 1000) this.selection = [...this.selection, id]
    else this.issue = '每次最多移动 1000 条对话。'
  }

  @Builder checklist() {
    note('已选 ' + this.selection.length + ' 条 · 只显示我发起且已上传的对话。')
    ForEach(this.eligibleRows(), (r: Conversation) => {
      Row({ space: 10 }) {
        Text(this.selection.includes(r.id) ? '✓' : '○').fontSize(22).fontColor(green)
        Column({ space: 5 }) {
          Text(r.title || '围炉时光').fontSize(16).fontColor(ink)
          Text(when(r.startedAt) + ' · ' + (r.spaceName || '个人空间')).fontSize(12).fontColor(soft)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%').padding(12).backgroundColor(this.selection.includes(r.id) ? mint : Color.White)
        .borderRadius(14).accessibilityText((this.selection.includes(r.id) ? '已选中' : '未选中') +
          '，' + (r.title || '围炉时光') + '，' + (r.spaceName || '个人空间') + '，' + when(r.startedAt))
        .onClick(() => this.toggle(r.id))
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

  @Builder invitePanel() {
    Text(this.expires ? '等待对方加入' : '邀请一位家人').fontColor(ink).fontSize(17).fontWeight(FontWeight.Medium)
    note('请只把邀请码交给信任的人。对方加入后可以回听这个空间的全部原声、查看逐字稿和总结。')
    if (this.expires) {
      if (this.invitation) {
        Text(this.invitation.code.replace(/(.{4})(?=.)/g, '$1 ')).fontFamily('monospace').fontSize(19).fontColor(green)
          .accessibilityText('共同空间邀请码 ' + this.invitation.code.split('').join(' '))
        link('复制邀请码', () => this.run(() => this.copy()))
      } else {
        note('邀请码仅在生成时显示。忘记时可重新生成。')
      }
      note('有效至 ' + when(this.expires) + '，仅限使用一次。')
      Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
        link(this.syncing ? '正在刷新…' : '刷新状态', () => this.refresh())
        link('重新生成', () => this.ask('替换邀请码？', '旧码将立即失效。请仅邀请所有参与者同意分享的人。', () => this.invite(false)))
        link('撤销邀请', () => this.ask('撤销邀请码？', '对方将不能凭旧码加入。', () => this.invite(true)), warm)
      }
    } else {
      action('生成 24 小时邀请码', () => this.ask('生成一次性邀请？',
        '对方加入后可以回听全部原声、查看逐字稿和总结。请先确认所有参与者都同意分享。', () => this.invite(false)), !this.syncing, true)
    }
  }

  @Builder manage() {
    Column({ space: 12 }) {
      Row({ space: 12 }) {
        Avatar({ name: this.space?.name || '私', photoId: this.space?.photoId, spaceId: this.space?.id || '', diameter: 50 })
        Column({ space: 4 }) {
          heading(this.space?.name || '个人空间')
          note(this.space ? (this.space.partnerName ? '与「' + this.space.partnerName + '」共享' : '暂时只有自己') : '仅自己可见')
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%')
      if (this.space?.partnerName) { note('对方可回听原声、查看逐字稿和总结。') }
      if (this.currentId !== (this.space?.id ?? '')) {
        action('切换到这个空间', () => this.onSelect(this.space?.id ?? ''), !this.syncing)
      } else { note('✓ 已选为录音目的地', green) }
      if (this.space?.owner) {
        link('编辑名称和头像', () => this.open('edit', this.space))
      }
    }.padding(16).borderRadius(18).backgroundColor(Color.White).width('100%').alignItems(HorizontalAlign.Start)
    if (this.space?.owner && !this.space.partnerName) {
      Column({ space: 10 }) {
        this.invitePanel()
      }.padding(16).borderRadius(18).backgroundColor(Color.White).width('100%').alignItems(HorizontalAlign.Start)
    }
    Column({ space: 10 }) {
      Text('我发起的对话 · ' + this.eligibleRows().length + ' 条').fontColor(ink).fontSize(17).fontWeight(FontWeight.Medium)
      note(this.space ? '移出后，对方无法继续查看这些对话。' : '可以一次收回多个共同空间里自己发起的对话。')
      action('从其他空间移入', () => this.open('in', this.space), true, true)
      if (this.eligibleRows().length && (this.space || this.spaces.length)) {
        action('移出或转到其他空间', () => this.open('out', this.space), true, true)
      }
    }.padding(16).borderRadius(18).backgroundColor(Color.White).width('100%').alignItems(HorizontalAlign.Start)
    if (this.space) {
      link(this.space.owner ? '解散空间' : '退出空间', () => this.ask('关闭这个共同空间？',
        '双方失去访问权限，录音会退回各自个人空间。已签发的回听链接最多还能使用 5 分钟。', async () => {
          await api<Object>(this.route(), 'DELETE')
          this.open('')
          this.onRefresh()
        }), danger)
    }
  }

  @Builder picker() {
    heading('选择录音空间')
    note('切换不会搬动已有对话。共同空间只连接两个账号，在场家人可以更多。')
    Row({ space: 10 }) {
      Avatar({ name: '私' })
      Column({ space: 4 }) {
        Text((!this.currentId ? '✓  ' : '') + '个人空间').fontColor(ink).fontSize(16).fontWeight(FontWeight.Medium)
        Text('仅自己可见').fontColor(soft).fontSize(13)
      }.layoutWeight(1).alignItems(HorizontalAlign.Start).enabled(!this.syncing).onClick(() => this.onSelect(''))
      link('管理 ›', () => this.open('manage'))
    }.padding(12).borderRadius(16).backgroundColor(Color.White).width('100%')
    ForEach(this.spaces, (space: Space) => {
      Row({ space: 10 }) {
        Avatar({ name: space.name, photoId: space.photoId, spaceId: space.id })
        Column({ space: 4 }) {
          Text((this.currentId === space.id ? '✓ ' : '') + space.name).fontColor(ink).fontSize(16).fontWeight(FontWeight.Medium)
          Text(space.partnerName || '等待对方加入').fontColor(soft).fontSize(13)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start).enabled(!this.syncing).onClick(() => this.onSelect(space.id))
        link('管理 ›', () => this.open('manage', space))
      }.padding(12).borderRadius(16).backgroundColor(Color.White).width('100%')
    }, (s: Space) => s.id + s.name + s.photoId + s.partnerName + s.inviteExpiresAt)
    action('创建空间', () => this.open('create'))
    link('输入邀请码', () => this.open('join'))
    if (!this.spaceIssue) { link(this.syncing ? '正在刷新…' : '刷新空间', () => this.refresh()) }
  }

  build() {
    Scroll(this.scroll) {
      Column({ space: 16 }) {
        if (this.spaceIssue) {
          note(this.spaceIssue, warm)
          link(this.syncing ? '正在刷新…' : '刷新空间', () => this.refresh())
        }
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
            note(this.canMoveOut() ? '移到「' + (this.destination?.name || '个人空间') + '」' : '请选择目标空间')
            if (this.space) { link('个人空间', () => { this.destination = null }) }
            ForEach(this.spaces.filter((s: Space) => s.id !== this.space?.id), (s: Space) => {
              link(s.name + ' · ' + (s.partnerName || '等待加入'), () => { this.destination = s })
            }, (s: Space) => s.id + s.name + s.partnerName)
          }
          this.checklist()
          action('移动 ' + this.selection.length + ' 条对话', () => this.move(), this.selection.length > 0 &&
            (this.panel === 'in' || this.canMoveOut()))
        } else { this.picker() }
        if (this.busy) { note('正在处理…') }
        if (this.issue) { note(this.issue, warm) }
      }.width('100%').padding(21).alignItems(HorizontalAlign.Start).enabled(!this.busy)
    }.align(Alignment.Top).height('100%').width('100%')
  }
}
