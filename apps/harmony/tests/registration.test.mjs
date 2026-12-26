import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appRegistration, registrySite, validRegistration } from '../entry/src/main/ets/core/Registration.ts'

test('display only an APP filing number, never a website, mini program, link or empty value', () => {
  const prefix = '京ICP备' + '0'.repeat(8) + '号'
  assert.equal(validRegistration(prefix + '-12A'), true)
  for (const bad of ['', prefix, prefix + '-1', prefix + '-2X', prefix + '-A', prefix + '-1A.com',
    'https://example.invalid', prefix + '-1A\ncopy', prefix + '-1A ']) {
    assert.equal(validRegistration(bad), false)
  }
})

test('filing lookup uses the official fixed destination and no identifiers', () => {
  assert.equal(registrySite, 'https://beian.miit.gov.cn/')
  if (appRegistration) assert.ok(validRegistration(appRegistration))
})
