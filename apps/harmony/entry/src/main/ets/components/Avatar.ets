import { photoAccessHelper } from '@kit.MediaLibraryKit'
import { image } from '@kit.ImageKit'
import { fileIo as fs } from '@kit.CoreFileKit'
import { util } from '@kit.ArkTS'
import { loadPhoto } from '../core/Api'
import { Crop, Size, pan, frame, region } from '../core/Portrait'

const green = '#277059'
const ink = '#203C34'
const mint = '#E4F1E5'

async function orient(source: image.ImageSource, pixels: image.PixelMap): Promise<void> {
  const tag = await source.getImageProperty(image.PropertyKey.ORIENTATION).catch(() => '')
  if (['Top-right', 'Left-top', 'Right-bottom'].includes(tag)) await pixels.flip(true, false)
  if (tag === 'Bottom-left') await pixels.flip(false, true)
  if (tag === 'Bottom-right') await pixels.rotate(180)
  if (tag === 'Right-top' || tag === 'Right-bottom') await pixels.rotate(90)
  if (tag === 'Left-bottom' || tag === 'Left-top') await pixels.rotate(270)
}

async function readPortrait(uri: string): Promise<image.PixelMap> {
  const file = await fs.open(uri, fs.OpenMode.READ_ONLY)
  try {
    const source = image.createImageSource(file.fd)
    try {
      const size = (await source.getImageInfo()).size
      const factor = Math.min(1, 2048 / Math.max(size.width, size.height))
      const pixels = await source.createPixelMap({
        editable: true,
        desiredPixelFormat: image.PixelMapFormat.RGBA_8888,
        desiredSize: { width: Math.max(1, Math.round(size.width * factor)),
          height: Math.max(1, Math.round(size.height * factor)) }
      })
      try {
        await orient(source, pixels)
        return pixels
      } catch {
        await pixels.release()
        throw new Error('orientation')
      }
    } finally {
      await source.release()
    }
  } finally {
    await fs.close(file)
  }
}

// Send only the selected square. Re-encoding from pixels discards EXIF and the rest of the photo.
async function avatarBytes(source: image.PixelMap, size: Size, crop: Crop): Promise<string> {
  const pixels = await source.clone()
  try {
    const box = region(size, crop)
    const area: image.Region = { x: box.x, y: box.y, size: { width: box.size.width, height: box.size.height } }
    await pixels.crop(area)
    const factor = 256 / box.size.width
    await pixels.scale(factor, factor, image.AntiAliasingLevel.HIGH)
    const output = (await pixels.getImageInfo()).size
    if (output.width !== 256 || output.height !== 256) throw new Error('size')
    const packer = image.createImagePacker()
    try {
      for (const quality of [90, 78, 64]) {
        const bytes = await packer.packToData(pixels, { format: 'image/jpeg', quality: quality })
        if (bytes.byteLength <= 80 * 1024) {
          return 'data:image/jpeg;base64,' + await new util.Base64Helper().encodeToString(new Uint8Array(bytes))
        }
      }
      throw new Error('size')
    } finally {
      await packer.release()
    }
  } finally {
    await pixels.release()
  }
}

@CustomDialog
struct PortraitDialog {
  controller?: CustomDialogController
  uri: string = ''
  save: (photo: string) => void = () => {}
  @State private pixels: image.PixelMap | undefined = undefined
  @State private sourceSize: Size = { width: 1, height: 1 }
  @State private crop: Crop = { x: 0, y: 0, zoom: 1 }
  @State private diameter: number = 196
  @State private busy: boolean = false
  @State private error: string = ''
  private start: Crop = { x: 0, y: 0, zoom: 1 }
  private closed: boolean = false

  aboutToAppear(): void {
    this.open()
  }

  aboutToDisappear(): void {
    this.closed = true
    if (!this.busy) this.pixels?.release()
  }

  private async open(): Promise<void> {
    try {
      const pixels = await readPortrait(this.uri)
      const size = (await pixels.getImageInfo()).size
      if (this.closed) {
        await pixels.release()
        return
      }
      this.sourceSize = { width: size.width, height: size.height }
      this.pixels = pixels
    } catch {
      this.error = '无法读取照片，请重新选择。'
    }
  }

  private async submit(): Promise<void> {
    if (this.closed || this.busy || !this.pixels) return
    this.busy = true
    try {
      const data = await avatarBytes(this.pixels, this.sourceSize, this.crop)
      if (!this.closed) {
        this.save(data)
        this.controller?.close()
      }
    } catch {
      if (!this.closed) this.error = '照片处理失败，请更换照片后再试。'
    } finally {
      if (this.closed) this.pixels?.release()
      else this.busy = false
    }
  }

