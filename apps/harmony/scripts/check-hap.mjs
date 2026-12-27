import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const testing = process.argv[2] === '--test'
const device = process.argv[2] === '--device'
const hap = (testing || device) ? (process.argv[3] || (device ?
  'entry/build/test/outputs/test/entry-device-unsigned.hap' : 'entry/build/test/outputs/test/entry-test-unsigned.hap'))
  : (process.argv[2] || 'entry/build/default/outputs/default/entry-default-unsigned.hap')
const read = file => execFileSync('unzip', ['-p', hap, file], { maxBuffer: 32 * 1024 * 1024 })
const { app, module } = JSON.parse(read('module.json'))
const expected = JSON.parse(readFileSync('AppScope/app.json5', 'utf8')).app
assert.equal(app.bundleName, (testing || device) ? 'plus.aimo.hearthos.test' : 'plus.aimo.hearthos')
if (testing || device) assert.equal(app.buildMode, 'debug')
if (process.argv.includes('--release')) assert.equal(app.buildMode, 'release')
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
const callbacks = entry.skills.flatMap(s => s.uris ?? []).filter(uri => uri.host === 'auth')
const scheme = testing ? 'hearth-test' : 'hearth'
assert.ok(callbacks.length && callbacks.every(uri => uri.scheme === scheme))
const abc = read('ets/modules.abc')
assert.ok(abc.includes(scheme + '://auth/callback?'))
if (device) assert.ok(!abc.includes('hearth-test://auth/callback?'))
assert.ok(!abc.includes('/api/auth/oidc/dedicated/'))
assert.ok(abc.includes('client=harmony'))
assert.ok(abc.includes('https://beian.miit.gov.cn/'))
assert.ok(abc.includes('工信部备案查询'))
assert.ok(abc.includes('/api/auth/oidc/start?client=harmony&challenge='))
assert.equal(abc.includes('https://hearth.aimo.plus'), !testing)
assert.equal(abc.includes('http://localhost:13210'), testing)
assert.deepEqual(JSON.parse(read('resources/base/profile/main_pages.json')).src, ['pages/Index'])
for (const abi of ['arm64-v8a', 'x86_64']) {
  for (const lib of ['libhearth.so', 'libc++_shared.so']) {
    assert.equal(read('libs/' + abi + '/' + lib).subarray(1, 4).toString(), 'ELF')
  }
}
for (const name of ['ets/modules.abc', 'resources/rawfile/chime.wav', 'resources/rawfile/hearth_hint.wav', 'resources/rawfile/HearthSerif.otf', 'resources/rawfile/OFL.txt']) {
  assert.ok(read(name).length > 0)
}
const files = execFileSync('unzip', ['-Z1', hap], { encoding: 'utf8' }).split('\n')
assert.ok(!files.some(file => /\.(p12|p7b|key|cer|pem|env|apk)$/.test(file)))
console.log(app.bundleName, app.versionName, app.buildMode, 'OK')
