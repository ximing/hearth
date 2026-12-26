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
