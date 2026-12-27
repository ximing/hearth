import { fileIo as fs, hash } from '@kit.CoreFileKit'
import { util } from '@kit.ArkTS'
import { common } from '@kit.AbilityKit'
import { preferences } from '@kit.ArkData'
import { api, upload, assertOwner, CancelToken, RequestError } from './Api'
import { Capture, CaptureScan } from './Capture'
import { encodeManifest, decodeManifest, finalize, needsReview } from './Manifest'
import { Draft, Detail } from './Model'
import { RecordItem, SyncPort, UploadResult, synchronize, eligible, holdPrivate } from './Policy'

interface Creation extends Draft {
  id: string
  startedAt: string
  durationMs: number
  sizeBytes: number
  md5: string
}

export interface CancelRegistration {
  register(fn: () => void): void
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

export function preference(context: common.UIAbilityContext, key: string, value?: string): string {
  const prefs = preferences.getPreferencesSync(context, { name: 'hearth' })
  if (value !== undefined) {
    prefs.putSync(key, value)
    prefs.flush().catch(() => {})
  }
  return prefs.getSync(key, '') as string
}

export async function savePreference(context: common.UIAbilityContext, key: string, value: string): Promise<void> {
  const prefs = await preferences.getPreferences(context, { name: 'hearth' })
  await prefs.put(key, value)
  await prefs.flush()
}

export class Journal {
  readonly owner: string
  damaged: boolean = false
  private root: string

  constructor(context: common.UIAbilityContext, owner: string) {
    if (!uuid.test(owner)) throw new RequestError(401, '请重新登录。')
    this.owner = owner
    this.root = context.filesDir + '/recordings/' + owner
    if (!fs.accessSync(this.root)) fs.mkdirSync(this.root, true)
  }

  dir(id: string): string {
    if (!uuid.test(id)) throw new RequestError(422, '本机录音编号异常。')
    return this.root + '/' + id
  }

  cancelSend(id: string): void {
    Capture.cancelExport(this.dir(id))
  }

  begin(draft: Draft): RecordItem {
    assertOwner(this.owner)
    const row: RecordItem = {
      id: util.generateRandomUUID(), startedAt: new Date().toISOString(), durationMs: 0, parts: 0, gap: false,
      title: draft.title, memberIds: draft.memberIds, settingsVersion: draft.settingsVersion,
      spaceId: draft.spaceId, spaceName: draft.spaceName, partnerName: draft.partnerName,
      state: 'recording', phase: '', md5: '', sizeBytes: 0
    }
    const dir = this.dir(row.id)
    fs.mkdirSync(dir)
    try {
      this.write(row)
    } catch (e) {
      try { fs.rmdirSync(dir) } catch {}
      throw e as Error
    }
    Capture.syncDir(dir).catch(() => {})
    Capture.syncDir(this.root).catch(() => {})
    return row
  }

  async beginAsync(draft: Draft): Promise<RecordItem> {
    assertOwner(this.owner)
    const row: RecordItem = {
      id: util.generateRandomUUID(), startedAt: new Date().toISOString(), durationMs: 0, parts: 0, gap: false,
      title: draft.title, memberIds: draft.memberIds, settingsVersion: draft.settingsVersion,
      spaceId: draft.spaceId, spaceName: draft.spaceName, partnerName: draft.partnerName,
      state: 'recording', phase: '', md5: '', sizeBytes: 0
    }
    const dir = this.dir(row.id)
    await fs.mkdir(dir)
    try {
      await this.writeAsync(row)
      await Capture.syncDir(this.root)
    } catch (e) {
      try { await fs.rmdir(dir) } catch {}
      throw e as Error
    }
    return row
  }

