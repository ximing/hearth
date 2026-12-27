// Exercise the production Journal against a temporary filesystem. Only the
// Harmony runtime bindings, native scanner/encoder and transport are stubbed.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import * as io from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = io.mkdtempSync(join(tmpdir(), 'hearth-journal-'))
after(() => io.rmSync(root, { recursive: true, force: true }))
const core = new URL('../entry/src/main/ets/core/', import.meta.url)
const source = io.readFileSync(new URL('Journal.ets', core), 'utf8')
const imports = `
import * as io from 'node:fs'
import { randomUUID } from 'node:crypto'
import { encodeManifest, decodeManifest, finalize, needsReview } from '${new URL('Manifest.ts', core)}'
import { synchronize, eligible, holdPrivate } from '${new URL('Policy.ts', core)}'

export const sim = {
  diskFull: false, blockCleanup: false, offline: false, prefsFail: false,
  switchOwnerAt: '', events: [], syncDirs: [], cancelledDirs: [],
  scanCount: 0, cleanupPreviewCount: 0,
  scan: { durationMs: 4500, parts: 1, gap: false, damagedTail: false }
}
export const owner = randomUUID()
let activeOwner = owner
export function setActiveOwner(id) { activeOwner = id }
const assertOwner = id => { if (id !== activeOwner) throw new RequestError(401, '请重新登录。') }
const preferences = {
  store: new Map(),
  getPreferencesSync() {
    return {
      putSync: (k, v) => preferences.store.set(k, v),
      getSync: (k, d) => preferences.store.has(k) ? preferences.store.get(k) : d,
      async flush() { if (sim.prefsFail) throw new Error('flush failed') }
    }
  },
  async getPreferences() {
    return {
      async put(k, v) { preferences.store.set(k, v) },
      async flush() { if (sim.prefsFail) throw new Error('flush failed') }
    }
  }
}
const fs = {
  OpenMode: { CREATE: 1, WRITE_ONLY: 2, TRUNC: 4 },
  accessSync: io.existsSync,
  async access(path) { return io.existsSync(path) },
  listFileSync: io.readdirSync,
  async listFile(path) { return io.readdirSync(path) },
  mkdirSync: path => io.mkdirSync(path, { recursive: true }),
  async mkdir(path, recursive = false) { io.mkdirSync(path, { recursive }) },
  openSync: path => ({ fd: io.openSync(path, 'w') }),
  async open(path) { return { fd: io.openSync(path, 'w') } },
  writeSync(fd, data) {
    if (sim.diskFull) throw new Error('full')
    return io.writeSync(fd, Buffer.from(data))
  },
  async write(fd, data) {
    if (sim.diskFull) throw new Error('full')
    return io.writeSync(fd, Buffer.from(data))
  },
  fsyncSync: io.fsyncSync,
  async fsync(fd) { io.fsyncSync(fd) },
  closeSync: file => io.closeSync(file.fd),
  async close(file) { io.closeSync(file.fd) },
  renameSync: io.renameSync,
  async rename(a, b) { io.renameSync(a, b) },
  statSync: io.statSync,
  async stat(path) { return io.statSync(path) },
  readTextSync: path => io.readFileSync(path, 'utf8'),
  async readText(path) { return io.readFileSync(path, 'utf8') },
  rmdirSync(path) { io.rmSync(path, { recursive: true, force: true }) },
  async rmdir(path) {
    if (sim.blockCleanup) throw new Error('stopped')
    io.rmSync(path, { recursive: true })
  }
}
const util = { generateRandomUUID: randomUUID,
  TextEncoder: class { encodeInto(s) { return new TextEncoder().encode(s) } } }
const Capture = {
  async scan() {
    sim.scanCount++
    if (sim.switchOwnerAt === 'scan') activeOwner = 'other'
    return sim.scan
  },
  async syncDir(path) { sim.syncDirs.push(path) },
  async discard(dir) {
    if (io.existsSync(dir)) io.renameSync(dir, dir + '.done')
  },
  async cleanupPreview(dir) {
    sim.cleanupPreviewCount++
    for (const f of ['/listen.wav', '/listen.tmp']) {
      if (io.existsSync(dir + f)) io.unlinkSync(dir + f)
    }
  },
  cancelExport(dir = '') { sim.cancelledDirs.push(dir) },
  async prepare(dir, _expectedMs, report) {
    sim.events.push('encode')
    if (report) report('正在导出原声 · 50%', 50)
    if (sim.switchOwnerAt === 'prepare') activeOwner = 'other'
    const path = dir + '/audio.m4a'
    io.writeFileSync(path, 'sample')
    return path
  }
}
const hash = {
  async hash() {
    if (sim.switchOwnerAt === 'hash') activeOwner = 'other'
    return 'digest'
  }
}
class CancelToken {
  constructor() { this.aborted = false; this.handlers = [] }
  onCancel(fn) { if (this.aborted) fn(); else this.handlers.push(fn) }
  offCancel(fn) { this.handlers = this.handlers.filter(h => h !== fn) }
  cancel() { if (this.aborted) return; this.aborted = true; for (const fn of this.handlers.splice(0)) fn() }
}
class RequestError extends Error {
  constructor(status, reason, canceled = false) { super(reason); this.status = status; this.canceled = canceled }
}
async function upload() { sim.events.push('put') }
async function api(path, method = 'GET', body = {}) {
  sim.events.push(method)
  if (sim.offline) throw new RequestError(503, 'offline')
  if (method === 'DELETE') return {}
  if (path.endsWith('/complete')) return { id: path.split('/')[3], status: 'done' }
  return { conversation: { id: body.id, status: 'uploading' }, uploadUrl: 'https://files.invalid/audio' }
}
`
const fixture = join(root, 'journal.mts')
io.writeFileSync(fixture, imports + source.slice(source.indexOf('interface Creation')))
const { Journal, savePreference, sim, owner, setActiveOwner } = await import(pathToFileURL(fixture))
function fresh() {
  const filesDir = io.mkdtempSync(join(root, 'user-'))
  setActiveOwner(owner)
  const journal = new Journal({ filesDir }, owner)
  sim.events = []
  sim.syncDirs = []
  sim.cancelledDirs = []
  sim.scanCount = 0
  sim.cleanupPreviewCount = 0
  sim.diskFull = sim.blockCleanup = sim.offline = sim.prefsFail = false
  sim.switchOwnerAt = ''
  sim.scan = { durationMs: 4500, parts: 1, gap: false, damagedTail: false }
  const row = journal.begin({ title: '一起去踏青', memberIds: [], settingsVersion: null })
  return { journal, row, dir: journal.dir(row.id) }
}

