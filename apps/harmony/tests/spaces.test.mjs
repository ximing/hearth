import assert from 'node:assert/strict'
import test from 'node:test'
import { activeInvitation, moveChoices, validDestination } from '../entry/src/main/ets/core/SpaceState.ts'
import { canMove } from '../entry/src/main/ets/core/Policy.ts'

const home = { id: 'home', name: '家庭', owner: true, partnerName: '家人' }
const trip = { id: 'trip', name: '周末', owner: true, partnerName: null }
const records = [
  { id: 'private', spaceId: null }, { id: 'legacy' },
  { id: 'other', spaceId: 'trip' }, { id: 'mine', spaceId: 'home' },
  { id: 'theirs', spaceId: 'home', readOnly: true }, { id: 'local', status: 'uploading' },
]
const choose = (target, panel) => moveChoices(records.filter(canMove), target, panel).map(r => r.id)

test('personal management counts private conversations and takes back from multiple shared spaces', () => {
  assert.deepEqual(choose(null, 'manage'), ['private', 'legacy'])
  assert.deepEqual(choose(null, 'out'), ['private', 'legacy'])
  assert.deepEqual(choose(null, 'in'), ['other', 'mine'])
})

test('shared and new spaces exclude conversations from peers and unsynced audio', () => {
  assert.deepEqual(choose(home, 'out'), ['mine'])
  assert.deepEqual(choose(home, 'in'), ['private', 'legacy', 'other'])
  assert.deepEqual(choose(null, 'create'), ['private', 'legacy', 'other', 'mine'])
})

test('a move requires a different, still valid destination and the same audience as confirmed', () => {
  assert.equal(validDestination(null, null, [home]), false)
  assert.equal(validDestination(home, null, []), true)
  assert.equal(validDestination(home, home, [home]), false)
  assert.equal(validDestination(null, home, []), false)
  assert.equal(validDestination(null, home, [{...home, partnerName: '另一人'}]), false)
  assert.equal(validDestination(null, trip, [{...trip, name: '另一个空间'}]), false)
  assert.equal(validDestination(home, trip, [trip]), true)
})

test('do not retain expired, replaced, revoked, or accepted invite codes', () => {
  const inviteExpiresAt = '2026-12-22T12:00:00Z'
  const now = Date.parse(inviteExpiresAt) - 1
  const waiting = {...trip, inviteExpiresAt}
  assert.equal(activeInvitation(waiting, now), inviteExpiresAt)
  assert.equal(activeInvitation(waiting, now + 1), '')
  assert.equal(activeInvitation(null, now), '')
  for (const changes of [{owner: false}, {partnerName: '家人'}, {inviteExpiresAt: null},
    {inviteExpiresAt: ''}, {inviteExpiresAt: '2026-12-23T12:00:00Z'}, {inviteExpiresAt: 'invalid'}]) {
    assert.notEqual(activeInvitation({...waiting, ...changes}, now), inviteExpiresAt)
  }
})

test('removing a shared space invalidates it as a destination while personal space remains valid', () => {
  assert.equal(validDestination(home, null, []), true)
  assert.equal(validDestination(home, trip, []), false)
  assert.equal(validDestination(null, home, [trip]), false)
  assert.deepEqual(moveChoices(records.filter(canMove), trip, 'out').map(r => r.id), ['other'])
})