  write(row: RecordItem): void {
    assertOwner(this.owner)
    const path = this.dir(row.id) + '/record.json'
    const body = encodeManifest(this.owner, row)
    const bytes = new util.TextEncoder().encodeInto(body)
    const slice = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const file = fs.openSync(path + '.next', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
    try {
      if (fs.writeSync(file.fd, slice) !== bytes.byteLength) throw new Error()
      fs.fsyncSync(file.fd)
    } finally {
      fs.closeSync(file)
    }
    fs.renameSync(path + '.next', path)
    if (fs.readTextSync(path) !== body) throw new RequestError(422, '录音清单未写入，请检查存储。')
  }

  async writeAsync(row: RecordItem): Promise<void> {
    assertOwner(this.owner)
    const dir = this.dir(row.id)
    const path = dir + '/record.json'
    const body = encodeManifest(this.owner, row)
    const bytes = new util.TextEncoder().encodeInto(body)
    const slice = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const file = await fs.open(path + '.next', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
    try {
      if (await fs.write(file.fd, slice) !== bytes.byteLength) throw new Error()
      await fs.fsync(file.fd)
    } finally {
      await fs.close(file)
    }
    await fs.rename(path + '.next', path)
    await Capture.syncDir(dir)
    if (await fs.readText(path) !== body) throw new RequestError(422, '录音清单未写入，请检查存储。')
  }

  finish(row: RecordItem, scan: CaptureScan, interrupted: boolean): void {
    finalize(row, scan, interrupted)
    this.write(row)
  }

  async finishAsync(row: RecordItem, scan: CaptureScan, interrupted: boolean): Promise<void> {
    finalize(row, scan, interrupted)
    await this.writeAsync(row)
  }

  get(id: string): RecordItem {
    assertOwner(this.owner)
    try { return decodeManifest(fs.readTextSync(this.dir(id) + '/record.json'), this.owner, id) }
    catch { throw new RequestError(422, '本机录音清单异常，已隔离原件。') }
  }

  async readAsync(id: string): Promise<RecordItem> {
    assertOwner(this.owner)
    try { return decodeManifest(await fs.readText(this.dir(id) + '/record.json'), this.owner, id) }
    catch { throw new RequestError(422, '本机录音清单异常，已隔离原件。') }
  }

  private async isEmptyRecording(dir: string): Promise<boolean> {
    if (await fs.access(dir + '/audio.m4a')) return false
    if (await fs.access(dir + '/voice.wav')) {
      const info = await fs.stat(dir + '/voice.wav')
      if (info.size > 44) return false
    }
    return true
  }

  // First persist completion. Rename the entire directory before recursively
  // deleting it so partial cleanup can never be mistaken for a live transfer.
  private async discard(row: RecordItem): Promise<void> {
    assertOwner(this.owner)
    if (row.state !== 'done') {
      row.state = 'done'
      await this.writeAsync(row)
    }
    const dir = this.dir(row.id)
    try {
      await Capture.discard(dir)
      await fs.rmdir(dir + '.done')
      await Capture.syncDir(this.root)
    } catch { /* next list() resumes local cleanup only */ }
  }

  async list(recover: boolean): Promise<RecordItem[]> {
    const list: RecordItem[] = []
    this.damaged = false
    const entries = await fs.listFile(this.root)
    for (const id of entries) {
      try {
        if (id.endsWith('.done') && uuid.test(id.slice(0, -5))) {
          assertOwner(this.owner)
          try {
            await fs.rmdir(this.root + '/' + id)
            await Capture.syncDir(this.root)
          } catch {}
          continue
        }
        if (!uuid.test(id)) continue
        const row = await this.readAsync(id)
        if (row.state === 'done') { await this.discard(row); continue }
        if (recover && row.state === 'recording') {
          const dir = this.dir(id)
          const scan = await Capture.scan(dir)
          assertOwner(this.owner)
          if (!scan.durationMs && !scan.parts && !scan.gap && !scan.damagedTail &&
            await this.isEmptyRecording(dir)) {
            await this.discard(row)
            continue
          }
          finalize(row, scan, true)
          // A full disk must not prevent playback of the surviving audio.
          try { await this.writeAsync(row) } catch { this.damaged = true }
        }
        if (row.state !== 'recording') list.push(row)
      } catch {
        assertOwner(this.owner)
        this.damaged = true
      }
    }
    return list.sort((a: RecordItem, b: RecordItem) => b.startedAt.localeCompare(a.startedAt))
  }

  async remove(id: string): Promise<void> {
    const row = await this.readAsync(id)
    if (row.state === 'done') { await this.discard(row); return }
    row.state = 'deleting'
    await this.writeAsync(row)
    if (row.md5 && row.phase !== 'held') {
      try { await api<Object>('/api/conversations/' + id, 'DELETE') } catch (e) {
        if (!(e instanceof RequestError && e.status === 404)) throw e as Error
      }
    }
    assertOwner(this.owner)
    await this.discard(row)
  }

  // The caller serializes all uploads and deletes for this recording ID.
  async send(
    id: string,
    confirmed: boolean,
    report: (label: string, percent?: number) => void,
    expectedMs: number,
    cancel?: CancelRegistration
  ): Promise<Detail> {
    const dir = this.dir(id)
    const token = new CancelToken()
    let cancelled = false
    if (cancel) {
      cancel.register(() => {
        cancelled = true
        token.cancel()
        Capture.cancelExport(dir)
      })
    }
    const row = await this.readAsync(id)
    let scan: CaptureScan | null = null
    // A previous recovery scan may have run while the disk was full.
    // Re-read the audio before accepting that specific recovery confirmation.
    if (confirmed && row.state === 'recording') {
      scan = await Capture.scan(dir)
      assertOwner(this.owner)
      await this.finishAsync(row, scan, true)
    }
    if (row.durationMs !== expectedMs || !eligible(row, confirmed)) throw new RequestError(422, '请先检查原声。')
    if (!scan) {
      scan = await Capture.scan(dir)
      assertOwner(this.owner)
    }
    if (needsReview(row, scan, confirmed)) {
      await this.finishAsync(row, scan, true)
      throw new RequestError(422, '原声校验结果有变化，已停止同步。请先回听本机录音。')
    }
    if (cancelled) throw new RequestError(422, '导出已取消，本机原声已保留。')
    await Capture.cleanupPreview(dir)
    assertOwner(this.owner)
    if (cancelled) throw new RequestError(422, '导出已取消，本机原声已保留。')
    report('正在导出原声', 0)
    let path: string
    try { path = await Capture.prepare(dir, row.durationMs, report) } catch (e) {
      throw new RequestError(422, e instanceof Error && /[一-龥]/.test(e.message) && !e.message.includes('/') ?
        e.message : '本机原声仍保留，请检查可用空间后重试导出。')
    }
    assertOwner(this.owner)
    if (cancelled) throw new RequestError(422, '导出已取消，本机原声已保留。')
    const digest = (await hash.hash(path, 'md5')).toLowerCase()
    assertOwner(this.owner)
    if (cancelled) throw new RequestError(422, '导出已取消，本机原声已保留。')
    const size = (await fs.stat(path)).size
    if (!size || !digest || (row.md5 && (row.md5 !== digest || row.sizeBytes !== size))) {
      throw new RequestError(422, '文件与首次上传不一致。已停止补传并保留本机原声。')
    }
    row.md5 = digest
    row.sizeBytes = size
    await this.writeAsync(row)
    const port = new Transfer(this, row, path, report, token)
    let result: Detail
    try {
      result = await synchronize(row, port, confirmed)
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) {
        await holdPrivate(row, port)
        throw port.hold('找不到原会话，请检查是否已在其他设备删除。')
      }
      throw e as Error
    }
    assertOwner(this.owner)
    await this.discard(row)
    return result
  }
}

class Transfer implements SyncPort {
  private journal: Journal
  private row: RecordItem
  private path: string
  private route: string
  private report: (label: string, percent?: number) => void
  private token: CancelToken

