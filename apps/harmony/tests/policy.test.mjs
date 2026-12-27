import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Columns, Fold, audience, sameSpace, inviteCode, loginDigits, completePin, returnCode, canMove, eligible, synchronize, holdPrivate, timeline } from '../entry/src/main/ets/core/Policy.ts'
import { ReminderClock } from '../entry/src/main/ets/core/Reminder.ts'
import { destinations, remaining, clock } from '../entry/src/main/ets/core/Model.ts'

const space = { id: 'family', name: '周末', partnerName: '小林' }
const item = (fields = {}) => ({
  id: 'one', phase: '', state: 'pending', spaceId: space.id, spaceName: space.name,
  durationMs: 610000, title: '周六的晚餐', startedAt: '2026-12-10T03:00:00.000Z', ...fields
})
const remote = (fields = {}) => ({ id: 'one', startedAt: '2026-12-09', status: 'uploading', spaceId: space.id, ...fields })

function server(overrides = {}) {
  const events = []
  return {
    events,
    persist(row) { events.push(row.phase) },
    async read() { events.push('read'); return null },
    async create(spaceId) {
      events.push(['create', spaceId])
      return { conversation: remote({ spaceId }), uploadUrl: 'https://files.invalid/one' }
    },
    async put(url) { assert.ok(url.startsWith('https://files.invalid/')); events.push('put') },
    async complete() { events.push('complete'); return remote({ status: 'transcribing' }) },
    hold(reason) { return new Error(reason) },
    ...overrides
  }
}

test('every window from 280 to 2048 vp leaves space for the visible content', () => {
  for (let w = 280; w <= 2048; w++) {
    const cols = new Columns(w, new Fold())
    if (w < 600) assert.equal(cols.list + cols.gap, 0)
    else {
      assert.ok(cols.list >= 280 && cols.list <= 450)
      assert.ok(w - cols.list - cols.gap >= 304)
    }
  }
})

test('a real hinge is reserved, stale or offscreen hinge data is ignored', () => {
  const fold = { ...new Fold(), vertical: [{ start: 410, size: 20 }], window: 840 }
  assert.equal(new Columns(840, fold).list, 410)
  assert.equal(new Columns(840, fold).gap, 20)
  assert.equal(new Columns(360, fold).list, 0)
  assert.equal(new Columns(600, fold).gap, 1)
  assert.equal(new Columns(840, { ...fold, vertical: [{ start: 800, size: 20 }] }).gap, 1)
})

test('only complete mobile callbacks and valid invite codes are accepted', () => {
  const prefix = 'hearth://auth/callback?code='
  for (const code of ['12345678', 'a_-'.repeat(14) + '1']) assert.equal(returnCode(prefix + code), code)
  for (const url of [prefix + 'abc', prefix + '12345678&x', 'https://auth/callback?code=12345678']) assert.equal(returnCode(url), '')
  assert.equal(inviteCode('abcd efgh-jklm npqr'), 'ABCDEFGHJKLMNPQR')
  assert.equal(inviteCode('0123456789ABCDEF'), '')
})

test('consent detects changed audiences and names, service disclosure does not leak keys', () => {
  assert.ok(sameSpace(space, [space]))
  assert.ok(!sameSpace(space, []))
  assert.ok(!sameSpace(space, [{ ...space, partnerName: null }]))
  assert.ok(!sameSpace(space, [{ ...space, name: '家人' }]))
  assert.match(audience(null), /仅自己/)
  assert.match(audience({ ...space, partnerName: null }), /日后/)
  assert.match(destinations(null), /暂不发送/)
  const cfg = { speechConfigured: true, providers: [{ id: 'x', label: '模型服务', apiKey: 'private' }], route: { providerId: 'x', model: 'demo' } }
  assert.match(destinations(cfg), /听悟.*模型服务.*demo/)
  assert.doesNotMatch(destinations(cfg), /private/)
})

