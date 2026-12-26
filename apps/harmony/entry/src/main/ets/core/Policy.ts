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

export function returnCode(link: string): string {
  const match = /^hearth:\/\/auth\/callback\?code=(\d{8}|[a-zA-Z0-9_-]{43})$/.exec(link)
  return match ? match[1] : ''
}

export class Fold {
  left: number = 0
  width: number = 0
  window: number = 0
}

export class Columns {
  list: number = 0
  gap: number = 0
  constructor(width: number, fold: Fold) {
    const actual = Math.abs(fold.window - width) < 4 && fold.left >= 280 &&
      width - fold.left - fold.width >= 304 && fold.width > 0
    if (actual) {
      this.list = fold.left
      this.gap = fold.width
    } else if (width >= 600) {
      this.list = Math.min(450, Math.max(280, Math.round(width * 0.40)))
      this.gap = 1
    }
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
  persist(item: RecordItem): void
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
      holdPrivate(item, port)
      throw port.hold('云端会话已不存在。已停止自动上传。')
    }
    if (previous) {
      verify(port, item, previous)
      if (previous.status !== 'uploading') return previous
      completeOnly = item.phase === 'confirming'
    }
  }
  if (!completeOnly) {
    const destination = fresh ? item.spaceId ?? null : null
    const result = await port.create(destination)
    verify(port, item, result.conversation)
    item.phase = 'issued'
    item.state = 'pending'
    port.persist(item)
    if (!result.uploadUrl) {
      if (result.conversation.status === 'uploading') throw port.hold('暂时未取得上传地址。')
      return result.conversation
    }
    await port.put(result.uploadUrl)
    item.phase = 'confirming'
    port.persist(item)
  }
  const result = await port.complete()
  verify(port, item, result)
  if (result.status === 'uploading') throw port.hold('等待云端确认。')
  return result
}

export function holdPrivate(item: RecordItem, port: SyncPort): void {
  item.phase = 'held'
  item.state = 'recovered'
  item.spaceId = null
  item.spaceName = null
  item.partnerName = null
  port.persist(item)
}
