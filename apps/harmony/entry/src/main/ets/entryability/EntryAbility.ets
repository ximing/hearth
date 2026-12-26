import { hide } from '../core/Lifecycle'
import { UIAbility, Want } from '@kit.AbilityKit'
import { display, window } from '@kit.ArkUI'
import { Fold } from '../core/Policy'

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
        for (const hinge of region.creaseRects) {
          if (hinge.width >= hinge.height || hinge.top >= rect.top + rect.height ||
            hinge.top + hinge.height <= rect.top) continue
          const left = unit.px2vp(hinge.left - rect.left)
          const width = unit.px2vp(hinge.width)
          const size = unit.px2vp(rect.width)
          if (left < 280 || size - left - width < 304) continue
          if (!fold.width || Math.abs(left - size/2) < Math.abs(fold.left - size/2)) {
            fold.left = left
            fold.width = width
            fold.window = size
          }
        }
      }
    } catch {}
    AppStorage.setOrCreate('hearth.fold', fold)
  }

  onCreate(want: Want): void { this.onNewWant(want) }

  onNewWant(want: Want): void {
    if (want.uri?.startsWith('hearth://auth/callback?')) AppStorage.setOrCreate('hearth.link', want.uri)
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
        this.main.on('windowRectChange', this.measure)
      }
    } catch {}
  }

  onWindowStageDestroy(): void {
    try { display.off('foldDisplayModeChange', this.measure) } catch {}
    try { this.main?.off('windowRectChange', this.measure) } catch {}
    this.main = undefined
  }
}