  build() {
    Scroll() {
      Column({ space: 12 }) {
        Text('调整头像').fontSize(19).fontWeight(FontWeight.Bold).fontColor(ink)
        if (this.pixels) {
          Stack() {
            Image(this.pixels).objectFit(ImageFit.Fill)
              .width(frame(this.sourceSize, this.crop, this.diameter).width)
              .height(frame(this.sourceSize, this.crop, this.diameter).height)
              .translate({ x: this.crop.x * this.diameter, y: this.crop.y * this.diameter })
          }.width(this.diameter).height(this.diameter).borderRadius(this.diameter / 2).clip(true)
          .gesture(GestureGroup(GestureMode.Exclusive,
            PinchGesture().onActionStart(() => { this.start = this.crop })
              .onActionUpdate((event: GestureEvent) => {
                this.crop = pan(this.sourceSize, this.start, this.start.zoom * event.scale)
              }),
            PanGesture().onActionStart(() => { this.start = this.crop })
              .onActionUpdate((event: GestureEvent) => {
                this.crop = pan(this.sourceSize, this.start, this.start.zoom, event.offsetX / this.diameter,
                  event.offsetY / this.diameter)
              })))
          Text('拖动照片，捏合或滑动调整大小').fontSize(13).fontColor('#5D736A')
          Slider({ min: 1, max: 4, step: 0.01, value: this.crop.zoom }).selectedColor(green).blockColor(green)
            .onChange((v: number) => { this.crop = pan(this.sourceSize, this.crop, v) })
        } else if (!this.error) {
          LoadingProgress().width(32).height(32).color(green)
        }
        if (this.error) {
          Text(this.error).fontColor('#AE3E34').fontSize(14)
        }
        Row({ space: 10 }) {
          Button('取消').layoutWeight(1).fontColor(green).backgroundColor(mint)
            .onClick(() => this.controller?.close())
          Button('使用照片').layoutWeight(1).backgroundColor(green).enabled(!!this.pixels && !this.busy)
            .onClick(() => this.submit())
        }.width('100%')
      }.width('100%').padding(20)
        .onAreaChange((_old: Area, area: Area) => {
          this.diameter = Math.min(224, Math.max(90, Number(area.width) - 48))
        })
    }.constraintSize({ maxHeight: '85%' }).width('100%')
  }
}

@Component
export struct Avatar {
  @Prop name: string = ''
  @Prop avatar: string = ''
  @Prop color: string = mint
  @Prop diameter: number = 44
  @Prop @Watch('reload') photoId: string | null | undefined = undefined
  @Prop @Watch('reload') memberId: string = ''
  @Prop @Watch('reload') spaceId: string = ''
  @Prop @Watch('reload') photo: string | null | undefined = undefined
  @State private remote: string = ''
  private revision: number = 0

  aboutToAppear(): void {
    this.reload()
  }

  aboutToDisappear(): void {
    this.revision++
  }

  private async reload(): Promise<void> {
    const key = ++this.revision
    this.remote = ''
    if (this.photo !== undefined || !this.photoId) return
    try {
      const next = await loadPhoto(this.photoId, this.memberId, this.spaceId)
      if (key === this.revision) this.remote = next
    } catch {
      // Remain on the initial or emoji when offline or when a shared space disappears.
    }
  }

  private picture(): string {
    return this.photo === undefined ? this.remote : (this.photo || '')
  }

  build() {
    Stack() {
      Text(this.avatar || Array.from(this.name.trim())[0] || '我').fontSize(this.diameter * 0.4)
        .fontWeight(FontWeight.Medium)
        .fontColor([mint, '#E2F1F6', '#FAEED7'].includes(this.color) ? ink : '#FFFFFF')
      if (this.picture()) {
        Image(this.picture()).width('100%').height('100%').objectFit(ImageFit.Cover)
      }
    }.width(this.diameter).height(this.diameter).borderRadius(this.diameter / 2).clip(true)
      .backgroundColor(this.color).accessibilityText(this.name)
  }
}

@Component
export struct AvatarEditor {
  @Prop name: string = ''
  @Prop avatar: string = ''
  @Prop color: string = mint
  @Prop diameter: number = 78
  @Prop photoId: string | null | undefined = undefined
  @Prop memberId: string = ''
  @Prop spaceId: string = ''
  @Prop photo: string | null | undefined = undefined
  onChange: (photo: string | null) => void = () => {}
  private dialog?: CustomDialogController
  private active: boolean = true
  private picking: boolean = false

  aboutToDisappear(): void {
    this.active = false
    this.dialog?.close()
  }

  private async pick(): Promise<void> {
    if (this.picking || !this.active) return
    this.picking = true
    try {
      const options = new photoAccessHelper.PhotoSelectOptions()
      options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE
      options.maxSelectNumber = 1
      const result = await new photoAccessHelper.PhotoViewPicker().select(options)
      if (!this.active || result.photoUris.length === 0) return
      this.dialog = new CustomDialogController({
        builder: PortraitDialog({ uri: result.photoUris[0], save: (data: string) => {
          if (this.active) this.onChange(data)
        } }),
        autoCancel: true
      })
      this.dialog.open()
    } catch {
      if (this.active) this.getUIContext().getPromptAction().showToast({ message: '暂时无法选择照片，请稍后再试。' })
    } finally {
      this.picking = false
    }
  }

  private edit(): void {
    if (!(this.photo === undefined ? this.photoId : this.photo)) {
      this.pick()
      return
    }
    this.getUIContext().showAlertDialog({
      title: '编辑头像',
      message: '移除照片后将使用表情或首字。',
      buttons: [
        { value: '选择照片', fontColor: green, action: () => { this.pick() } },
        { value: '移除照片', fontColor: '#AE3E34', action: () => { if (this.active) this.onChange(null) } },
        { value: '取消', action: () => {} }
      ]
    })
  }

  build() {
    Stack({ alignContent: Alignment.BottomEnd }) {
      Avatar({ name: this.name, avatar: this.avatar, color: this.color, diameter: this.diameter, photoId: this.photoId,
        memberId: this.memberId, spaceId: this.spaceId, photo: this.photo })
      Text('＋').fontSize(16).fontColor('#FFFFFF').backgroundColor(green).borderRadius(14)
        .width(25).height(25).textAlign(TextAlign.Center).border({ width: 2, color: '#FFFFFF' })
    }.accessibilityText('编辑' + this.name + '的头像').onClick(() => this.edit())
  }
}
