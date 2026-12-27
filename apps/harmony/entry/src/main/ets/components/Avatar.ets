import { photoAccessHelper } from '@kit.MediaLibraryKit'
import { image } from '@kit.ImageKit'
import { fileIo as fs } from '@kit.CoreFileKit'
import { util } from '@kit.ArkTS'
import { loadPhoto, peekPhoto, RequestError } from '../core/Api'
import { Crop, Size, pan, frame, region, validSource } from '../core/Portrait'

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
      if (!validSource(size, (await fs.stat(file.fd)).size)) {
        throw new RequestError(400, '照片过大，请选择不超过 32 MB 和 5000 万像素的图片。')
      }
      const factor = Math.min(1, 1600 / Math.max(size.width, size.height))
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
    const cropped = (await pixels.getImageInfo()).size
    if (cropped.width <= 0 || cropped.height <= 0) throw new Error('size')
    const factor = 256 / cropped.width
    await pixels.scale(factor, factor, image.AntiAliasingLevel.HIGH)
    let output = (await pixels.getImageInfo()).size
    if (output.width < 256 || output.height < 256) {
      const minEdge = Math.min(output.width, output.height)
      if (minEdge <= 0) throw new Error('size')
      const boost = (256 + 1) / minEdge
      await pixels.scale(boost, boost, image.AntiAliasingLevel.HIGH)
      output = (await pixels.getImageInfo()).size
    }
    if (output.width > 256 || output.height > 256) {
      await pixels.crop({
        x: Math.floor((output.width - 256) / 2),
        y: Math.floor((output.height - 256) / 2),
        size: { width: 256, height: 256 }
      })
      output = (await pixels.getImageInfo()).size
    }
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
  private loadedKey: string = ''

  aboutToAppear(): void {
    this.reload()
  }

  aboutToDisappear(): void {
    this.revision++
  }

  private reload(): void {
    const key = ++this.revision
    if (this.photo !== undefined || !this.photoId) {
      this.loadedKey = ''
      this.remote = ''
      return
    }
    const targetKey = this.spaceId + ':' + this.memberId + ':' + this.photoId
    const cached = peekPhoto(this.photoId, this.memberId, this.spaceId)
    if (cached) {
      this.loadedKey = targetKey
      this.remote = cached
      return
    }
    if (this.loadedKey !== targetKey) {
      this.loadedKey = ''
      this.remote = ''
    }
    this.fetchPhoto(key, targetKey, this.photoId, this.memberId, this.spaceId)
  }

  private async fetchPhoto(key: number, targetKey: string, photoId: string, memberId: string, spaceId: string): Promise<void> {
    try {
      const next = await loadPhoto(photoId, memberId, spaceId)
      if (key === this.revision) {
        this.loadedKey = targetKey
        this.remote = next
      }
    } catch {
      // Remain on the initial or emoji when offline or when a shared space disappears.
    }
  }

  private picture(): string {
    return this.photo === undefined ? this.remote : (this.photo || '')
  }

  build() {
    Stack() {
      Text(this.avatar || Array.from(this.name.trim())[0] || '?').fontSize(this.diameter * 0.4)
        .fontWeight(FontWeight.Medium)
        .fontColor([mint, '#E2F1F6', '#FAEED7'].includes(this.color) ? ink : '#FFFFFF')
      if (this.picture()) {
        Image(this.picture()).width('100%').height('100%').objectFit(ImageFit.Cover)
      }
    }.width(this.diameter).height(this.diameter).borderRadius(this.diameter / 2).clip(true)
      .backgroundColor(this.color).accessibilityText(this.name)
  }
}

@CustomDialog
struct PortraitDialog {
  controller?: CustomDialogController
  name: string = ''
  avatar: string = ''
  color: string = mint
  photoId?: string | null
  memberId: string = ''
  spaceId: string = ''
  photo?: string | null
  personal: boolean = false
  save: (photo: string | null) => Promise<void> = async () => {}
  setSaving: (busy: boolean) => void = () => {}
  @State private removing: boolean = false
  @State private pixels: image.PixelMap | undefined = undefined
  @State private sourceSize: Size = { width: 1, height: 1 }
  @State private crop: Crop = { x: 0, y: 0, zoom: 1 }
  @State private diameter: number = 196
  @State private busy: boolean = false
  @State private error: string = ''
  private lastScale: number = 1
  private lastOffsetX: number = 0
  private lastOffsetY: number = 0
  private closed: boolean = false