test('low disk recovery remains visible on refresh and must be confirmed after space is freed', async () => {
  const { journal, row } = fresh()
  sim.diskFull = true
  assert.equal((await journal.list(true))[0].state, 'recovered')
  assert.equal((await journal.list(true))[0].durationMs, 4500)
  assert.equal(journal.get(row.id).state, 'recording')
  sim.diskFull = false
  await assert.rejects(journal.send(row.id, false, () => {}, 4500))
  assert.deepEqual(sim.events, [])
  sim.scanCount = 0
  await journal.send(row.id, true, () => {}, 4500)
  // Reuses the recovery scan instead of scanning twice.
  assert.equal(sim.scanCount, 1)
  assert.equal(sim.cleanupPreviewCount, 1)
  assert.deepEqual(sim.events, ['encode', 'POST', 'put', 'POST'])
  assert.deepEqual(await journal.list(true), [])
})

test('damage discovered before export prevents both upload and stale recovery consent', async () => {
  const { journal, row } = fresh()
  journal.finish(row, sim.scan, false)
  sim.scan = { ...sim.scan, durationMs: 3200, damagedTail: true }
  await assert.rejects(journal.send(row.id, false, () => {}, 4500))
  assert.equal(journal.get(row.id).state, 'recovered')
  await assert.rejects(journal.send(row.id, true, () => {}, 4500))
  assert.deepEqual(sim.events, [])
  await journal.send(row.id, true, () => {}, 3200)
  assert.deepEqual(sim.events, ['encode', 'POST', 'put', 'POST'])
})

test('only local cleanup resumes after a completed transfer is interrupted', async () => {
  const { journal, row, dir } = fresh()
  journal.finish(row, sim.scan, false)
  sim.blockCleanup = true
  await journal.send(row.id, false, () => {}, 4500)
  assert.ok(io.existsSync(dir + '.done'))
  assert.deepEqual(await journal.list(true), [])
  sim.blockCleanup = false
  assert.deepEqual(await journal.list(true), [])
  assert.ok(!io.existsSync(dir + '.done'))
  assert.deepEqual(sim.events, ['encode', 'POST', 'put', 'POST'])
})

