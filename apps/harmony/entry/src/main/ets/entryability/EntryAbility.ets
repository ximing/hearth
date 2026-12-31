import { hide } from '../core/Lifecycle'
import { UIAbility, Want } from '@kit.AbilityKit'
import { display, window } from '@kit.ArkUI'
import { Fold, callbackPrefix } from '../core/Policy'

export default class EntryAbility extends UIAbility {
  private main?: window.Window
  private stage?: window.WindowStage

  private readonly onStageEvent = (event: window.WindowStageEventType): void => {
    if (event === window.WindowStageEventType.HIDDEN || event === window.WindowStageEventType.PAUSED) {
      AppStorage.setOrCreate('hearth.active', false)
      hide()
    } else if (event === window.WindowStageEventType.ACTIVE || event === window.WindowStageEventType.RESUMED) {
      AppStorage.setOrCreate('hearth.active', true)
      this.paintBars()
    }
  }

  private preMeasure(): void {
    const fold = new Fold()
    try {
      if (!this.main || !display.isFoldable()) return
      const geometry = this.main.getWindowProperties()
      const rect = geometry.windowRect
      const density = display.getDefaultDisplaySync().densityPixels
      if (density <= 0 || rect.width <= 0 || rect.height <= 0) return
      const region = display.getCurrentFoldCreaseRegion()
      if (region && region.displayId === geometry.displayId) {
        const hasDrawable = geometry.drawableRect.width > 0 && geometry.drawableRect.height > 0
        const areaLeft = hasDrawable ? geometry.drawableRect.left : 0
        const areaTop = hasDrawable ? geometry.drawableRect.top : 0
        const areaWidth = hasDrawable ? geometry.drawableRect.width : rect.width
        const areaHeight = hasDrawable ? geometry.drawableRect.height : rect.height
        const x = rect.left + areaLeft
        const y = rect.top + areaTop
        fold.window = areaWidth / density
        fold.tall = areaHeight / density
        for (const hinge of region.creaseRects) {
          if (hinge.left >= x + areaWidth || hinge.left + hinge.width <= x ||
            hinge.top >= y + areaHeight || hinge.top + hinge.height <= y) continue
          const vertical = hinge.height > hinge.width
          const start = (vertical ? hinge.left - x : hinge.top - y) / density
          const size = Math.max(1, (vertical ? hinge.width : hinge.height) / density)
          if (vertical) fold.vertical.push({ start, size })
          else fold.horizontal.push({ start, size })
        }
      }
    } catch {}
    AppStorage.setOrCreate('hearth.fold', fold)
  }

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

  // Six-digit colors are read as fully transparent. The platform default is #66000000.
  private paintBars(): void {
    const win = this.main
    if (!win) return
    const paper = '#FFFCFAF4'
    const ink = '#FF203C34'
    try { win.setWindowBackgroundColor(paper) } catch {}
    win.setWindowSystemBarProperties({
      statusBarColor: paper,
      navigationBarColor: paper,
      statusBarContentColor: ink,
      navigationBarContentColor: ink,
      isStatusBarLightIcon: false,
      isNavigationBarLightIcon: false
    }).catch(() => {})
  }

  async onWindowStageCreate(stage: window.WindowStage): Promise<void> {
    this.stage = stage
    this.main = stage.getMainWindowSync()
    try { stage.on('windowStageEvent', this.onStageEvent) } catch {}
    try { await this.main.setWindowLayoutFullScreen(false) } catch {}
    this.paintBars()
    this.preMeasure()
    await stage.loadContent('pages/Index')
    this.paintBars()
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
    try { this.stage?.off('windowStageEvent', this.onStageEvent) } catch {}
    try { display.off('foldDisplayModeChange', this.measure) } catch {}
    try { display.off('foldStatusChange', this.measure) } catch {}
    try { this.main?.off('windowRectChange', this.measure) } catch {}
    this.stage = undefined
    this.main = undefined
  }
}
