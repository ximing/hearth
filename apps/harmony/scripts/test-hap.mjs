// Debug variant isolated from both the installed release and the original project.
// No runtime server switch, account migration, or production signing material.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const output = join(root, 'entry/build/test/outputs/test/entry-test-unsigned.hap')

function replaceOnce(path, original, replacement) {
  const source = readFileSync(path, 'utf8')
  assert.equal(source.split(original).length, 2, 'Unexpected source in ' + path)
  writeFileSync(path, source.replace(original, replacement))
}

function editJson(path, edit) {
  const json = JSON.parse(readFileSync(path, 'utf8'))
  edit(json)
  writeFileSync(path, JSON.stringify(json, null, 2) + '\n')
}

export function prepareTestProject({ device = false } = {}) {
  const project = mkdtempSync(join(tmpdir(), 'hearth-test-'))
  try {
    for (const name of ['hvigor/hvigor-config.json5', 'hvigorfile.ts', 'oh-package.json5', 'scripts/build.sh',
      'AppScope/app.json5', 'AppScope/resources', 'entry/src/main', 'entry/build-profile.json5',
      'entry/oh-package.json5', 'entry/hvigorfile.ts']) {
      cpSync(join(root, name), join(project, name), {
        recursive: true, filter: file => !/\.(p12|p7b|key|cer|pem|env|jks)$/i.test(file)
      })
    }
    const config = JSON.parse(readFileSync(join(root, 'build-profile.json5'), 'utf8'))
    config.app.signingConfigs = []
    for (const product of config.app.products) delete product.signingConfig
    writeFileSync(join(project, 'build-profile.json5'), JSON.stringify(config, null, 2) + '\n')
    editJson(join(project, 'AppScope/app.json5'), ({ app }) => {
      assert.equal(app.bundleName, 'plus.aimo.hearthos')
      app.bundleName = 'plus.aimo.hearthos.test'
    })
    // A phone testing the live server needs the same callback in the manifest,
    // EntryAbility, and PIN parser. Keep all three identical to the release.
    if (device) return project
    editJson(join(project, 'AppScope/resources/base/element/string.json'), ({ string }) => {
      string.find(row => row.name === 'app_name').value = '围炉测试'
    })
    editJson(join(project, 'entry/src/main/module.json5'), ({ module }) => {
      const uris = module.abilities.flatMap(a => a.skills ?? []).flatMap(s => s.uris ?? [])
      const callbacks = uris.filter(uri => uri.scheme === 'hearth' && uri.host === 'auth')
      assert.ok(callbacks.length > 0, 'Missing browser callback')
      for (const uri of callbacks) uri.scheme = 'hearth-test'
    })
    const core = join(project, 'entry/src/main/ets/core')
    replaceOnce(join(core, 'Api.ets'), "const origin = 'https://hearth.aimo.plus'",
      "const origin = 'http://localhost:13210'")
    replaceOnce(join(core, 'Policy.ts'), "const callbackPrefix = 'hearth://auth/callback?'",
      "const callbackPrefix = 'hearth-test://auth/callback?'")
    return project
  } catch (error) {
    rmSync(project, { recursive: true, force: true })
    throw error
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  assert.ok(args.every(a => ['--device', '--prepare-only'].includes(a)),
    'Usage: node scripts/test-hap.mjs [--device] [--prepare-only]')
  const device = args.includes('--device')
  const project = prepareTestProject({ device })
  if (args.includes('--prepare-only')) {
    console.log(project)
  } else {
    try {
      execFileSync('bash', ['scripts/build.sh'], {
        cwd: project, stdio: 'inherit', env: { ...process.env, BUILD_MODE: 'debug' }
      })
      const hap = join(project, 'entry/build/default/outputs/default/entry-default-unsigned.hap')
      execFileSync(process.execPath, ['scripts/check-hap.mjs', device ? '--device' : '--test', hap],
        { cwd: root, stdio: 'inherit' })
      const dest = device ? join(dirname(output), 'entry-device-unsigned.hap') : output
      mkdirSync(dirname(dest), { recursive: true })
      cpSync(hap, dest)
      console.log(dest)
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  }
}
