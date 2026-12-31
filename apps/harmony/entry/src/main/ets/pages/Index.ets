import { common } from '@kit.AbilityKit'
import { cancelLogin, exchange, login, logout, message, pendingLogin, RequestError, restore } from '../core/Api'
import { User } from '../core/Model'
import { Fold, Columns, returnCode, loginDigits, completePin } from '../core/Policy'
import { Notice, Registration, titleFor } from '../components/Notice'
import { accepted, remember } from '../core/Privacy'
import { Home } from './Home'
import { action, backButton, link, note, green, paper, ink, warm, rule } from '../components/Style'

@Entry
@Component
struct Index {
  @StorageLink('hearth.link') @Watch('consume') callback: string = ''
  @StorageProp('hearth.fold') fold: Fold = new Fold()
  @State private page: string = ''
  @State private consent: boolean = false
  private from: string = ''
  private initialized: boolean = false
  private reader: Scroller = new Scroller()
  @State user: User | null = null
  @State pin: string = ''
  @State pending: boolean = false
  @State busy: boolean = false
  @State warning: string = ''
  @State available: number = 360
  @State tall: number = 760
  private back: () => boolean = () => false

  aboutToAppear(): void {
    try {
      this.getUIContext().getFont().registerFont({ familyName: 'HearthSerif', familySrc: $rawfile('HearthSerif.otf') })
    } catch {}
    try {
      this.consent = accepted(this.getUIContext().getHostContext() as common.UIAbilityContext)
      if (this.consent) {
        this.resume()
      } else {
        this.initialized = true
        this.consume()
      }
    } catch (e) { this.warning = message(e as Object) }
  }

  private resume(): void {
    try {
      this.user = restore()
      this.pending = !this.user && pendingLogin()
      this.initialized = true
      this.consume()
    } catch (e) { this.warning = message(e as Object) }
  }

  private read(page: string): void {
    if (this.busy) return
    this.from = this.page
    this.page = page
    if (this.from) this.reader.scrollTo({ xOffset: 0, yOffset: 0, animation: false })
  }

  private dismiss(): void {
    if (this.busy) return
    this.page = this.from
    this.from = ''
    if (this.page) this.reader.scrollTo({ xOffset: 0, yOffset: 0, animation: false })
  }

  private async accept(): Promise<void> {
    if (this.busy || this.page !== 'consent') return
    this.busy = true
    try {
      await remember(this.getUIContext().getHostContext() as common.UIAbilityContext, true)
      this.consent = true
      this.page = ''
      this.from = ''
      this.warning = ''
    } catch {
      this.warning = '无法保存隐私选择，请检查存储后重试。'
      return
    } finally { this.busy = false }
    this.resume()
    if (!this.user && !this.pending) this.authorize('')
  }

  onBackPress(): boolean {
    if (this.page) { this.dismiss(); return true }
    if (this.user) return this.back()
    return false
  }

  private cancel(): void {
    if (this.busy) return
    try { cancelLogin() } catch (e) { this.warning = message(e as Object); return }
    this.pin = ''
    this.pending = false
    this.warning = ''
  }

  private enterPin(value: string): void {
    if (!this.pending || this.busy) return
    this.pin = loginDigits(value)
    this.warning = ''
    if (completePin(this.pin)) this.authorize(this.pin)
  }

  private consume(): void {
    if (!this.callback || this.busy || !this.initialized) return
    if (this.user || !this.consent) {
      this.callback = ''
      return
    }
    if (!this.pending) return
    const raw = this.callback
    this.callback = ''
    const code = returnCode(raw)
    if (code) this.authorize(code)
    else { this.cancel(); this.warning = '登录未完成，请重新授权。' }
  }

