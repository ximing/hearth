import type { Conversation, Space, Draft, Detail } from './Model'

export function audience(space: Space | null): string {
  if (!space) return '个人空间 · 仅自己可见。'
  const who = space.partnerName ? '「' + space.partnerName + '」' : '日后接受邀请的人'
  return '「' + space.name + '」中，' + who + '可回听原声、查看逐字稿和总结。'
}

export function sameSpace(selected: Space | null, available: Space[]): boolean {
  if (!selected) return true
  const current = available.find((row: Space) => row.id === selected.id)
  return !!current && selected.name === current.name && selected.partnerName === current.partnerName
}

export function canMove(row: Conversation): boolean {
  return !row.readOnly && row.status !== 'uploading'
}

export function inviteCode(raw: string): string {
  const code = raw.toUpperCase().replace(/[\s-]+/g, '')
  return /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/.test(code) ? code : ''
}

export const callbackPrefix = 'hearth://auth/callback?'

export function loginDigits(value: string): string {
  return value.replace(/[０-９]/g, (digit: string) => String(digit.charCodeAt(0) - 65296))
    .replace(/[\s-]+/g, '')
}

export function completePin(value: string): boolean {
  return /^[0-9]{8}$/.test(value)
}

export function returnCode(link: string): string {
  if (!link.startsWith(callbackPrefix)) return ''
  const match = /^code=(\d{8}|[a-zA-Z0-9_-]{43})$/.exec(link.slice(callbackPrefix.length))
  return match ? match[1] : ''
}

export interface Hinge {
  start: number
  size: number
}

export class Fold {
  window: number = 0
  tall: number = 0
  vertical: Hinge[] = []
  horizontal: Hinge[] = []
}

// Keep the same component tree while the axes or number of panels change.
// On a tri-fold the third pane stays clear of the detail form and keyboard.
export class Columns {
  list: number = 0
  gap: number = 0
  stacked: boolean = false
  extra: number = 0
  extraGap: number = 0

  constructor(width: number, fold: Fold, height: number = 0) {
    if (height > 0 && Math.abs(fold.tall - height) < 4 &&
      this.fit(height, fold.horizontal, 230, 250)) {
      this.stacked = true
    } else if (Math.abs(fold.window - width) < 4 && this.fit(width, fold.vertical, 280, 304)) {
      return
    } else if (width >= 600) {
      this.list = Math.min(450, Math.max(280, Math.round(width * 0.40)))
      this.gap = 1
    }
  }

  private fit(size: number, creases: Hinge[], minimum: number, detail: number): boolean {
    const hinges = creases.filter((h: Hinge) => h.size > 0 && h.start > 0 && h.start + h.size < size)
      .sort((a: Hinge, b: Hinge) => a.start - b.start)
    if (!hinges.length) return false
    const first = hinges[0]
    const last = hinges[hinges.length - 1]
    const middle = last.start - first.start - first.size
    if (first.start < minimum) return false
    if (middle >= detail) {
      this.extraGap = last.size
      this.extra = size - last.start - last.size
    } else if (size - last.start - last.size < detail) {
      return false
    }
    this.list = first.start
    this.gap = this.extra ? first.size : last.start + last.size - first.start
    return true
  }
}

export interface RecordItem extends Draft {
  id: string
  startedAt: string
  durationMs: number
  parts: number
  gap: boolean
  state: string
  phase: string
  md5: string
  sizeBytes: number
}

export function timeline(local: RecordItem[], remote: Conversation[], space: string, all: boolean): Conversation[] {
  const rows = remote.filter((row: Conversation) => !local.some((item: RecordItem) => item.id === row.id))
  for (const item of local) {
    if (item.state === 'recording' || item.state === 'deleting') continue
    rows.push({ id: item.id, title: item.title, startedAt: item.startedAt, durationMs: item.durationMs,
      memberIds: item.memberIds, status: 'uploading', error: null, stale: false, updatedAt: item.startedAt,
      spaceId: item.spaceId, spaceName: item.spaceName })
  }
  return rows.filter((row: Conversation) => all || (row.spaceId || '') === space)
    .sort((a: Conversation, b: Conversation) => b.startedAt.localeCompare(a.startedAt))
}

export function eligible(item: RecordItem, confirmed: boolean): boolean {
  return !item.gap && item.durationMs > 0 && (item.state === 'pending' ||
    (item.state === 'recovered' && confirmed)) && (item.phase !== 'held' || confirmed)
}

export interface UploadResult { conversation: Detail; uploadUrl: string | null }
export interface SyncPort {
  persist(item: RecordItem): void | Promise<void>
  read(): Promise<Detail | null>
  create(spaceId: string | null): Promise<UploadResult>
  put(url: string): Promise<void>
  complete(): Promise<Detail>
  hold(reason: string): Error
}

function verify(port: SyncPort, item: RecordItem, result: Detail): void {
  if (result.readOnly || result.id !== item.id || !result.status ||
    (result.status === 'uploading' && result.spaceId && result.spaceId !== item.spaceId)) {
    throw port.hold('云端会话或空间不匹配，已保留原声。')
  }
}

// Save an intent before sending any bytes. A retry may renew the signed URL,
// but must never recreate a deleted conversation or re-open an old share.
export async function synchronize(item: RecordItem, port: SyncPort, confirmed: boolean): Promise<Detail> {
  if (!eligible(item, confirmed)) throw port.hold('请检查本机原声。')
  const restoring = item.phase === 'held'
  const fresh = item.phase === ''
  let completeOnly = false
  if (!fresh) {
    const previous = await port.read()
    if (!previous && !restoring) {
      await holdPrivate(item, port)
      throw port.hold('云端会话已不存在。已停止自动上传。')
    }
    if (previous) {
      verify(port, item, previous)
      if (previous.status !== 'uploading') return previous
      completeOnly = item.phase === 'confirming'
    }
  }
  if (!completeOnly) {
    let destination = fresh ? item.spaceId ?? null : null
    if (destination) {
      // Offline before the first request is safe to retry. Once a shared
      // creation may have reached the server, never recreate that share
      // after a lost response, process exit or failed local receipt write.
      const previous = await port.read()
      if (previous) {
        verify(port, item, previous)
        if (previous.status !== 'uploading') return previous
        destination = null
      }
      item.phase = 'creating'
      await port.persist(item)
    }
    const result = await port.create(destination)
    verify(port, item, result.conversation)
    item.phase = 'issued'
    item.state = 'pending'
    await port.persist(item)
    if (!result.uploadUrl) {
      if (result.conversation.status === 'uploading') throw port.hold('暂时未取得上传地址。')
      return result.conversation
    }
    await port.put(result.uploadUrl)
    item.phase = 'confirming'
    await port.persist(item)
  }
  const result = await port.complete()
  verify(port, item, result)
  if (result.status === 'uploading') throw port.hold('等待云端确认。')
  return result
}

export async function holdPrivate(item: RecordItem, port: SyncPort): Promise<void> {
  item.phase = 'held'
  item.state = 'recovered'
  item.spaceId = null
  item.spaceName = null
  item.partnerName = null
  await port.persist(item)
}