  aboutToDisappear(): void {
    this.closed = true
    if (!this.busy) this.pixels?.release()
  }

  private async pick(): Promise<void> {
    if (this.closed || this.busy) return
    this.error = ''
    this.busy = true
    try {
      const options = new photoAccessHelper.PhotoSelectOptions()
      options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE
      options.maxSelectNumber = 1
      const result = await new photoAccessHelper.PhotoViewPicker().select(options)
      if (this.closed || !result.photoUris.length) return
      const pixels = await readPortrait(result.photoUris[0])
      let adopted = false
      try {
        const size = (await pixels.getImageInfo()).size
        if (this.closed) return
        const previous = this.pixels
        this.sourceSize = { width: size.width, height: size.height }
        this.crop = { x: 0, y: 0, zoom: 1 }
        this.removing = false
        this.pixels = pixels
        adopted = true
        await previous?.release()
      } finally {
        if (!adopted) await pixels.release()
      }
    } catch (error) {
      if (!this.closed) this.error = error instanceof RequestError ? error.message : '无法读取照片，请重新选择。'
    } finally {
      if (this.closed) this.pixels?.release()
      else this.busy = false
    }
  }

  private async submit(): Promise<void> {
    if (this.closed || this.busy || (!this.pixels && !this.removing)) return
    this.busy = true
    this.setSaving(true)
    this.error = ''
    try {
      const data = this.pixels ? await avatarBytes(this.pixels, this.sourceSize, this.crop) : null
      if (this.closed) return
      await this.save(data)
      this.setSaving(false)
      if (!this.closed) this.controller?.close()
    } catch (error) {
      if (!this.closed) {
        this.error = error instanceof RequestError ? error.message : '照片处理失败，请重试或更换照片。'
      }
    } finally {
      this.setSaving(false)
      if (this.closed) this.pixels?.release()
      else this.busy = false
    }
  }