test('timeline hides deleting rows, de-duplicates local copies, and respects the active space', () => {
  const other = { ...remote(), id: 'peer', readOnly: true, status: 'done' }
  const records = [remote(), other, item({ id: 'mine', spaceId: null }), remote({ id: 'removed' })]
  const local = [item(), item({ id: 'removed', state: 'deleting' })]
  assert.deepEqual(timeline(local, records, '', false).map(row => row.id), ['mine'])
  assert.equal(timeline(local, records, space.id, false).length, 2)
  assert.equal(timeline(local, records, '', true).length, 3)
  assert.ok(!canMove(other) && !canMove(remote()) && canMove({ ...other, readOnly: false }))
})

test('timer rounds up, counts recorded time only, never replays cues or rings after five hours', () => {
  assert.equal(clock(remaining(600000, 150)), '10:00')
  assert.equal(remaining(600000, 600001), 0)
  const reminders = new ReminderClock()
  reminders.start('a', 599999)
  assert.equal(reminders.observe(600000, true), 10)
  reminders.stop()
  reminders.start('a', 599999)
  assert.equal(reminders.observe(600000, true), null)
  assert.equal(reminders.observe(1200000, true), null)
  reminders.start('b', 599999)
  assert.equal(reminders.observe(600000, false), null)
  assert.equal(reminders.observe(600100, true), null)
  reminders.start('b', 17999999)
  assert.equal(reminders.observe(18000000, true), null)
})

test('a new recording journals its signed grant before PUT and confirmation before POST', async () => {
  const port = server()
  const result = await synchronize(item(), port, false)
  assert.equal(result.status, 'transcribing')
  assert.deepEqual(port.events, ['read', 'creating', ['create', 'family'], 'issued', 'put', 'confirming', 'complete'])
})

test('no automatic upload after interruption, missing audio, a gap, or a deletion request', async () => {
  for (const overrides of [{ state: 'recording' }, { state: 'recovered' }, { state: 'deleting' },
    { phase: 'held' }, { durationMs: 0 }, { gap: true }]) {
    const port = server()
    await assert.rejects(synchronize(item(overrides), port, false))
    assert.deepEqual(port.events, [])
  }
  assert.ok(eligible(item({ state: 'recovered' }), true))
  assert.ok(!eligible(item({ state: 'recovered', gap: true }), true))
})

test('an interrupted PUT rechecks the existing UUID and never asks to restore a share', async () => {
  const row = item()
  const dropped = server({ async put() { throw new Error('offline') } })
  await assert.rejects(synchronize(row, dropped, false))
  assert.equal(row.phase, 'issued')
  const retry = server({ async read() { this.events.push('read'); return remote() } })
  await synchronize(row, retry, false)
  assert.deepEqual(retry.events.slice(0, 2), ['read', ['create', null]])
})

test('after a dropped confirmation retry only the receipt, never the bytes', async () => {
  const row = item({ phase: 'confirming' })
  const port = server({ async read() { this.events.push('read'); return remote() } })
  await synchronize(row, port, false)
  assert.deepEqual(port.events, ['read', 'complete'])
  const done = server({ async read() { return remote({ status: 'done' }) } })
  assert.equal((await synchronize(row, done, false)).status, 'done')
  assert.deepEqual(done.events, [])
})

test('cloud deletion holds all retries until the owner explicitly restores to private', async () => {
  const row = item({ phase: 'issued' })
  const port = server({ async read() { return null }, async complete() { return remote({ spaceId: null, status: 'done' }) } })
  await assert.rejects(synchronize(row, port, false))
  assert.deepEqual(port.events, ['held'])
  assert.equal(row.spaceId, null)
  await assert.rejects(synchronize(row, port, false))
  await synchronize(row, port, true)
  assert.deepEqual(port.events, ['held', ['create', null], 'issued', 'put', 'confirming'])
})

