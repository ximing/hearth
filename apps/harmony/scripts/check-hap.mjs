import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const hap = process.argv[2] || 'entry/build/default/outputs/default/entry-default-unsigned.hap'
const read = file => execFileSync('unzip', ['-p', hap, file], { maxBuffer: 32 * 1024 * 1024 })
const { app, module } = JSON.parse(read('module.json'))
const expected = JSON.parse(readFileSync('AppScope/app.json5', 'utf8')).app
assert.equal(app.bundleName, 'plus.aimo.hearth')
assert.equal(app.versionCode, expected.versionCode)
assert.equal(app.versionName, expected.versionName)
assert.equal(app.minAPIVersion % 100, 20)
assert.equal(app.targetAPIVersion % 100, 22)
assert.deepEqual([...module.deviceTypes].sort(), ['phone', 'tablet'])
assert.deepEqual(module.requestPermissions.map(p => p.name).sort(), [
  'ohos.permission.INTERNET', 'ohos.permission.MICROPHONE', 'ohos.permission.VIBRATE'
])
const entry = module.abilities.find(a => a.name === module.mainElement)
assert.equal(entry.launchType, 'singleton')
assert.ok(entry.skills.some(s => s.uris?.some(u => u.scheme === 'hearth' && u.host === 'auth')))
assert.deepEqual(JSON.parse(read('resources/base/profile/main_pages.json')).src, ['pages/Index'])
for (const abi of ['arm64-v8a', 'x86_64']) {
  for (const lib of ['libhearth.so', 'libc++_shared.so']) {
    assert.equal(read('libs/' + abi + '/' + lib).subarray(1, 4).toString(), 'ELF')
  }
}
for (const name of ['ets/modules.abc', 'resources/rawfile/chime.wav', 'resources/rawfile/HearthSerif.otf']) {
  assert.ok(read(name).length > 0)
}
const files = execFileSync('unzip', ['-Z1', hap], { encoding: 'utf8' }).split('\n')
assert.ok(!files.some(file => /\.(p12|p7b|key|cer|pem|env|apk)$/.test(file)))
console.log(app.bundleName, app.versionName, app.buildMode, 'OK')
