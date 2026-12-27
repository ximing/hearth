import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canEdit, coverage, lineEdit, scope, SentenceTracker, titleDecision, titleLimit, titleOf, Transcript, updating,
} from '../entry/src/main/ets/core/ReviewState.ts'

const owner = { id: 'id', title: '周末', status: 'done', readOnly: false }
const base = { id: 's1', speaker: 'A', startMs: 0, endMs: 1200, text: '原话', memberId: 'a' }
const people = [{ id: 'a', name: '妈妈', photoId: 'private' }, { id: 'b', name: '妈妈' }]

test('title defaults and long legacy names agree with the mobile client', () => {
  assert.equal(titleOf('   '), '围炉时光')
  assert.equal(titleLimit('字'.repeat(64)), 64)
  assert.equal(titleLimit('字'.repeat(65)), 200)
  assert.equal(titleDecision(owner, owner, '字'.repeat(65)), 'invalid')
  assert.equal(titleDecision(owner, owner, '周六'), 'patch')
})

test('title preflight rejects an inaccessible, unsynced or different recording', () => {
  for (const changes of [{ readOnly: true }, { id: 'another' }, { status: 'uploading' }]) {
    assert.equal(titleDecision(owner, { ...owner, ...changes }, '周六'), 'denied')
  }
  assert.equal(canEdit({ ...owner, readOnly: true }), false)
  assert.equal(canEdit({ ...owner, status: 'uploading' }), false)
  assert.equal(updating({ ...owner, status: 'summarizing' }), true)
})

test('title preflight prompts on a new audience, renamed space or intervening title', () => {
  const shared = { ...owner, spaceId: 'shared', spaceName: '周末计划' }
  assert.equal(titleDecision(owner, shared, '周六'), 'space')
  assert.equal(titleDecision(shared, owner, '周六'), 'space')
  assert.equal(titleDecision(shared, { ...shared, spaceName: '家庭' }, '周六'), 'space')
  assert.equal(titleDecision(owner, { ...owner, title: '周日' }, '周六'), 'title')
  assert.equal(titleDecision(owner, { ...owner, title: '周六' }, ' 周六 '), 'saved')
  assert.match(scope({ ...shared, readOnly: true, ownerName: '小王' }), /小王发起 · 只读/)
})

test('shared transcript never uses account members, photos or owner controls', () => {
  const transcript = new Transcript([{...base, speakerName: '小林'},
    {...base, id: 's2', speakerName: '小宋'}], people, true)
  assert.deepEqual(transcript.voices.map((v) => v.label), ['小林', '小宋'])
  assert.equal(transcript.voices[0].member, undefined)
  assert.equal(transcript.samples.length, 0)
  assert.equal(transcript.unassigned, false)
  assert.equal(transcript.matching(transcript.voices[0].key).length, 1)
})

test('speaker identity and duplicate names survive filtering and single-line correction', () => {
  const edited = { ...base, id: 's2', memberId: 'b', startMs: 2000, endMs: 4000 }
  const transcript = new Transcript([base, edited, { ...base, id: 's3', memberId: null, speaker: '?' }], people, false)
  assert.deepEqual(transcript.voices.map((v) => v.label), ['妈妈 · 1', '妈妈 · 2', '未识别'])
  assert.equal(transcript.samples[0].line.id, 's2')
  assert.equal(transcript.unassigned, true)
  assert.equal(transcript.matching('member/b')[0].voice, transcript.voices[1])
  assert.deepEqual(transcript.citations(['missing', 's2']).map((r) => r.line), [edited])
})

test('text-only correction does not override a future group assignment', () => {
  assert.equal(lineEdit(base, 'a', ' 原话 '), null)
  assert.deepEqual(lineEdit(base, 'a', ' 修正 '), { sentenceId: 's1', text: '修正' })
  assert.deepEqual(lineEdit(base, null, base.text), { sentenceId: 's1', memberId: null })
  assert.deepEqual(lineEdit(base, 'b', '修正'), { sentenceId: 's1', memberId: 'b', text: '修正' })
})

test('speech coverage clips, sorts and deduplicates overlaps without mutating lines', () => {
  const lines = [
    { startMs: 3500, endMs: 5000 },
    { startMs: -500, endMs: 800 },
    { startMs: 300, endMs: 1500 },
    { startMs: 10, endMs: 5 },
    { startMs: NaN, endMs: 2400 },
  ]
  assert.deepEqual(coverage(lines, 4000, 4), [1, 0.5, 0, 0.5])
  assert.equal(lines[0].startMs, 3500)
  assert.deepEqual(coverage(lines, 0), [])
  assert.deepEqual(coverage([], 3000), [])
})

test('SentenceTracker matches linear find across overlapping, nested, gapped and boundary timestamps', () => {
  const linear = (lines, ms) => {
    if (ms < 0 || !Number.isFinite(ms)) return ''
    return lines.find((line) => line.startMs <= ms && line.endMs > ms)?.id ?? ''
  }
  const overlapping = [
    { id: 's0', speaker: 'A', startMs: 0, endMs: 10000, text: 'long', memberId: null },
    { id: 's1', speaker: 'B', startMs: 2000, endMs: 4000, text: 'nested', memberId: null },
    { id: 's2', speaker: 'A', startMs: 3000, endMs: 12000, text: 'overlap-tail', memberId: null },
    { id: 's3', speaker: 'B', startMs: 10000, endMs: 10000, text: 'zero-len', memberId: null },
    { id: 's4', speaker: 'A', startMs: 10000, endMs: 15000, text: 'adjacent', memberId: null },
    { id: 's5', speaker: 'B', startMs: 18000, endMs: 17000, text: 'inverted', memberId: null },
    { id: 's6', speaker: 'A', startMs: 20000, endMs: 25000, text: 'after-gap', memberId: null },
    { id: 's7', speaker: 'B', startMs: 25000, endMs: 30000, text: 'next', memberId: null },
  ]
  const tracker = new SentenceTracker(overlapping)
  const samples = [
    -1, 0, 1, 1999, 2000, 2500, 3000, 3999, 4000, 9999, 10000, 10500,
    11999, 12000, 14999, 15000, 16500, 17500, 18000, 19999, 20000, 24999, 25000, 29999, 30000, 35000,
  ]
  // Forward sequential scan (exercises lastIdx and lastIdx + 1 fast paths)
  for (const ms of samples) {
    assert.equal(tracker.find(ms), linear(overlapping, ms), `forward ms=${ms}`)
  }
  // Backward scan and random jumps
  for (const ms of [...samples].reverse()) {
    assert.equal(tracker.find(ms), linear(overlapping, ms), `reverse ms=${ms}`)
  }
  for (const ms of [25000, 3500, 11000, 0, 15500, 12000, 29999, -5, NaN]) {
    assert.equal(tracker.find(ms), linear(overlapping, ms), `jump ms=${ms}`)
  }

  // Unsorted input falls back cleanly and remains equivalent to linear find
  const unsorted = [
    { id: 'u1', speaker: 'A', startMs: 5000, endMs: 9000, text: 'later', memberId: null },
    { id: 'u2', speaker: 'B', startMs: 1000, endMs: 6000, text: 'earlier', memberId: null },
  ]
  const unsortedTracker = new SentenceTracker(unsorted)
  for (const ms of [0, 1000, 4999, 5000, 5500, 6000, 8999, 9000]) {
    assert.equal(unsortedTracker.find(ms), linear(unsorted, ms), `unsorted ms=${ms}`)
  }

  // Empty tracker
  const empty = new SentenceTracker([])
  assert.equal(empty.find(0), '')
  assert.equal(empty.find(1000), '')
})
