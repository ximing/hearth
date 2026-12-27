import { inputMethod } from '@kit.IMEKit'
import { ChoiceItem, filterChoiceItems } from '../core/SettingsModel'
import { green, ink, mint, paper, rule, soft } from './Style'

@Component
export struct ModelChoice {
  @Prop title: string = ''
  @Prop value: string = ''
  @Prop @Watch('syncFiltered') items: ChoiceItem[] = []
  @Prop detail: string = ''
  @Prop disabled: boolean = false
  onChange: (value: string) => void = () => {}

  @State private open: boolean = false
  @State private filter: string = ''
  @State private visibleItems: ChoiceItem[] = []

  aboutToAppear(): void {
    this.syncFiltered()
  }

  aboutToDisappear(): void {
    this.open = false
    this.filter = ''
  }

  private syncFiltered(): void {
    this.visibleItems = filterChoiceItems(this.items, this.filter)
  }

  private currentLabel(): string {
    const hit = this.items.find((item: ChoiceItem) => item.value === this.value)
    return hit ? hit.label : this.value
  }

  private openSheet(): void {
    if (this.disabled || !this.items.length) return
    try { this.getUIContext().getFocusController().clearFocus() } catch {}
    try { inputMethod.getController().stopInputSession().catch(() => {}) } catch {}
    this.filter = ''
    this.syncFiltered()
    this.open = true
  }

  private pick(item: ChoiceItem): void {
    const selected = item.value === this.value
    this.open = false
    this.filter = ''
    if (!selected && !this.disabled) {
      this.onChange(item.value)
    }
  }

  @Builder
  private sheetContent() {
    Column({ space: 10 }) {
      if (this.detail) {
        Text(this.detail)
          .fontSize(14)
          .fontColor(soft)
          .lineHeight(21)
          .width('100%')
      }
      if (this.items.length > 10) {
        Search({ value: this.filter, placeholder: '输入名称筛选' })
          .height(44)
          .backgroundColor(Color.White)
          .width('100%')
          .accessibilityText('筛选选项')
          .onChange((v: string) => {
            if (v === this.filter) return
            this.filter = v
            this.syncFiltered()
          })
      }
      if (this.visibleItems.length === 0) {
        Text('没有匹配的选项')
          .fontSize(14)
          .fontColor(soft)
          .lineHeight(22)
          .width('100%')
          .padding({ top: 14, bottom: 14, left: 6, right: 6 })
      } else {
        List({ space: 6 }) {
          ForEach(this.visibleItems, (item: ChoiceItem) => {
            ListItem() {
              Row({ space: 10 }) {
                Column({ space: 3 }) {
                  Text(item.label)
                    .fontSize(16)
                    .fontWeight(item.value === this.value ? FontWeight.Bold : FontWeight.Medium)
                    .fontColor(item.value === this.value ? green : ink)
                    .maxLines(2)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  if (item.detail) {
                    Text(item.detail)
                      .fontSize(13)
                      .fontColor(soft)
                      .maxLines(2)
                      .textOverflow({ overflow: TextOverflow.Ellipsis })
                  }
                }
                .layoutWeight(1)
                .alignItems(HorizontalAlign.Start)
                if (item.value === this.value) {
                  Text('✓')
                    .fontSize(19)
                    .fontWeight(FontWeight.Bold)
                    .fontColor(green)
                }
              }
              .width('100%')
              .constraintSize({ minHeight: 52 })
              .padding({ left: 14, right: 14, top: 10, bottom: 10 })
              .borderRadius(14)
              .backgroundColor(item.value === this.value ? mint : Color.White)
              .border({ width: 1, color: item.value === this.value ? green : rule })
              .accessibilityText(item.label + (item.detail ? '，' + item.detail : '') +
                (item.value === this.value ? '，已选择' : ''))
              .onClick(() => this.pick(item))
            }
          }, (item: ChoiceItem) => `${item.value}|${item.label}|${item.detail || ''}|${item.value === this.value ? '1' : '0'}`)
        }
        .width('100%')
        .layoutWeight(1)
        .scrollBar(BarState.Auto)
      }
    }
    .width('100%')
    .height('100%')
    .padding({ left: 18, right: 18, top: 4, bottom: 20 })
    .alignItems(HorizontalAlign.Start)
  }

  private sheetOptions(): SheetOptions {
    const sheetTitle: SheetTitleOptions = { title: this.title }
    return {
      height: this.items.length > 10 ? SheetSize.LARGE : SheetSize.MEDIUM,
      preferType: SheetType.CENTER,
      dragBar: true,
      showClose: true,
      backgroundColor: paper,
      title: sheetTitle,
      onDisappear: () => {
        this.open = false
        this.filter = ''
      }
    }
  }

  build() {
    Row({ space: 10 }) {
      Text(this.title)
        .fontSize(16)
        .fontWeight(FontWeight.Medium)
        .fontColor(ink)
        .constraintSize({ maxWidth: '48%' })
        .maxLines(2)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
      Row({ space: 6 }) {
        Text(this.currentLabel())
          .fontSize(15)
          .fontColor(this.value ? green : soft)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .textAlign(TextAlign.End)
          .layoutWeight(1)
        Text('▾')
          .fontSize(15)
          .fontColor(this.disabled ? soft : green)
      }
      .layoutWeight(1)
      .justifyContent(FlexAlign.End)
      .alignItems(VerticalAlign.Center)
    }
    .width('100%')
    .constraintSize({ minHeight: 50 })
    .padding({ top: 10, bottom: 10 })
    .opacity(this.disabled ? 0.55 : 1)
    .accessibilityText(this.title + '，' + this.currentLabel())
    .onClick(() => this.openSheet())
    .bindSheet($$this.open, this.sheetContent(), this.sheetOptions())
  }
}
