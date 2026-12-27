import { pasteboard } from '@kit.BasicServicesKit'
import { api, message } from '../core/Api'
import { Space, Conversation, when } from '../core/Model'
import { inviteCode, audience, canMove } from '../core/Policy'
import { activeInvitation, moveChoices, validDestination } from '../core/SpaceState'
import { Avatar, AvatarEditor } from '../components/Avatar'
import { DialogScope } from '../components/Dialog'
import { action, link, heading, note, ink, green, mint, warm, danger, soft, rule } from '../components/Style'

const MAX_MOVE_SELECTION = 1000
const MAX_TIMEOUT_MS = 2147483647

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
  onSpacesPoll?: () => void
  onSpaceRemoved?: (removedId: string) => void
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
  private dialogs: DialogScope = new DialogScope()
  private alive: boolean = true
  private poll: number = -1
  private expiry: number = -1
  private page: number = 0

  aboutToAppear(): void {
    this.alive = true
    this.poll = setInterval(() => {
      if (this.expires) this.pollSpaces()
    }, 12000)
    setTimeout(() => this.pollSpaces(), 0)
    this.setBack(() => {
      if (this.dialogs.isOpen()) {
        this.dialogs.dismiss()
        return true
      }
      if (this.busy) return true
      if (!this.panel) return false
      if (['edit', 'in', 'out'].includes(this.panel)) this.open('manage', this.space)
      else this.open('')
      return true
    })
  }

  aboutToDisappear(): void {
    this.alive = false
    this.dialogs.dismiss()
    clearInterval(this.poll)
    clearTimeout(this.expiry)
  }

  private pollSpaces(): void {
    if (!this.alive || !this.active || this.busy || this.syncing) return
    if (this.onSpacesPoll) this.onSpacesPoll()
    else this.onRefresh()
  }

  private refresh(): void {
    if (this.alive && this.active && !this.busy && !this.syncing) this.onPoll()
  }

  private focusChanged(): void {
    if (!this.active || !this.expires) return
    const target = Date.parse(this.expires)
    if (!Number.isFinite(target) || target <= Date.now()) {
      this.setExpiry('')
      this.pollSpaces()
    } else {
      this.scheduleExpiry(this.expires)
    }
  }

  private scheduleExpiry(expires: string): void {
    clearTimeout(this.expiry)
    this.expiry = -1
    if (!this.alive || !expires || this.expires !== expires) return
    const target = Date.parse(expires)
    if (!Number.isFinite(target)) {
      this.expires = ''
      this.invitation = null
      return
    }
    const delay = target - Date.now()
    if (delay <= 0) {
      this.expires = ''
      this.invitation = null
      this.pollSpaces()
      return
    }
    if (delay > MAX_TIMEOUT_MS) {
      this.expiry = setTimeout(() => {
        if (!this.alive || this.expires !== expires) return
        this.scheduleExpiry(expires)
      }, MAX_TIMEOUT_MS)
      return
    }
    this.expiry = setTimeout(() => {
      if (!this.alive || this.expires !== expires) return
      this.setExpiry('')
      this.pollSpaces()
    }, delay)
  }

  private setExpiry(expires: string): void {
    clearTimeout(this.expiry)
    this.expiry = -1
    if (!this.alive) return
    if (expires) {
      const target = Date.parse(expires)
      if (!Number.isFinite(target) || target <= Date.now()) {
        this.expires = ''
        this.invitation = null
        return
      }
    }
    this.expires = expires
    if (this.invitation?.expiresAt !== expires) this.invitation = null
    if (expires) this.scheduleExpiry(expires)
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
    this.dialogs.dismiss()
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
    const seq = this.page
    this.busy = true
    this.issue = ''
    try {
      await operation()
    } catch (e) {
      if (this.alive && seq === this.page) this.issue = message(e as Object)
    } finally {
      if (this.alive) this.busy = false
    }
  }

  private ask(
    title: string,
    content: string,
    accept: () => Promise<void>,
    destructive: boolean = false,
    confirmLabel: string = '确认'
  ): void {
    if (!this.alive) return
    const page = this.page
    this.dialogs.show(this.getUIContext(), {
      title,
      message: content,
      cancelLabel: '取消',
      confirmLabel,
      destructive,
      onConfirm: () => {
        if (this.alive && page === this.page) this.run(accept)
      }
    })
  }

  private route(): string { return '/api/spaces/' + this.space?.id }

  private async save(): Promise<void> {
    const seq = this.page
    const create = this.panel === 'create'
    const body: Edit = { name: this.name.trim(), photo: this.photo }
    if (create) body.conversationIds = this.selection
    const result = await api<Space>(create ? '/api/spaces' : this.route(), create ? 'POST' : 'PATCH', body)
    if (!this.alive || seq !== this.page) return
    this.open('manage', result)
    this.onRefresh()
  }

  private async preview(): Promise<void> {
    const seq = this.page
    const body: Code = { code: inviteCode(this.code) }
    const info = await api<JoinInfo>('/api/spaces/preview', 'POST', body)
    if (!this.alive || seq !== this.page) return
    this.ask(
      '加入「' + info.name + '」？',
      '邀请人是「' + info.inviterName + '」。加入后可以回听已共享的对话。个人记录不会自动共享。',
      async () => {
        const joinSeq = this.page
        const space = await api<Space>('/api/spaces/join', 'POST', body)
        if (!this.alive || joinSeq !== this.page) return
        this.open('manage', space)
        this.onRefresh()
      },
      false,
      '加入空间'
    )
  }

  private async invite(revoke: boolean): Promise<void> {
    const seq = this.page
    const path = this.route() + '/invite'
    if (revoke) {
      await api<Object>(path, 'DELETE')
      if (!this.alive || seq !== this.page) return
      this.invitation = null
    } else {
      const result = await api<Invitation>(path, 'POST')
      if (!this.alive || seq !== this.page) return
      this.invitation = result
    }
    this.setExpiry(this.invitation?.expiresAt ?? '')
    if (this.onSpacesPoll) this.onSpacesPoll()
    else this.onRefresh()
  }

  private async copy(): Promise<void> {
    const seq = this.page
    const target = Date.parse(this.expires)
    if (!this.invitation || !Number.isFinite(target) || target <= Date.now()) return
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, this.invitation.code)
      await pasteboard.getSystemPasteboard().setData(data)
    } catch {
      if (this.alive && seq === this.page) this.issue = '复制失败，请手动输入邀请码。'
      return
    }
    if (!this.alive || seq !== this.page) return
    try {
      this.getUIContext().getPromptAction().showToast({ message: '邀请码已复制，请私下交给对方。' })
    } catch { this.issue = '邀请码已复制，请私下交给对方。' }
  }

  private canMoveOut(): boolean {
    return validDestination(this.space, this.destination, this.spaces)
  }

  private move(): void {
    const dest = this.destination
    const targetSpace = this.space
    const body: Move = { ids: this.selection.slice(), spaceId: dest?.id ?? null }
    this.ask(
      '移到「' + (dest?.name || '个人空间') + '」？',
      '将移动 ' + body.ids.length + ' 条对话，原空间的对方将无法继续查看。' + audience(dest) +
        (dest ? '请确认所有参与者同意分享。' : ''),
      async () => {
        const seq = this.page
        if ((dest && !validDestination(null, dest, this.spaces)) ||
          (this.panel === 'out' && !this.canMoveOut()) ||
          body.ids.some((id: string) => !this.selection.includes(id))) {
          if (this.alive && seq === this.page) this.issue = '对话或目标空间已变化，请重新核对。'
          return
        }
        await api<Object>('/api/conversations/move', 'POST', body)
        if (!this.alive || seq !== this.page) return
        this.open('manage', targetSpace)
        this.onRefresh()
      },
      false,
      '确认移动'
    )
  }

  private eligibleRows(): Conversation[] {
    return moveChoices(this.records.filter(canMove), this.space, this.panel)
  }

  private notifyToast(text: string): void {
    try {
      if (this.alive) this.getUIContext().getPromptAction().showToast({ message: text })
    } catch {}
  }

  private toggle(id: string): void {
    if (this.selection.includes(id)) {
      this.selection = this.selection.filter((s: string) => s !== id)
      if (this.issue === '每次最多移动 1000 条对话。') this.issue = ''
    } else if (this.selection.length < MAX_MOVE_SELECTION) {
      this.selection = [...this.selection, id]
      if (this.selection.length === MAX_MOVE_SELECTION) {
        this.notifyToast('已选满单次上限 1000 条对话。')
      }
    } else {
      this.issue = '每次最多移动 1000 条对话。'
      this.notifyToast('每次最多移动 1000 条对话。')
    }
  }

  private removeCurrentSpace(): void {
    if (!this.space) return
    const targetId = this.space.id
    const isOwner = this.space.owner
    this.ask(
      isOwner ? '解散这个共同空间？' : '退出这个共同空间？',
      '双方失去访问权限，录音会退回各自个人空间。已签发的回听链接最多还能使用 5 分钟。',
      async () => {
        const seq = this.page
        await api<Object>('/api/spaces/' + targetId, 'DELETE')
        if (!this.alive || seq !== this.page) return
        this.open('')
        if (this.onSpaceRemoved) this.onSpaceRemoved(targetId)
        else this.onRefresh()
      },
      true,
      isOwner ? '解散空间' : '退出空间'
    )
  }

  @Builder destinationOption(title: string, subtitle: string, selected: boolean, tap: () => void) {
    Row({ space: 10 }) {
      Text(selected ? '✓' : '○').fontSize(18).fontColor(selected ? green : soft)
      Column({ space: 2 }) {
        Text(title).fontSize(15).fontColor(selected ? green : ink)
          .fontWeight(selected ? FontWeight.Medium : FontWeight.Normal)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(subtitle).fontSize(12).fontColor(selected ? green : soft)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .padding(12)
    .borderRadius(14)
    .backgroundColor(selected ? mint : Color.White)
    .border({ width: 1, color: selected ? green : rule })
    .accessibilityText((selected ? '已选目标，' : '可选目标，') + title + '，' + subtitle)
    .onClick(tap)
  }

  @Builder checklist() {
    note('已选 ' + this.selection.length + ' / ' + MAX_MOVE_SELECTION + ' 条 · 只显示我发起且已上传的对话。')
    if (this.selection.length >= MAX_MOVE_SELECTION) {
      note('已达单次移动上限（' + MAX_MOVE_SELECTION + ' 条），取消部分勾选后可继续选择。', warm)
    }
    ForEach(this.eligibleRows(), (r: Conversation) => {
      Row({ space: 10 }) {
        Text(this.selection.includes(r.id) ? '✓' : '○').fontSize(22).fontColor(green)
        Column({ space: 5 }) {
          Text(r.title || '围炉时光').fontSize(16).fontColor(ink)
          Text(when(r.startedAt) + ' · ' + (r.spaceName || '个人空间')).fontSize(12).fontColor(soft)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%').padding(12).backgroundColor(this.selection.includes(r.id) ? mint : Color.White)
        .borderRadius(14)
        .opacity(!this.selection.includes(r.id) && this.selection.length >= MAX_MOVE_SELECTION ? 0.45 : 1)
        .accessibilityText((this.selection.includes(r.id) ? '已选中' : '未选中') +
          '，' + (r.title || '围炉时光') + '，' + (r.spaceName || '个人空间') + '，' + when(r.startedAt))
        .onClick(() => this.toggle(r.id))
    }, (r: Conversation) => r.id + '|' + r.updatedAt + '|' + (r.spaceId || '') + '|' +
      (this.selection.includes(r.id) ? '1' : '0') + '|' + (this.selection.length >= MAX_MOVE_SELECTION ? '1' : '0'))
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
        '移出后原空间将不可见。请确认所有参与者同意分享给日后加入新空间的人。', () => this.save(), false, '创建并共享')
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
        link(this.syncing ? '正在刷新…' : '刷新状态', () => this.pollSpaces())
        link('重新生成', () => this.ask('替换邀请码？', '旧码将立即失效。请仅邀请所有参与者同意分享的人。', () => this.invite(false), false, '重新生成'))
        link('撤销邀请', () => this.ask('撤销邀请码？', '对方将不能凭旧码加入。', () => this.invite(true), true, '撤销邀请'), warm)
      }
    } else {
      action('生成 24 小时邀请码', () => this.ask('生成一次性邀请？',
        '对方加入后可以回听全部原声、查看逐字稿和总结。请先确认所有参与者都同意分享。', () => this.invite(false), false, '生成邀请码'), !this.syncing, true)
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
      link(this.space.owner ? '解散空间' : '退出空间', () => this.removeCurrentSpace(), danger)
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
    }, (s: Space) => s.id + '|' + s.name + '|' + (s.photoId || '') + '|' + (s.partnerName || '') + '|' +
      (s.inviteExpiresAt || '') + '|' + (this.currentId === s.id ? '1' : '0'))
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
            Column({ space: 8 }) {
              if (this.space) {
                this.destinationOption('个人空间', '仅自己可见', this.destination === null, () => { this.destination = null })
              }
              ForEach(this.spaces.filter((s: Space) => s.id !== this.space?.id), (s: Space) => {
                this.destinationOption(
                  s.name,
                  s.partnerName ? '与' + s.partnerName + '共享' : '等待对方加入',
                  this.destination?.id === s.id,
                  () => { this.destination = s }
                )
              }, (s: Space) => s.id + '|' + s.name + '|' + (s.partnerName || '') + '|' + (this.destination?.id === s.id ? '1' : '0'))
            }.width('100%')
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
