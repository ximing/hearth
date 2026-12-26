import { fileIo as fs, hash } from '@kit.CoreFileKit'
import { util } from '@kit.ArkTS'
import { common } from '@kit.AbilityKit'
import { preferences } from '@kit.ArkData'
import { api, upload, assertOwner, RequestError } from './Api'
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

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i

export function preference(context: common.UIAbilityContext, key: string, value?: string): string {
  const prefs = preferences.getPreferencesSync(context, { name: 'hearth' })
  if (value !== undefined) {
    prefs.putSync(key, value)
    prefs.flush().catch(() => {})
  }
  return prefs.getSync(key, '') as string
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

  begin(draft: Draft): RecordItem {
    assertOwner(this.owner)
    const row: RecordItem = {
      id: util.generateRandomUUID(), startedAt: new Date().toISOString(), durationMs: 0, parts: 0, gap: false,
      title: draft.title, memberIds: draft.memberIds, settingsVersion: draft.settingsVersion,
      spaceId: draft.spaceId, spaceName: draft.spaceName, partnerName: draft.partnerName,
      state: 'recording', phase: '', md5: '', sizeBytes: 0
    }
    fs.mkdirSync(this.dir(row.id))
    this.write(row)
    return row
  }

  write(row: RecordItem): void {
    assertOwner(this.owner)
    const path = this.dir(row.id) + '/record.json'
    const body = encodeManifest(this.owner, row)
    const bytes = new util.TextEncoder().encodeInto(body)
    const file = fs.openSync(path + '.next', fs.OpenMode.CREATE | fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
    try {
      if (fs.writeSync(file.fd, bytes.buffer) !== bytes.byteLength) throw new Error()
      fs.fsyncSync(file.fd)
    } finally {
      fs.closeSync(file)
    }
    fs.renameSync(path + '.next', path)
    if (fs.readTextSync(path) !== body) throw new RequestError(422, '录音清单未写入，请检查存储。')
  }

  finish(row: RecordItem, scan: CaptureScan, interrupted: boolean): void {
    finalize(row, scan, interrupted)
    this.write(row)
  }

  get(id: string): RecordItem {
    assertOwner(this.owner)
    try { return decodeManifest(fs.readTextSync(this.dir(id) + '/record.json'), this.owner, id) }
    catch { throw new RequestError(422, '本机录音清单异常，已隔离原件。') }
  }

  // First persist completion. Rename the entire directory before recursively
  // deleting it so partial cleanup can never be mistaken for a live transfer.
  private async discard(row: RecordItem): Promise<void> {
    assertOwner(this.owner)
    if (row.state !== 'done') {
      row.state = 'done'
      this.write(row)
    }
    const dir = this.dir(row.id)
    try {
      fs.renameSync(dir, dir + '.done')
      await fs.rmdir(dir + '.done')
    } catch { /* next list() resumes local cleanup only */ }
  }

  async list(recover: boolean): Promise<RecordItem[]> {
    const list: RecordItem[] = []
    this.damaged = false
    for (const id of fs.listFileSync(this.root)) {
      try {
        if (id.endsWith('.done') && uuid.test(id.slice(0, -5))) {
          assertOwner(this.owner)
          try { await fs.rmdir(this.root + '/' + id) } catch {}
          continue
        }
        if (!uuid.test(id)) continue
        const row = this.get(id)
        if (row.state === 'done') { await this.discard(row); continue }
        if (recover && row.state === 'recording') {
          const scan = await Capture.scan(this.dir(id))
          finalize(row, scan, true)
          // A full disk must not prevent playback of the surviving audio.
          try { this.write(row) } catch { this.damaged = true }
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
    const row = this.get(id)
    if (row.state === 'done') { await this.discard(row); return }
    row.state = 'deleting'
    this.write(row)
    if (row.md5 && row.phase !== 'held') {
      try { await api<Object>('/api/conversations/' + id, 'DELETE') } catch (e) {
        if (!(e instanceof RequestError && e.status === 404)) throw e as Error
      }
    }
    assertOwner(this.owner)
    await this.discard(row)
  }

  // The caller serializes all uploads and deletes for this recording ID.
  async send(id: string, confirmed: boolean, report: (label: string) => void, expectedMs: number): Promise<Detail> {
    const row = this.get(id)
    // A previous recovery scan may have run while the disk was full.
    // Re-read the audio before accepting that specific recovery confirmation.
    if (confirmed && row.state === 'recording') {
      this.finish(row, await Capture.scan(this.dir(id)), true)
    }
    if (row.durationMs !== expectedMs || !eligible(row, confirmed)) throw new RequestError(422, '请先检查原声。')
    const scan = await Capture.scan(this.dir(id))
    if (needsReview(row, scan, confirmed)) {
      this.finish(row, scan, true)
      throw new RequestError(422, '原声校验结果有变化，已停止同步。请先回听本机录音。')
    }
    report('正在导出原声')
    let path: string
    try { path = await Capture.prepare(this.dir(id), row.durationMs, report) } catch (e) {
      throw new RequestError(422, e instanceof Error && /[一-龥]/.test(e.message) && !e.message.includes('/') ?
        e.message : '本机原声仍保留，请检查可用空间后重试导出。')
    }
    const digest = (await hash.hash(path, 'md5')).toLowerCase()
    const size = fs.statSync(path).size
    if (!size || !digest || (row.md5 && (row.md5 !== digest || row.sizeBytes !== size))) {
      throw new RequestError(422, '文件与首次上传不一致。已停止补传并保留本机原声。')
    }
    row.md5 = digest
    row.sizeBytes = size
    this.write(row)
    const port = new Transfer(this, row, path, report)
    let result: Detail
    try {
      result = await synchronize(row, port, confirmed)
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) {
        holdPrivate(row, port)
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
  private report: (label: string) => void

  constructor(journal: Journal, row: RecordItem, path: string, report: (label: string) => void) {
    this.journal = journal
    this.row = row
    this.path = path
    this.route = '/api/conversations/' + row.id
    this.report = report
  }

  hold(reason: string): Error { return new RequestError(422, reason) }
  persist(item: RecordItem): void { this.journal.write(item) }

  async read(): Promise<Detail | null> {
    this.report('核对云端会话')
    assertOwner(this.journal.owner)
    try { return await api<Detail>(this.route) } catch (e) {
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
    return api<UploadResult>('/api/conversations', 'POST', body)
  }

  async put(url: string): Promise<void> {
    assertOwner(this.journal.owner)
    this.report('正在上传原声')
    await upload(url, this.path)
  }

  async complete(): Promise<Detail> {
    this.report('等待云端确认')
    assertOwner(this.journal.owner)
    try { return await api<Detail>(this.route + '/complete', 'POST') } catch (e) {
      if (e instanceof RequestError && (e.status === 409 || e.status >= 500)) {
        this.row.phase = 'issued'
        this.persist(this.row)
      }
      throw e as Error
    }
  }
}