  build() {
    Scroll() {
      Column({ space: 12 }) {
        Text(this.personal ? '我的头像' : '编辑头像').fontSize(19).fontWeight(FontWeight.Bold).fontColor(ink)
        if (this.pixels) {
          Stack() {
            Image(this.pixels).objectFit(ImageFit.Fill)
              .width(frame(this.sourceSize, this.crop, this.diameter).width)
              .height(frame(this.sourceSize, this.crop, this.diameter).height)
              .translate({ x: this.crop.x * this.diameter, y: this.crop.y * this.diameter })
          }.width(this.diameter).height(this.diameter).borderRadius(this.diameter / 2).clip(true)
          .priorityGesture(GestureGroup(GestureMode.Parallel,
            PinchGesture().onActionStart(() => { this.lastScale = 1 })
              .onActionUpdate((event: GestureEvent) => {
                if (event.scale <= 0 || this.lastScale <= 0) return
                const ratio = event.scale / this.lastScale
                this.lastScale = event.scale
                this.crop = pan(this.sourceSize, this.crop, this.crop.zoom * ratio)
              })
              .onActionEnd(() => { this.lastScale = 1 }),
            PanGesture().onActionStart(() => {
              this.lastOffsetX = 0
              this.lastOffsetY = 0
            })
              .onActionUpdate((event: GestureEvent) => {
                const dx = (event.offsetX - this.lastOffsetX) / this.diameter
                const dy = (event.offsetY - this.lastOffsetY) / this.diameter
                this.lastOffsetX = event.offsetX
                this.lastOffsetY = event.offsetY
                this.crop = pan(this.sourceSize, this.crop, this.crop.zoom, dx, dy)
              })
              .onActionEnd(() => {
                this.lastOffsetX = 0
                this.lastOffsetY = 0
              })))
          Text('拖动照片，捏合或滑动调整大小').fontSize(13).fontColor('#5D736A')
          Slider({ min: 1, max: 4, step: 0.01, value: this.crop.zoom }).selectedColor(green).blockColor(green)
            .onChange((v: number) => { this.crop = pan(this.sourceSize, this.crop, v) })
          Row({ space: 10 }) {
            Button('−').fontColor(green).backgroundColor(mint).accessibilityText('缩小').width(44)
              .onClick(() => { this.crop = pan(this.sourceSize, this.crop, this.crop.zoom - 0.25) })
            Button('重置').fontColor(green).backgroundColor(mint).fontSize(14)
              .onClick(() => { this.crop = { x: 0, y: 0, zoom: 1 } })
            Button('＋').fontColor(green).backgroundColor(mint).accessibilityText('放大').width(44)
              .onClick(() => { this.crop = pan(this.sourceSize, this.crop, this.crop.zoom + 0.25) })
          }
        } else {
          Avatar({ name: this.name, avatar: this.avatar, color: this.color, diameter: Math.min(this.diameter, 144),
            memberId: this.memberId, spaceId: this.spaceId, photoId: this.photoId,
            photo: this.removing ? null : this.photo })
          Text(this.removing ? '保存后将恢复默认头像。' : this.personal ?
            '仅在围炉中显示，其他应用的头像不会改变。' : '照片会随资料一起保存。')
            .fontSize(13).fontColor('#5D736A').textAlign(TextAlign.Center)
        }
        if (this.error) {
          Text(this.error).fontColor('#AE3E34').fontSize(14)
        }
        if (this.busy) {
          LoadingProgress().width(28).height(28).color(green)
        }
        if (this.pixels || this.removing) {
          Button(this.personal ? '保存头像' : '使用此头像').width('100%').backgroundColor(green)
            .onClick(() => this.submit())
          Button('重新选择照片').width('100%').backgroundColor(mint).fontColor(green).onClick(() => this.pick())
        } else {
          Button('从相册选择').width('100%').backgroundColor(green).onClick(() => this.pick())
          if (this.photo === undefined ? this.photoId : this.photo) {
            Button('移除照片').width('100%').fontColor('#AE3E34').backgroundColor('#FBE7E2')
              .onClick(() => { this.removing = true; this.error = '' })
          }
        }
        Button('取消').fontColor(green).backgroundColor(Color.Transparent)
          .onClick(() => this.controller?.close())
      }.width('100%').padding(20).enabled(!this.busy)
    }.constraintSize({ maxHeight: '85%' }).width('100%')
      .onAreaChange((_old: Area, area: Area) => {
        const width = Number(area.width)
        const height = Number(area.height)
        if (width <= 0) return
        const byWidth = Math.max(90, width - 48)
        const limited = height > 0 ? Math.min(byWidth, height * 0.42) : byWidth
        const next = Math.round(Math.min(224, Math.max(Math.min(140, byWidth), limited)))
        if (Math.abs(next - this.diameter) >= 2) this.diameter = next
      })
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
  onCommit?: (photo: string | null) => Promise<void>
  private dialog?: CustomDialogController
  private active: boolean = true
  private saving: boolean = false

  aboutToDisappear(): void {
    this.active = false
    this.dialog?.close()
  }

  private edit(): void {
    if (this.saving || !this.active) return
    this.dialog = new CustomDialogController({
      builder: PortraitDialog({
        name: this.name, avatar: this.avatar, color: this.color, photoId: this.photoId,
        memberId: this.memberId, spaceId: this.spaceId, photo: this.photo, personal: !!this.onCommit,
        setSaving: (busy: boolean) => { this.saving = busy },
        save: async (data: string | null) => {
          if (!this.active) return
          if (this.onCommit) await this.onCommit(data)
          else this.onChange(data)
        }
      }),
      onWillDismiss: (action: DismissDialogAction) => { if (!this.saving) action.dismiss() }
    })
    this.dialog.open()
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