  private async authorize(code: string): Promise<void> {
    if (this.busy) return
    if (!this.consent) {
      this.read('consent')
      return
    }
    this.busy = true
    this.warning = ''
    try {
      if (!code) {
        this.callback = ''
        await login(this.getUIContext().getHostContext() as common.UIAbilityContext)
        this.pending = true
      } else {
        this.user = await exchange(code)
        this.page = ''
        this.from = ''
        this.pending = false
        this.pin = ''
      }
    } catch (e) {
      if (code) {
        this.warning = e instanceof RequestError && e.status !== 401
          ? e.message
          : '登录码无效、已过期或无法连接，请重新登录。'
      } else {
        this.warning = e instanceof RequestError ? e.message : '无法打开登录页，请检查浏览器后重试。'
      }
    } finally {
      this.busy = false
      this.consume()
    }
  }

  private privacyExit(closed: boolean, clean: boolean): void {
    try {
      try { cancelLogin() } catch {}
      logout(closed)
    } catch (e) {
      this.getUIContext().getPromptAction().showToast({ message: message(e as Object) })
    } finally {
      this.user = null
      this.consent = false
      this.pin = ''
      this.pending = false
      this.busy = false
      this.callback = ''
      this.page = ''
      this.from = ''
      this.back = () => false
      this.warning = closed ? (clean ? '围炉账号已注销。' : '围炉账号已注销。本机可能有残留文件，请在系统设置中清除应用数据。') :
        '已撤回同意并退出本机。未上传的原声仍保留在本机。'
    }
  }

  private exit(expired: boolean): void {
    try {
      logout(expired)
    } catch (e) {
      this.getUIContext().getPromptAction().showToast({ message: message(e as Object) })
    } finally {
      this.user = null
      this.back = () => false
      this.warning = expired ? '登录已过期，请重新登录。未上传的录音保留在本机。' : ''
    }
  }

  private columns(): Columns { return new Columns(this.available, this.fold, this.tall) }

  private left(): number {
    const cols = this.columns()
    return cols.stacked || cols.gap > 1 || cols.extra > 0 ? cols.list : this.available >= 680 ? Math.round(this.available * 0.49) : 0
  }

  @Builder cover() {
    Image($r('app.media.login')).objectFit(ImageFit.Cover).width('100%')
      .height(this.columns().stacked ? this.left() - 42 : Math.max(130, Math.min(this.tall * (this.left() ? 0.72 : 0.38), this.left() ? 510 : 360)))
      .borderRadius({ topLeft: 220, topRight: 220, bottomLeft: 14, bottomRight: 14 }).clip(true)
  }

