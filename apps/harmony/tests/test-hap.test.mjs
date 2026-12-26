import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { prepareTestProject } from '../scripts/test-hap.mjs'
import { returnCode } from '../entry/src/main/ets/core/Policy.ts'

test('the local debug project has its own origin, package and callback without production signing', async () => {
  const path = prepareTestProject()
  const read = name => readFileSync(join(path, name), 'utf8')
  const json = name => JSON.parse(read(name))
  try {
    assert.equal(json('AppScope/app.json5').app.bundleName, 'plus.aimo.hearthos.test')
    assert.equal(json('AppScope/resources/base/element/string.json').string.find(s => s.name === 'app_name').value,
      '围炉测试')
    assert.deepEqual(json('build-profile.json5').app.signingConfigs, [])
    assert.ok(json('build-profile.json5').app.products.every(p => !p.signingConfig))
    const api = read('entry/src/main/ets/core/Api.ets')
    assert.ok(api.includes("const origin = 'http://localhost:13210'"))
    assert.ok(!api.includes('hearth.aimo.plus'))
    const skills = json('entry/src/main/module.json5').module.abilities[0].skills
    assert.ok(skills.some(s => s.uris?.some(u => u.scheme === 'hearth-test' && u.host === 'auth')))
    assert.ok(!skills.some(s => s.uris?.some(u => u.scheme === 'hearth')))
    const local = await import(pathToFileURL(join(path, 'entry/src/main/ets/core/Policy.ts')))
    const prodLink = 'hearth://auth/callback?code=12345678'
    const testLink = 'hearth-test://auth/callback?code=12345678'
    assert.equal(local.returnCode(testLink), '12345678')
    assert.equal(local.returnCode(prodLink), '')
    assert.equal(returnCode(testLink), '')
    assert.equal(returnCode(prodLink), '12345678')
  } finally {
    rmSync(path, { recursive: true, force: true })
  }
})

test('the phone test bundle receives the same live callback as the release at every step', async () => {
  const path = prepareTestProject({ device: true })
  const read = name => readFileSync(join(path, name), 'utf8')
  try {
    assert.equal(JSON.parse(read('AppScope/app.json5')).app.bundleName, 'plus.aimo.hearthos.test')
    const appName = JSON.parse(read('AppScope/resources/base/element/string.json')).string.find(s => s.name === 'app_name')
    assert.equal(appName.value, '围炉')
    const entry = JSON.parse(read('entry/src/main/module.json5')).module.abilities[0]
    const link = 'hearth://auth/callback?code=12345678'
    const device = await import(pathToFileURL(join(path, 'entry/src/main/ets/core/Policy.ts')))
    assert.ok(entry.skills.some(s => s.actions.includes('ohos.want.action.viewData') &&
      s.uris.some(u => u.scheme === 'hearth' && u.host === 'auth')))
    assert.ok(read('entry/src/main/ets/entryability/EntryAbility.ets').includes('want.uri?.startsWith(callbackPrefix)'))
    assert.ok(link.startsWith(device.callbackPrefix))
    assert.equal(device.returnCode(link), '12345678')
    assert.ok(read('entry/src/main/ets/core/Api.ets').includes("const origin = 'https://hearth.aimo.plus'"))
    assert.deepEqual(JSON.parse(read('build-profile.json5')).app.signingConfigs, [])
  } finally {
    rmSync(path, { recursive: true, force: true })
  }
})
