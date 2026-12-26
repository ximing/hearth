import { common } from '@kit.AbilityKit'
import { cancelLogin, exchange, login, logout, message, pendingLogin, restore } from '../core/Api'
import { User } from '../core/Model'
import { Fold, Columns, returnCode } from '../core/Policy'
import { Home } from './Home'
import { action, link, note, green, paper, ink, warm } from '../components/Style'

@Entry
@Component
struct Index {
  @StorageLink('hearth.link') @Watch('consume') callback: string = ''
  @StorageProp('hearth.fold') fold: Fold = new Fold()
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
      this.user = restore()
      this.pending = !this.user && pendingLogin()
      this.consume()
    } catch (e) { this.warning = message(e as Object) }
  }

  onBackPress(): boolean {
    if (this.user) return this.back()
    if (!this.pending) return false
    this.cancel()
    return true
  }

  private cancel(): void {
    if (this.busy) return
    try { cancelLogin() } catch (e) { this.warning = message(e as Object); return }
    this.pin = ''
    this.pending = false
    this.warning = ''
  }

  private consume(): void {
    if (!this.callback || this.busy) return
    const raw = this.callback
    this.callback = ''
    if (this.user || !this.pending) return
    const code = returnCode(raw)
    if (code) this.authorize(code)
    else this.warning = '登录未完成，请重新授权。'
  }

  private async authorize(code: string): Promise<void> {
    if (this.busy) return
    this.busy = true
    this.warning = ''
    try {
      if (!code) {
        await login(this.getUIContext().getHostContext() as common.UIAbilityContext)
        this.pending = true
      } else {
        this.user = await exchange(code)
        this.pending = false
        this.pin = ''
      }
    } catch (e) {
      this.warning = code ? '登录码无效、已过期或无法连接，请重新登录。' : '无法打开统一登录，请检查浏览器后重试。'
    } finally {
      this.busy = false
      this.consume()
    }
  }

  private exit(expired: boolean): void {
    try {
      logout(expired)
      this.user = null
      this.back = () => false
      this.warning = expired ? '登录已过期，请重新登录。未上传的录音保留在本机。' : ''
    } catch (e) {
      this.getUIContext().getPromptAction().showToast({ message: message(e as Object) })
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
            Text(this.pending ? '输入登录码' : '留一点时间给彼此').fontSize(26).fontColor(ink)
              .fontFamily('HearthSerif').fontWeight(FontWeight.Bold).textAlign(TextAlign.Center)
            note(this.pending ? '请在 90 秒内填入浏览器显示的 8 位数字' : '先静心十分钟，再听听彼此的心里话。')
          }
          if (this.warning) { note(this.warning, warm) }
          if (this.pending) {
            TextInput({ text: this.pin, placeholder: '········' }).type(InputType.Number).maxLength(8)
              .textAlign(TextAlign.Center).height(56).fontSize(24).backgroundColor(Color.White)
              .onChange((value: string) => { this.pin = value.replace(/\D/g, '') })
            action('完成登录', () => this.authorize(this.pin), !this.busy && this.pin.length === 8)
            link('重新登录', () => this.cancel())
          } else {
            action(this.busy ? '正在打开浏览器…' : '使用统一账号登录', () => this.authorize(''), !this.busy)
            note('录音前可选择个人或共同空间', green)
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
          setBack: (handler: () => boolean) => { this.back = handler } })
      } else {
        this.welcome()
      }
    }.width('100%').height('100%').backgroundColor(paper)
      .onAreaChange((_old: Area, area: Area) => {
        this.available = Number(area.width)
        this.tall = Number(area.height)
      })
  }
}
