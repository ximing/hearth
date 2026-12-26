import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkFiling, checkPack } from '../scripts/check-app.mjs'
import { registrySite } from '../entry/src/main/ets/core/Registration.ts'

const expected = { bundleName: 'plus.aimo.hearthos', versionName: '0.1.0', versionCode: 5 }
const summary = { app: { bundleName: expected.bundleName, version: { name: expected.versionName, code: 5 } } }
const entry = { moduleType: 'entry', name: 'entry-default', deviceType: ['tablet', 'phone'] }
const info = { summary, packages: [entry] }

test('upload candidate matches the project and cannot be an older build of the same version', () => {
  checkPack(info, expected)
  assert.throws(() => checkPack(info, { ...expected, versionCode: 6 }), /build/)
  assert.throws(() => checkPack(info, { ...expected, versionName: '0.2.0' }), /version/)
  assert.throws(() => checkPack(info, { ...expected, bundleName: 'plus.aimo.hearthos.test' }), /bundle name/)
})

test('the selected pack must have an unambiguous entry for both phone and tablet', () => {
  for (const packages of [[], [entry, entry], [{ ...entry, deviceType: ['phone'] }],
    [{ ...entry, name: 'another' }]]) {
    assert.throws(() => checkPack({ summary, packages }, expected))
  }
})

test('mainland content check requires the configured APP number and the official lookup in compiled code', () => {
  const prefix = '京ICP备' + '0'.repeat(8) + '号'
  const app = prefix + '-1A'
  const bytes = Buffer.from([app, registrySite, '工信部备案查询'].join('\0'))
  checkFiling(bytes, app)
  for (const invalid of ['', prefix, prefix + '-1', prefix + '-1X']) {
    assert.throws(() => checkFiling(bytes, invalid), /实际取得/)
  }
  assert.throws(() => checkFiling(bytes, prefix + '-2A'), /包内未找到/)
  assert.throws(() => checkFiling(Buffer.from(app), app), /查询入口/)
  assert.throws(() => checkFiling(Buffer.from(app + registrySite), app), /查询入口/)
})