test('offline deletion remains retryable and can never become an upload', async () => {
  const { journal, row } = fresh()
  row.md5 = 'digest'
  journal.finish(row, sim.scan, false)
  sim.offline = true
  await assert.rejects(journal.remove(row.id))
  assert.equal((await journal.list(true))[0].state, 'deleting')
  await assert.rejects(journal.send(row.id, true, () => {}, 4500))
  sim.offline = false
  await journal.remove(row.id)
  assert.deepEqual(sim.events, ['DELETE', 'DELETE'])
  assert.deepEqual(await journal.list(true), [])
})

test('damaged metadata is quarantined without deleting audio or contacting the server', async () => {
  const { journal, dir, row } = fresh()
  io.writeFileSync(join(dir, 'record.json'), '{')
  io.writeFileSync(join(dir, 'audio.wav'), 'sample')
  assert.deepEqual(await journal.list(true), [])
  assert.ok(journal.damaged)
  await assert.rejects(journal.remove(row.id))
  assert.ok(io.existsSync(join(dir, 'audio.wav')))
  assert.deepEqual(sim.events, [])
})

test('begin and beginAsync remove empty directory when initial manifest write fails', async () => {
  const filesDir = io.mkdtempSync(join(root, 'user-begin-'))
  setActiveOwner(owner)
  const journal = new Journal({ filesDir }, owner)
  sim.diskFull = true
  assert.throws(() => journal.begin({ title: '失败', memberIds: [], settingsVersion: null }))
  await assert.rejects(journal.beginAsync({ title: '失败', memberIds: [], settingsVersion: null }))
  sim.diskFull = false
  assert.deepEqual(await journal.list(true), [])
  assert.equal(journal.damaged, false)
})

test('list(true) auto-cleans 0-byte or 44-byte empty recordings but preserves non-empty audio', async () => {
  const { journal, dir } = fresh()
  sim.scan = { durationMs: 0, parts: 0, gap: false, damagedTail: false }
  io.writeFileSync(join(dir, 'voice.wav'), Buffer.alloc(44))
  assert.deepEqual(await journal.list(true), [])
  assert.ok(!io.existsSync(dir))

  // Non-empty WAV (> 44 bytes) must NOT be auto-deleted even if scan returned 0.
  const keep = await journal.beginAsync({ title: '保留原声', memberIds: [], settingsVersion: null })
  io.writeFileSync(join(journal.dir(keep.id), 'voice.wav'), Buffer.alloc(100))
  const rows = await journal.list(true)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, keep.id)
  assert.ok(io.existsSync(journal.dir(keep.id)))
})

test('send cleans up preview files, wires cancel registration and checks owner after async steps', async () => {
  const { journal, row, dir } = fresh()
  await journal.finishAsync(row, sim.scan, false)
  io.writeFileSync(join(dir, 'listen.wav'), 'temp-preview')
  let cancelFn = null
  const cancel = { register(fn) { cancelFn = fn } }
  const labels = []
  await journal.send(row.id, false, (label, pct) => labels.push([label, pct]), 4500, cancel)
  assert.ok(!io.existsSync(join(dir, 'listen.wav')))
  assert.ok(labels.some(([, pct]) => pct === 50))
  assert.equal(typeof cancelFn, 'function')
  cancelFn()
  assert.deepEqual(sim.cancelledDirs, [dir])
  journal.cancelSend(row.id)
  assert.deepEqual(sim.cancelledDirs, [dir, dir])

  for (const step of ['scan', 'prepare', 'hash']) {
    const next = fresh()
    await next.journal.finishAsync(next.row, sim.scan, false)
    sim.switchOwnerAt = step
    await assert.rejects(next.journal.send(next.row.id, false, () => {}, 4500), /重新登录/)
    assert.ok(io.existsSync(next.dir))
  }
})

test('savePreference awaits flush and surfaces write failures', async () => {
  sim.prefsFail = false
  await savePreference({}, 'space/test', 's1')
  sim.prefsFail = true
  await assert.rejects(savePreference({}, 'space/test', 's2'), /flush failed/)
  sim.prefsFail = false
})
