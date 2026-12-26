// Check the precise App Pack chosen for upload, without reading any signing keys.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appRegistration, registrySite, validRegistration } from '../entry/src/main/ets/core/Registration.ts'

const root = fileURLToPath(new URL('../', import.meta.url))

export function checkPack(info, expected) {
  const { bundleName, version } = info.summary.app
  assert.equal(bundleName, expected.bundleName, 'App Pack bundle name differs from AppScope')
  assert.equal(version.name, expected.versionName, 'App Pack version differs from AppScope')
  assert.equal(version.code, expected.versionCode, 'App Pack build differs from AppScope')
  const entries = info.packages.filter(p => p.moduleType === 'entry')
  assert.equal(entries.length, 1, 'Expected a single entry module')
  assert.equal(entries[0].name, 'entry-default')
  assert.deepEqual([...entries[0].deviceType].sort(), ['phone', 'tablet'])
}

export function checkFiling(abc, registration) {
  assert.ok(validRegistration(registration), '请先在 Registration.ts 配置围炉实际取得的 APP 备案号')
  assert.ok(abc.includes(registration), '包内未找到配置中的 APP 备案号，请核对构建')
  assert.ok(abc.includes(registrySite) && abc.includes('工信部备案查询'), '请检查备案查询入口')
}

function main([file, ...flags]) {
  assert.ok(file?.endsWith('.app') && flags.every(f => f === '--mainland'),
    'Usage: node scripts/check-app.mjs <release.app> [--mainland]')
  const app = resolve(file)
  const read = (archive, name) => execFileSync('unzip', ['-p', archive, name], { maxBuffer: 32 * 1024 * 1024 })
  const expected = JSON.parse(readFileSync(join(root, 'AppScope/app.json5'), 'utf8')).app
  checkPack(JSON.parse(read(app, 'pack.info')), expected)
  const dir = mkdtempSync(join(tmpdir(), 'hearth-pack-'))
  try {
    const hap = join(dir, 'entry-default.hap')
    writeFileSync(hap, read(app, 'entry-default.hap'), { mode: 0o600 })
    execFileSync(process.execPath, ['scripts/check-hap.mjs', hap, '--release'], { cwd: root })
    const mainland = flags.includes('--mainland')
    if (mainland) checkFiling(read(hap, 'ets/modules.abc'), appRegistration)
    console.log('App Pack', expected.versionName, expected.versionCode, mainland ? '备案号与查询入口已核对' : '未检查备案号')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error('APP 核对未通过。' + error.message)
    process.exitCode = 1
  }
}
