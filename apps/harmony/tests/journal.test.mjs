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

export const sim = { diskFull: false, blockCleanup: false, offline: false, events: [],
  scan: { durationMs: 4500, parts: 1, gap: false, damagedTail: false } }
export const owner = randomUUID()
const assertOwner = id => { if (id !== owner) throw new Error('wrong account') }
const fs = {
  OpenMode: {}, accessSync: io.existsSync, listFileSync: io.readdirSync,
  mkdirSync: path => io.mkdirSync(path, { recursive: true }),
  openSync: path => ({ fd: io.openSync(path, 'w') }),
  writeSync(fd, data) {
    if (sim.diskFull) throw new Error('full')
    return io.writeSync(fd, Buffer.from(data))
  },
  fsyncSync: io.fsyncSync, closeSync: file => io.closeSync(file.fd),
  renameSync: io.renameSync, statSync: io.statSync, readTextSync: path => io.readFileSync(path, 'utf8'),
  async rmdir(path) {
    if (sim.blockCleanup) throw new Error('stopped')
    io.rmSync(path, { recursive: true })
  }
}
const util = { generateRandomUUID: randomUUID,
  TextEncoder: class { encodeInto(s) { return new TextEncoder().encode(s) } } }
const Capture = {
  async scan() { return sim.scan },
  async prepare(dir) {
    sim.events.push('encode')
    const path = dir + '/audio.m4a'
    io.writeFileSync(path, 'sample')
    return path
  }
}
const hash = { async hash() { return 'digest' } }
class RequestError extends Error {
  constructor(status, reason) { super(reason); this.status = status }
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
const { Journal, sim, owner } = await import(pathToFileURL(fixture))
function fresh() {
  const filesDir = io.mkdtempSync(join(root, 'user-'))
  const journal = new Journal({ filesDir }, owner)
  sim.events = []
  sim.diskFull = sim.blockCleanup = sim.offline = false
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
  await journal.send(row.id, true, () => {}, 4500)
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