  @Builder links() {
    Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Center }) {
      link('隐私政策', () => this.read('privacy'))
      link('用户协议', () => this.read('terms'))
      if (!this.page) { link('帮助与反馈', () => this.read('support')) }
    }.width('100%')
  }

  @Builder documentView() {
    Column() {
      Stack({ alignContent: Alignment.Start }) {
        Text(titleFor(this.page)).fontSize(17).fontWeight(FontWeight.Medium).fontColor(ink)
          .maxLines(1).textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.Center).width('100%').padding({ left: 72, right: 72 })
        backButton(() => this.dismiss())
      }.height(48).width('100%').padding({ left: 8, right: 8 }).backgroundColor(paper)
      Divider().color(rule)
      Scroll(this.reader) {
        Column({ space: 19 }) {
          Notice({ page: this.page })
          if (this.page === 'consent') {
            this.links()
            if (this.warning) { note(this.warning, warm) }
            action('同意协议与隐私政策并继续', () => this.accept(), !this.busy)
            action('暂不同意', () => this.dismiss(), !this.busy, true)
          } else if (this.page === 'intro') {
            action('返回首页', () => this.dismiss())
          }
        }.width('100%').constraintSize({ maxWidth: 600 }).padding({ left: 22, right: 22, top: 12, bottom: 32 })
      }.width('100%').layoutWeight(1).align(Alignment.Top).scrollBar(BarState.Auto)
    }.width('100%').height('100%').backgroundColor(paper)
  }

  @Builder welcome() {
    Flex({ direction: this.columns().stacked ? FlexDirection.Column : FlexDirection.Row, alignItems: ItemAlign.Center }) {
      if (this.left() > 0) {
        Column() {
          Column() { this.cover() }.constraintSize({ maxWidth: 450 }).width('100%')
        }.width(this.columns().stacked ? '100%' : this.left())
          .height(this.columns().stacked ? this.left() : '100%').padding(20).flexShrink(0).justifyContent(FlexAlign.Center)
        Column().width(this.columns().stacked ? '100%' : this.columns().gap)
          .height(this.columns().stacked ? this.columns().gap : '100%').flexShrink(0)
      }
      Scroll() {
        Column({ space: 21 }) {
          Row({ space: 9 }) {
            Image($r('app.media.mark')).width(36).height(36)
            Text('围炉').fontSize(29).letterSpacing(3).fontFamily('HearthSerif').fontColor(ink)
          }
          if (!this.left() && !this.pending) { this.cover() }
          Column({ space: 8 }) {
            Text(this.pending ? '等待浏览器登录' : '留一点时间给彼此').fontSize(26).fontColor(ink)
              .fontFamily('HearthSerif').fontWeight(FontWeight.Bold).textAlign(TextAlign.Center)
            note(this.pending ? '浏览器登录后点「回到围炉」。若无法跳转，可在 90 秒内输入页面上的 8 位登录码。' : '先静心十分钟，再听听彼此的心里话。')
          }
          if (this.warning) { note(this.warning, warm) }
          if (this.pending) {
            TextInput({ text: this.pin, placeholder: '8 位登录码' }).type(InputType.Number).maxLength(8).enabled(!this.busy)
              .textAlign(TextAlign.Center).height(56).fontSize(24).backgroundColor(Color.White)
              .onChange((value: string) => this.enterPin(value))
              .onSubmit(() => { if (completePin(this.pin)) this.authorize(this.pin) })
            // Read state inside the component so a failed auto-submit immediately enables retry.
            Button(this.busy ? '正在登录…' : '完成登录')
              .fontSize(16).fontWeight(FontWeight.Medium).height(49).width('100%')
              .backgroundColor(green).fontColor(Color.White)
              .enabled(!this.busy && completePin(this.pin))
              .opacity(!this.busy && completePin(this.pin) ? 1 : 0.5)
              .onClick(() => { if (completePin(this.pin)) this.authorize(this.pin) })
            link('重新登录', () => this.cancel())
          } else {
            Button(this.busy ? '正在打开浏览器…' : '使用统一账号登录')
              .fontSize(16).fontWeight(FontWeight.Medium).height(49).width('100%')
              .backgroundColor(green).fontColor(Color.White).enabled(!this.busy)
              .opacity(this.busy ? 0.5 : 1).onClick(() => this.authorize(''))
            Column({ space: 1 }) {
              Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.Center }) {
                link('先了解围炉', () => this.read('intro'))
              }.width('100%')
              this.links()
              Registration()
            }.width('100%')
          }
        }.constraintSize({ maxWidth: 440 }).width('100%').padding({ left: 24, right: 24, top: 26, bottom: 26 })
      }.flexGrow(1).flexBasis(0).alignSelf(ItemAlign.Stretch).scrollBar(BarState.Off)
      if (this.columns().extra) {
        Column().width(this.columns().stacked ? '100%' : this.columns().extra + this.columns().extraGap)
          .height(this.columns().stacked ? this.columns().extra + this.columns().extraGap : '100%').flexShrink(0)
      }
    }.width('100%').height('100%')
  }

  build() {
    Stack() {
      if (this.user) {
        Home({ user: this.user, tall: this.tall, available: this.available, fold: this.fold,
          onExit: (expired: boolean) => this.exit(expired),
          onPrivacyExit: (closed: boolean, clean: boolean) => this.privacyExit(closed, clean),
          setBack: (handler: () => boolean) => { this.back = handler } })
      } else if (this.page) {
        this.documentView()
      } else {
        this.welcome()
      }
    }.width('100%').height('100%').backgroundColor(paper)
      .expandSafeArea([SafeAreaType.SYSTEM, SafeAreaType.CUTOUT], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
      .onAreaChange((_old: Area, area: Area) => {
        this.available = Number(area.width)
        this.tall = Number(area.height)
      })
  }
}
