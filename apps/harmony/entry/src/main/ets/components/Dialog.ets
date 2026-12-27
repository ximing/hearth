import { ComponentContent, promptAction, UIContext } from '@kit.ArkUI'
import { inputMethod } from '@kit.IMEKit'
import { danger, green, ink, mint, paper, rule, soft } from './Style'

const CONFIRM_GUARD_MS = 275

export interface DialogOptions {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm?: () => void
  onCancel?: () => void
}

class DialogParams {
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  destructive: boolean
  onConfirmClick: () => void
  onCancelClick: () => void

  constructor(
    title: string,
    message: string,
    confirmLabel: string,
    cancelLabel: string,
    destructive: boolean,
    onConfirmClick: () => void,
    onCancelClick: () => void
  ) {
    this.title = title
    this.message = message
    this.confirmLabel = confirmLabel
    this.cancelLabel = cancelLabel
    this.destructive = destructive
    this.onConfirmClick = onConfirmClick
    this.onCancelClick = onCancelClick
  }
}

@Builder
function buildDialog(params: DialogParams) {
  Column({ space: 14 }) {
    if (params.title) {
      Text(params.title)
        .fontSize(18)
        .fontWeight(FontWeight.Bold)
        .fontColor(ink)
        .lineHeight(26)
        .width('100%')
    }
    if (params.message) {
      Text(params.message)
        .fontSize(15)
        .fontColor(soft)
        .lineHeight(23)
        .width('100%')
    }
    if (params.cancelLabel) {
      Row({ space: 10 }) {
        Button(params.cancelLabel)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor(ink)
          .backgroundColor(mint)
          .height(44)
          .layoutWeight(1)
          .onClick(() => params.onCancelClick())
        Button(params.confirmLabel)
          .fontSize(15)
          .fontWeight(FontWeight.Medium)
          .fontColor(Color.White)
          .backgroundColor(params.destructive ? danger : green)
          .height(44)
          .layoutWeight(1)
          .onClick(() => params.onConfirmClick())
      }
      .width('100%')
      .margin({ top: 6 })
    } else {
      Button(params.confirmLabel)
        .fontSize(15)
        .fontWeight(FontWeight.Medium)
        .fontColor(Color.White)
        .backgroundColor(params.destructive ? danger : green)
        .height(44)
        .width('100%')
        .margin({ top: 6 })
        .onClick(() => params.onConfirmClick())
    }
  }
  .width('86%')
  .constraintSize({ maxWidth: 360 })
  .padding({ left: 22, right: 22, top: 22, bottom: 20 })
  .backgroundColor(paper)
  .borderRadius(20)
  .border({ width: 1, color: rule })
  .shadow({ radius: 24, color: '#26000000', offsetX: 0, offsetY: 8 })
}

function disposeContent(content: ComponentContent<DialogParams>): void {
  try {
    if (!content.isDisposed()) content.dispose()
  } catch {}
}

export class DialogScope {
  private generation: number = 0
  private current?: ComponentContent<DialogParams>
  private host?: UIContext

  isOpen(): boolean {
    return this.current !== undefined
  }

  show(uiContext: UIContext, options: DialogOptions): void {
    this.dismiss()
    try { uiContext.getFocusController().clearFocus() } catch {}
    try { inputMethod.getController().stopInputSession().catch(() => {}) } catch {}

    const token = ++this.generation
    const confirmLabel = options.confirmLabel || '确定'
    const cancelLabel = options.cancelLabel || ''
    const destructive = !!options.destructive
    const guardConfirm = cancelLabel.length > 0 || destructive
    const openedAt = Date.now()
    let settled = false
    let content: ComponentContent<DialogParams> | undefined = undefined

    const closeActive = (callback?: () => void): void => {
      if (token !== this.generation || settled) return
      settled = true
      const active = content
      this.current = undefined
      this.host = undefined
      this.generation++
      if (active) {
        uiContext.getPromptAction().closeCustomDialog(active)
          .catch(() => {})
          .finally(() => disposeContent(active))
      }
      if (callback) callback()
    }

    const params = new DialogParams(
      options.title,
      options.message,
      confirmLabel,
      cancelLabel,
      destructive,
      () => {
        if (guardConfirm && Date.now() - openedAt < CONFIRM_GUARD_MS) return
        closeActive(options.onConfirm)
      },
      () => {
        closeActive(options.onCancel)
      }
    )

    content = new ComponentContent(uiContext, wrapBuilder(buildDialog), params)
    this.current = content
    this.host = uiContext

    const dialogOptions: promptAction.BaseDialogOptions = {
      alignment: DialogAlignment.Center,
      isModal: true,
      autoCancel: true,
      onWillDismiss: (action: DismissDialogAction) => {
        action.dismiss()
      },
      onDidDisappear: () => {
        const finished = content
        if (token === this.generation) {
          this.current = undefined
          this.host = undefined
          if (!settled) {
            settled = true
            if (options.onCancel) options.onCancel()
          }
        }
        if (finished) disposeContent(finished)
      }
    }

    const opened = content
    uiContext.getPromptAction().openCustomDialog(opened, dialogOptions).then(() => {
      if (token !== this.generation) {
        uiContext.getPromptAction().closeCustomDialog(opened)
          .catch(() => {})
          .finally(() => disposeContent(opened))
      }
    }).catch(() => {
      if (token === this.generation) {
        this.current = undefined
        this.host = undefined
      }
      disposeContent(opened)
    })
  }

  dismiss(): void {
    this.generation++
    const active = this.current
    const uiContext = this.host
    this.current = undefined
    this.host = undefined
    if (active && uiContext) {
      uiContext.getPromptAction().closeCustomDialog(active)
        .catch(() => {})
        .finally(() => disposeContent(active))
    } else if (active) {
      disposeContent(active)
    }
  }
}
