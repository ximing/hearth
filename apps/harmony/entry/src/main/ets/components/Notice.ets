import { contact, privacy, revision, support, terms } from '../core/Notices'
import { common } from '@kit.AbilityKit'
import { appRegistration, registrySite, validRegistration } from '../core/Registration'
import { green, ink, soft, warm, mint, note, link } from './Style'

@Component
export struct Registration {
  @State private fallback: boolean = false

  private async visit(): Promise<void> {
    try {
      const host = this.getUIContext().getHostContext() as common.UIAbilityContext
      await host.openLink(registrySite, { appLinkingOnly: false })
      this.fallback = false
    } catch {
      this.fallback = true
    }
  }

  build() {
    if (validRegistration(appRegistration)) {
      Column() {
        Text(appRegistration).fontColor(ink).fontSize(14).copyOption(CopyOptions.LocalDevice)
        link('工信部备案查询 ↗', () => this.visit())
        if (this.fallback) {
          note('浏览器未打开，请长按复制下方网址。', warm)
          Text(registrySite).fontSize(14).fontColor(green).copyOption(CopyOptions.LocalDevice)
        }
      }.width('100%')
    }
  }
}

export function titleFor(page: string): string {
  if (page === 'privacy') return '隐私政策'
  if (page === 'terms') return '用户协议'
  if (page === 'support') return '帮助与反馈'
  if (page === 'consent') return '登录之前'
  return '认识围炉'
}

const intro: string[][] = [
  ['01　留出十分钟', '选一个愿意聊的话题。大家先各自想一想，也可以提前结束计时。'],
  ['02　一起决定怎样记录', '默认保存在个人空间。开始前请让每一位参与者了解保存、共享和处理方式，并征得同意。'],
  ['03　再听一遍', '回顾时可回听原声。按需配置自己的听悟和总结服务后，还能查看逐字稿和 AI 整理的要点。']
]

const consent: string[][] = [
  ['账号与同步', '同意后在浏览器使用 Aimo 统一账号登录。围炉按账号标识和显示名称区分用户。结束录音后，原声和话题会上传至围炉云端。'],
  ['你来决定', '开始录音前才请求麦克风权限。请先征得在场所有人同意。仅选入共同空间的内容对另一方可见。'],
  ['可选服务', '按你的配置，通义听悟会接收原声，所选模型服务会接收逐字稿。你可以不配置，也可以在「我的」撤回同意。']
]

function content(page: string): string[][] {
  if (page === 'privacy') return privacy
  if (page === 'terms') return terms
  if (page === 'support') return support
  return page === 'consent' ? consent : intro
}

@Component
export struct Notice {
  @Prop page: string = 'privacy'

  build() {
    Column({ space: 16 }) {
      if (this.page === 'privacy' || this.page === 'terms') {
        note('更新与生效日期　' + revision, soft)
      }
      ForEach(content(this.page), (pair: string[]) => {
        Column({ space: 6 }) {
          Text(pair[0]).fontSize(17).lineHeight(25).fontWeight(FontWeight.Medium)
            .fontColor(this.page === 'intro' ? warm : green)
          Text(pair[1]).fontSize(15).lineHeight(25).fontColor(ink).copyOption(CopyOptions.LocalDevice)
        }.alignItems(HorizontalAlign.Start).width('100%')
      }, (pair: string[]) => this.page + pair[0])
      if (this.page === 'support') {
        Column({ space: 4 }) {
          Text(contact).fontSize(16).fontColor(green).copyOption(CopyOptions.LocalDevice)
          note('长按复制邮箱')
        }.padding(14).width('100%').backgroundColor(mint).borderRadius(16)
      }
    }.alignItems(HorizontalAlign.Start).width('100%')
  }
}
