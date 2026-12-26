import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeManifest, decodeManifest, finalize, needsReview } from '../entry/src/main/ets/core/Manifest.ts'
import { recordingAction, RECORDING_LIMIT_MS } from '../entry/src/main/ets/core/Reminder.ts'
import { eligible } from '../entry/src/main/ets/core/Policy.ts'

const scan = { durationMs: 4400, parts: 1, damagedTail: false, gap: false }
const item = (overrides = {}) => ({
  id: 'one', state: 'pending', phase: '', title: '周末散步 🎈', startedAt: new Date().toISOString(),
  durationMs: 4400, parts: 1, gap: false, md5: '', sizeBytes: 0, memberIds: ['a'], ...overrides
})

test('manifest round trip preserves Unicode and checks owner, identity and corruption', () => {
  const original = item()
  const text = encodeManifest('me', original)
  assert.deepEqual(decodeManifest(text, 'me', 'one'), original)
  for (const bad of [text.replace('散步', '打球'), text.slice(0, -1), text.replace('pending', 'deleting'),
    text.replace('version', 'schema'), encodeManifest('me', item({ state: 'unknown' }))]) {
    assert.throws(() => decodeManifest(bad, 'me', 'one'))
  }
  assert.throws(() => decodeManifest(text, 'other', 'one'))
  assert.throws(() => decodeManifest(text, 'me', 'two'))
})

test('old unsigned manifests are readable without consenting to a background upload', () => {
  const row = decodeManifest(JSON.stringify(item()), 'me', 'one')
  assert.equal(row.state, 'recovered')
  assert.ok(!eligible(row, false))
  const deleting = item({ state: 'deleting' })
  assert.equal(decodeManifest(JSON.stringify(deleting), 'me', 'one').state, 'deleting')
})

test('five hours auto-finishes but simultaneous microphone failure requires recovery', () => {
  assert.equal(recordingAction('recording', 4000), 'continue')
  assert.equal(recordingAction('paused', 4000), 'pause')
  assert.equal(recordingAction('recording', RECORDING_LIMIT_MS), 'finish')
  assert.equal(recordingAction('limit', RECORDING_LIMIT_MS), 'finish')
  assert.equal(recordingAction('interrupted', RECORDING_LIMIT_MS), 'recover')
  assert.equal(recordingAction('unknown', 4000), 'recover')
  const row = item()
  finalize(row, scan, true)
  assert.ok(!eligible(row, false) && eligible(row, true))
})

test('changed scan blocks even a manual pending retry until the new duration has been confirmed', () => {
  const row = item()
  assert.ok(!needsReview(row, scan, false))
  const short = { ...scan, durationMs: 4200, damagedTail: true }
  assert.ok(needsReview(row, short, true))
  assert.ok(needsReview(row, { ...scan, damagedTail: true }, true))
  finalize(row, short, true)
  assert.equal(row.state, 'recovered')
  assert.ok(needsReview(row, short, false))
  assert.ok(!needsReview(row, short, true))
  for (const invalid of [{ gap: true }, { parts: 2 }, { parts: 0 }, { durationMs: 0 }]) {
    assert.ok(needsReview(row, { ...short, ...invalid }, true))
  }
})

test('a verified gap is sticky, and completed receipts never reenter sync', () => {
  const row = item()
  finalize(row, { ...scan, parts: 2 }, false)
  finalize(row, scan, false)
  assert.ok(row.gap)
  assert.ok(!eligible(row, true))
  assert.ok(!eligible(item({ state: 'done' }), true))
})
