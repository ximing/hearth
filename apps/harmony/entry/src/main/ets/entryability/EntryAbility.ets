import { hide } from '../core/Lifecycle'
import { UIAbility, Want } from '@kit.AbilityKit'
import { display, window } from '@kit.ArkUI'
import { Fold, callbackPrefix } from '../core/Policy'

export default class EntryAbility extends UIAbility {
  private main?: window.Window

  private readonly measure = (): void => {
    const fold = new Fold()
    try {
      if (!this.main) return
      const geometry = this.main.getWindowProperties()
      const rect = geometry.windowRect
      const region = display.getCurrentFoldCreaseRegion()
      if (region && region.displayId === geometry.displayId) {
        const unit = this.main.getUIContext()
        const area = geometry.drawableRect
        const x = rect.left + area.left
        const y = rect.top + area.top
        fold.window = unit.px2vp(area.width)
        fold.tall = unit.px2vp(area.height)
        for (const hinge of region.creaseRects) {
          if (hinge.left >= x + area.width || hinge.left + hinge.width <= x ||
            hinge.top >= y + area.height || hinge.top + hinge.height <= y) continue
          const vertical = hinge.height > hinge.width
          const start = unit.px2vp(vertical ? hinge.left - x : hinge.top - y)
          const size = Math.max(1, unit.px2vp(vertical ? hinge.width : hinge.height))
          if (vertical) fold.vertical.push({ start, size })
          else fold.horizontal.push({ start, size })
        }
      }
    } catch {}
    AppStorage.setOrCreate('hearth.fold', fold)
  }

  onCreate(want: Want): void { this.onNewWant(want) }

  onNewWant(want: Want): void {
    if (want.uri?.startsWith(callbackPrefix)) AppStorage.setOrCreate('hearth.link', want.uri)
  }

  onForeground(): void { AppStorage.setOrCreate('hearth.active', true) }
  onBackground(): void { hide() }

  async onWindowStageCreate(stage: window.WindowStage): Promise<void> {
    this.main = stage.getMainWindowSync()
    try { await this.main.setWindowLayoutFullScreen(false) } catch {}
    await stage.loadContent('pages/Index')
    try {
      if (display.isFoldable()) {
        this.measure()
        display.on('foldDisplayModeChange', this.measure)
        display.on('foldStatusChange', this.measure)
        this.main.on('windowRectChange', this.measure)
      }
    } catch {}
  }

  onWindowStageDestroy(): void {
    try { display.off('foldDisplayModeChange', this.measure) } catch {}
    try { display.off('foldStatusChange', this.measure) } catch {}
    try { this.main?.off('windowRectChange', this.measure) } catch {}
    this.main = undefined
  }
}
