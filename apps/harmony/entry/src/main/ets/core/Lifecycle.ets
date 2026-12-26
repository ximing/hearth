// UI updates may be deferred while the window is hidden. Stop capture from
// the ability lifecycle itself, independently of ArkUI rendering.
let pause: (() => void) | undefined = undefined

export function whenHidden(handler?: () => void): void { pause = handler }

export function hide(): void {
  AppStorage.setOrCreate('hearth.active', false)
  if (pause) pause()
}