  constructor(
    journal: Journal,
    row: RecordItem,
    path: string,
    report: (label: string, percent?: number) => void,
    token: CancelToken
  ) {
    this.journal = journal
    this.row = row
    this.path = path
    this.route = '/api/conversations/' + row.id
    this.report = report
    this.token = token
  }

  hold(reason: string): Error { return new RequestError(422, reason) }
  async persist(item: RecordItem): Promise<void> { await this.journal.writeAsync(item) }

  async read(): Promise<Detail | null> {
    this.report('核对云端会话')
    assertOwner(this.journal.owner)
    try { return await api<Detail>(this.route, 'GET', undefined, this.token) } catch (e) {
      if (e instanceof RequestError && e.status === 404) return null
      throw e as Error
    }
  }

  async create(spaceId: string | null): Promise<UploadResult> {
    assertOwner(this.journal.owner)
    const row = this.row
    const body: Creation = {
      id: row.id, title: row.title, startedAt: row.startedAt, durationMs: row.durationMs,
      sizeBytes: row.sizeBytes, memberIds: row.memberIds, md5: row.md5,
      settingsVersion: row.settingsVersion, spaceId
    }
    this.report('准备同步')
    return api<UploadResult>('/api/conversations', 'POST', body, this.token)
  }

  async put(url: string): Promise<void> {
    assertOwner(this.journal.owner)
    this.report('正在上传原声')
    await upload(url, this.path, this.token)
  }

  async complete(): Promise<Detail> {
    this.report('等待云端确认')
    assertOwner(this.journal.owner)
    try { return await api<Detail>(this.route + '/complete', 'POST', undefined, this.token) } catch (e) {
      if (e instanceof RequestError && (e.status === 409 || e.status >= 500)) {
        this.row.phase = 'issued'
        await this.persist(this.row)
      }
      throw e as Error
    }
  }
}
