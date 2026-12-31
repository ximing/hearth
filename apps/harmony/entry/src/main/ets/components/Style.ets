export const paper = '#FCFAF4'
export const ink = '#203C34'
export const green = '#277059'
export const soft = '#5D736A'
export const rule = '#E3E7DC'
export const mint = '#E4F1E5'
export const cream = '#FAEED7'
export const warm = '#AA582D'
export const danger = '#AE3E34'

@Builder
export function action(label: string, tap: () => void, enabled: boolean = true, quiet: boolean = false) {
  Button(label).fontSize(16).fontWeight(FontWeight.Medium).height(49).width('100%')
    .backgroundColor(quiet ? mint : green).fontColor(quiet ? green : Color.White)
    .enabled(enabled).opacity(enabled ? 1 : 0.5).onClick(tap)
}

@Builder
export function link(label: string, tap: () => void, color: string = green) {
  Button(label, { type: ButtonType.Capsule, stateEffect: true }).backgroundColor(Color.Transparent)
    .fontColor(color).fontSize(14).height(42).padding({ left: 8, right: 8 }).onClick(tap)
}

@Builder
export function backButton(tap: () => void) {
  Button({ type: ButtonType.Circle, stateEffect: true }) {
    SymbolGlyph($r('sys.symbol.chevron_left')).fontSize(20).fontColor([ink])
  }.width(36).height(36).padding(0).backgroundColor(Color.White)
    .accessibilityText('返回').onClick(tap)
}

@Builder
export function heading(label: string) {
  Text(label).fontFamily('HearthSerif').fontSize(24).fontWeight(FontWeight.Bold).fontColor(ink).lineHeight(36)
}

@Builder
export function note(label: string, color: string = soft) {
  Text(label).fontSize(14).fontColor(color).lineHeight(22)
}