test('never PUT when identity, ownership or destination is inconsistent', async () => {
  for (const change of [{ id: 'other' }, { readOnly: true }, { spaceId: 'other' }]) {
    const port = server({ async create() { return { conversation: remote(change), uploadUrl: 'https://files.invalid/wrong' } } })
    await assert.rejects(synchronize(item(), port, false))
    assert.deepEqual(port.events, ['read', 'creating'])
  }
})

test('a failed local receipt write stops transmission', async () => {
  const port = server({ persist() { throw new Error('disk full') } })
  await assert.rejects(synchronize(item(), port, false), /disk full/)
  assert.deepEqual(port.events, ['read'])
})

test('tabletop keeps the controls on the lower half and ignores stale measurements', () => {
  const fold = { ...new Fold(), horizontal: [{ start: 370, size: 26 }], tall: 780 }
  const panel = new Columns(440, fold, 780)
  assert.ok(panel.stacked)
  assert.equal(panel.list, 370)
  assert.equal(panel.gap, 26)
  assert.ok(!new Columns(440, fold, 500).stacked)
  assert.ok(!new Columns(440, { ...fold, horizontal: [{ start: 612, size: 16 }] }, 780).stacked)
})

test('tri-fold reserves both creases even if the OS lists them in reverse order', () => {
  const fold = { ...new Fold(), window: 1180, vertical: [{ start: 788, size: 20 }, { start: 380, size: 18 }] }
  const panel = new Columns(1180, fold)
  assert.equal(panel.list, 380)
  assert.equal(panel.gap, 18)
  assert.equal(panel.extra, 372)
  assert.equal(1180 - panel.list - panel.gap - panel.extra - panel.extraGap, 390)
  assert.equal(new Columns(360, fold).extra, 0)
  assert.equal(fold.vertical[0].start, 788)
})

test('offline preflight can retry, but a lost shared creation must not recreate the old audience', async () => {
  const row = item()
  const offline = server({ async read() { throw new Error('offline') } })
  await assert.rejects(synchronize(row, offline, false), /offline/)
  assert.equal(row.phase, '')
  const lost = server({ async create() { throw new Error('connection lost') } })
  await assert.rejects(synchronize(row, lost, false), /connection lost/)
  assert.equal(row.phase, 'creating')
  const retry = server()
  await assert.rejects(synchronize(row, retry, false))
  assert.deepEqual(retry.events, ['read', 'held'])
  assert.equal(row.spaceId, null)
  assert.equal(row.state, 'recovered')
})

test('a private first upload does not need a shared preflight', async () => {
  const port = server({ async complete() { return remote({ spaceId: null, status: 'done' }) } })
  await synchronize(item({ spaceId: null }), port, false)
  assert.deepEqual(port.events, [['create', null], 'issued', 'put', 'confirming'])
})

test('manual return auto-submits only a complete PIN and keeps leading zeroes', () => {
  const pin = '01234567'
  for (let i = 0; i < pin.length; i++) assert.equal(completePin(loginDigits(pin.slice(0, i))), false)
  assert.equal(loginDigits('０１２３ ４５６７'), pin)
  assert.equal(completePin(loginDigits(pin)), true)
  for (const value of ['012345678', 'a1234567', '', '0123456.']) assert.equal(completePin(loginDigits(value)), false)
})

test('synchronize and holdPrivate await async persist before advancing network state', async () => {
  const port = server({
    async persist(row) {
      await new Promise(resolve => setTimeout(resolve, 5))
      this.events.push('persisted:' + row.phase)
    }
  })
  await synchronize(item(), port, false)
  assert.deepEqual(port.events, [
    'read', 'persisted:creating', ['create', 'family'],
    'persisted:issued', 'put', 'persisted:confirming', 'complete'
  ])

  const row = item({ phase: 'issued' })
  const failPort = server({
    async persist() {
      await new Promise(resolve => setTimeout(resolve, 5))
      throw new Error('async disk full')
    }
  })
  await assert.rejects(holdPrivate(row, failPort), /async disk full/)
  assert.equal(row.phase, 'held')
  assert.equal(row.spaceId, null)
})
