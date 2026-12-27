import test from 'node:test'
import assert from 'node:assert/strict'
import {
  draftFrom, editField, evaluate, validSchema, savedDraft, legacySchema, labelOf,
  optionPatch, providerInput, changed, visible, searchable, filterOptions, enumOptions, modelOptions, changedSelection,
  protocolOptions, routeGroups, schemaVersionOf, activeRouteOf,
  hasLegacyCapabilities, protocolLabel, filterChoiceItems, filterRouteProviders
} from '../entry/src/main/ets/core/SettingsModel.ts'
import { pan, region, validSource } from '../entry/src/main/ets/core/Portrait.ts'
import * as rn from '../../mobile/src/modelSchema.ts'
import * as crop from '../../mobile/src/avatarCrop.ts'

const schema = {
  protocol: 'example/chat',
  allowedProtocols: ['auto', 'example/chat'],
  notes: [],
  fields: [
    { key: 'mode', type: 'enum', label: '模式', values: ['on', 'off'],
      defaultValue: 'off', labels: { on: '开启', off: '关闭' } },
    { key: 'level', type: 'enum', label: '强度', values: ['low', 'high'],
      visibleWhen: [{ key: 'mode', values: ['on'] }] },
    { key: 'sample', type: 'number', label: '采样', minimum: 0.95, maximum: 1,
      visibleWhen: [{ key: 'level', values: ['high'] }] },
    { key: 'temperature', type: 'number', label: '温度', minimum: 0, maximum: 2,
      visibleWhen: [{ key: 'mode', values: [null, 'off'] }] },
    { key: 'topP', type: 'number', label: 'Top P', conflictsWith: ['temperature'], minimum: 0, maximum: 1 },
    { key: 'maxOutputTokens', label: '上限', type: 'integer', minimum: 4096, maximum: 16384 }
  ]
}

const provider = {
  id: 'custom', baseUrl: 'https://example.org/v1', label: '服务', apiKeySet: true,
  models: ['a', 'b', 'c'],
  modelParameters: { a: { temperature: 0 }, b: { temperature: 0.25 }, c: { temperature: 0.5 } },
  modelCapabilities: { a: { protocol: 'openai-compatible/v1/chat', temperature: true },
    b: { protocol: 'deepseek/chat', temperature: true }, c: { protocol: 'openai/chat', temperature: false } },
  modelOptions: { b: { protocol: 'example/chat', temperature: 0 } }
}

test('provider edits omit empty keys and preserve model names until explicitly changed', () => {
  const old = { ...provider, models: ['m,1', 'my model'] }
  assert.deepEqual(providerInput(old, ' 新名称 ', old.baseUrl, old.models.join(', '), '', 'v1'),
    { label: '新名称', baseUrl: old.baseUrl, version: 'v1', models: ['m,1', 'my model'] })
  assert.equal(providerInput(old, '新名称', 'https://other.org', 'm', ''), undefined)
  assert.equal(providerInput(undefined, '新名称', 'http://other.org', 'm', 'key'), undefined)
  assert.deepEqual(providerInput(undefined, '新名称', old.baseUrl, 'a，b, a', ' key '),
    { label: '新名称', baseUrl: old.baseUrl, apiKey: 'key', models: ['a', 'b'] })
})

test('schema controls follow the RN client through dependency changes, conflicts and resets', () => {
  assert.ok(validSchema(schema))
  assert.equal(labelOf(schema.fields[0], ''), '自动 · 关闭')
  let draft = draftFrom()
  for (const [key, raw] of [
    ['maxOutputTokens', '4096'], ['temperature', '0'], ['topP', '0.2'],
    ['temperature', '1'], ['mode', 'on'], ['level', 'high'], ['sample', '0，95'],
    ['mode', 'off'], ['level', 'high'], ['mode', ''], ['temperature', '0']
  ]) {
    const next = editField(schema, draft, key, raw)
    assert.deepEqual(next, rn.updateDraft(schema, draft, key, raw))
    assert.deepEqual(evaluate(schema, next).options, rn.evaluateOptions(schema, next).options)
    for (const f of schema.fields) assert.equal(visible(f, next), rn.visible(f, next))
    draft = next
  }
  assert.deepEqual(evaluate(schema, draft).options, { maxOutputTokens: 4096, temperature: 0 })
})

test('invalid field types, duplicates and reserved keys are blocked', () => {
  for (const field of [
    schema.fields[0], { key: 'prototype', type: 'number', label: '非法' },
    { key: 'custom', type: 'json', label: '非法' }, { key: 'raw', type: 'enum', label: '无选项', values: [] }
  ]) assert.equal(validSchema({ ...schema, fields: [...schema.fields, field] }), false)
  for (const options of [
    { protocol: 'missing' }, { mode: 'yes' }, { level: 'high' }, { temperature: 0, topP: 0 },
    { maxOutputTokens: '4095' }, { maxOutputTokens: '4100.5' }, { maxOutputTokens: '1e4' },
    { maxOutputTokens: '16385' }, { unsupported: 'raw' }
  ]) assert.equal(evaluate(schema, draftFrom(options)).options, undefined)
})

test('v1 writes replace only the selected model and legacy writes preserve editable siblings', () => {
  const saved = savedDraft(provider, 'b', false)
  const options = evaluate(schema, saved).options
  assert.deepEqual(options, { protocol: 'example/chat', temperature: 0 })
  assert.deepEqual(optionPatch(provider, 'b', options, 'v'), rn.modelPatch('v', 'b', options))
  assert.deepEqual(optionPatch(provider, 'b', {}, 'v'), { version: 'v', modelOptions: { b: {} } })
  assert.equal(changed(saved, draftFrom()), true)
  assert.equal(changed(savedDraft(provider, 'toString', false), draftFrom()), false)
  assert.deepEqual(savedDraft(provider, 'b', true).values, { temperature: '0.25' })
  assert.equal(legacySchema(provider, 'c').fields.length, 0)
  assert.ok(legacySchema(provider, 'a').notes.some(n => n.includes('兼容接口')))
  assert.deepEqual(optionPatch(provider, 'b', {}), { modelParameters: { a: { temperature: 0 } } })
})

test('avatar crop matches the RN viewport and cannot pan past any edge', () => {
  for (const size of [{ width: 800, height: 600 }, { width: 301, height: 900 }, { width: 101, height: 101 }]) {
    for (const zoom of [0.5, 1, 1.25, 3.75, 9]) {
      for (const x of [-99, -0.3, 0, 0.4, 99]) {
        const result = pan(size, crop.centered, zoom, x, -x)
        const expected = crop.region(size, crop.move(size, crop.centered, zoom, x, -x))
        const box = region(size, result)
        assert.deepEqual(box, { x: expected.originX, y: expected.originY,
          size: { width: expected.width, height: expected.height } })
        assert.ok(box.x >= 0 && box.y >= 0)
        assert.ok(box.x + box.size.width <= size.width && box.y + box.size.height <= size.height)
      }
    }
  }
})

test('the editor shows errors on every invalid field, independent clears remove only those overrides', () => {
  let draft = draftFrom({ temperature: 4, maxOutputTokens: 100, mode: 'off' })
  const invalid = evaluate(schema, draft)
  assert.deepEqual([...invalid.errors.keys()], [...rn.evaluateOptions(schema, draft).errors.keys()])
  assert.equal(invalid.options, undefined)
  assert.deepEqual([...invalid.errors.keys()], ['temperature', 'maxOutputTokens'])
  assert.equal(invalid.errors.get('temperature'), '请输入有效的数字，或留空使用默认值。')
  assert.equal(invalid.errors.get('maxOutputTokens'), '请输入有效的整数，或留空使用默认值。')
  draft = editField(schema, draft, 'temperature', '')
  assert.deepEqual([...evaluate(schema, draft).errors.keys()], ['maxOutputTokens'])
  draft = editField(schema, draft, 'maxOutputTokens', '8192')
  assert.deepEqual(evaluate(schema, draft).options, { mode: 'off', maxOutputTokens: 8192 })
  assert.equal(evaluate(schema, draftFrom({ level: 'high' })).errors.has('protocol'), true)
})

test('editField returns the same draft reference when the edit is a no-op', () => {
  const empty = draftFrom()
  assert.equal(editField(schema, empty, 'temperature', ''), empty)
  assert.equal(editField(schema, empty, 'temperature', '   '), empty)
  const set = editField(schema, empty, 'temperature', '0.7')
  assert.notEqual(set, empty)
  assert.equal(editField(schema, set, 'temperature', '0.7'), set)
  assert.equal(editField(schema, set, 'missing', '1'), set)
})

test('choice and route filtering match label, value, detail and provider case-insensitively', () => {
  const items = [
    { value: '', label: '自动 · 关闭' },
    { value: 'qwen-plus', label: 'qwen-plus', detail: '正在使用' },
    { value: 'high', label: '高强度', detail: 'high' },
    { value: 'deepseek-chat', label: 'DeepSeek Chat' }
  ]
  assert.equal(filterChoiceItems(items, '').length, 4)
  assert.deepEqual(filterChoiceItems(items, 'DEEPSEEK').map(i => i.value), ['deepseek-chat'])
  assert.deepEqual(filterChoiceItems(items, '正在使用').map(i => i.value), ['qwen-plus'])
  assert.deepEqual(filterChoiceItems(items, 'HIGH').map(i => i.value), ['high'])
  assert.equal(filterChoiceItems(items, 'nonexistent').length, 0)

  const providers = [
    { ...provider, id: 'p1', label: '阿里云百炼', models: ['qwen-plus', 'qwen-max'] },
    { ...provider, id: 'p2', label: '中转站', models: ['qwen-plus', 'deepseek-chat'] },
    { ...provider, id: 'p3', label: '空供应商', models: [] }
  ]
  assert.equal(filterRouteProviders(providers, '', '').length, 2)
  const byModel = filterRouteProviders(providers, '', 'QWEN-PLUS')
  assert.deepEqual(byModel.map(p => [p.id, p.models]), [['p1', ['qwen-plus']], ['p2', ['qwen-plus']]])
  const byProvider = filterRouteProviders(providers, 'p2', 'qwen')
  assert.deepEqual(byProvider.map(p => [p.id, p.models]), [['p2', ['qwen-plus']]])
  const byProviderName = filterRouteProviders(providers, '', '百炼')
  assert.deepEqual(byProviderName.map(p => p.id), ['p1'])
})

test('protocolLabel resolves from full modelProtocols first and falls back to Chinese labels', () => {
  const full = [
    { id: 'auto', label: '自动识别' },
    { id: 'openai-compatible/v1/chat', label: 'OpenAI 兼容（服务端）' }
  ]
  assert.equal(protocolLabel('openai-compatible/v1/chat', full), 'OpenAI 兼容（服务端）')
  assert.equal(protocolLabel('openai-compatible/v1/chat', [{ id: 'auto', label: '自动识别' }]), 'OpenAI 兼容')
  assert.equal(protocolLabel('openai-compatible/v1/chat'), 'OpenAI 兼容')
  assert.equal(protocolLabel('deepseek/chat'), 'DeepSeek Chat')
  assert.equal(protocolLabel('openai/chat'), 'OpenAI Chat')
  assert.equal(protocolLabel('kimi/chat'), 'Kimi Chat')
  assert.equal(protocolLabel('auto'), '自动识别')
  assert.equal(protocolLabel(undefined), '')
})

test('schemaVersionOf, activeRouteOf and hasLegacyCapabilities guard stale or incomplete configs', () => {
  assert.equal(schemaVersionOf({ version: 'v1', speechConfigured: false, route: null, providers: [],
    modelSchemaVersion: 1, modelProtocols: [] }), undefined)
  assert.equal(schemaVersionOf({ version: 'v1', speechConfigured: false, route: null, providers: [],
    modelSchemaVersion: 1, modelProtocols: [{ id: 'auto', label: '自动识别' }] }), 'v1')

  const validCfg = {
    version: 'v1', speechConfigured: false,
    route: { providerId: 'custom', model: 'b' },
    providers: [provider]
  }
  assert.deepEqual(activeRouteOf(validCfg), { providerId: 'custom', model: 'b' })
  assert.equal(activeRouteOf({ ...validCfg, route: { providerId: 'custom', model: 'removed' } }), undefined)
  assert.equal(activeRouteOf({ ...validCfg, route: { providerId: 'missing', model: 'b' } }), undefined)
  assert.equal(hasLegacyCapabilities(provider), true)
  assert.equal(hasLegacyCapabilities({ ...provider, modelCapabilities: undefined }), false)
  assert.equal(hasLegacyCapabilities({ ...provider, models: ['unknown'] }), false)
})

test('avatar picker rejects oversized sources before decoding and accepts both limits inclusively', () => {
  const bytes = 32 * 1024 * 1024
  assert.ok(validSource({ width: 10000, height: 5000 }, bytes))
  assert.equal(validSource({ width: 10000, height: 5001 }, bytes), false)
  assert.equal(validSource({ width: 256, height: 256 }, bytes + 1), false)
  assert.equal(validSource({ width: 0, height: 1 }, bytes), false)
})

test('model filtering follows RN for more than ten options and keeps the active indicator', () => {
  const models = Array.from({ length: 11 }, (_, i) => 'Model-' + i)
  const items = modelOptions(models, 'Model-10')
  assert.equal(searchable(10), false)
  assert.equal(searchable(11), true)
  assert.deepEqual(filterOptions(items, '  MODEL-1  ').map(i => i.id), ['Model-1', 'Model-10'])
  assert.equal(items[10].detail, '正在使用')
  assert.equal(filterOptions(items, '正在使用').length, 0)
  assert.deepEqual(filterOptions(items, ' '), items)
  assert.equal(filterOptions(items, '找不到').length, 0)
})

test('enum and protocol matching uses localized labels and raw IDs and keeps the default first', () => {
  const items = enumOptions({ ...schema.fields[0], values: ['on', 'off', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] })
  assert.equal(searchable(items.length), true)
  assert.equal(items[0].id, '')
  assert.equal(items[0].label, '自动 · 关闭')
  assert.deepEqual(filterOptions(items, '关闭').map(i => i.id), ['', 'off'])
  assert.deepEqual(filterOptions(items, ' OfF ').map(i => i.id), ['off'])
  assert.equal(filterOptions(items, '开启')[0].detail, 'on')
  const protocols = [{ id: 'vendor/chat', label: '对话' }, { id: 'auto', label: '自动识别' }]
  assert.deepEqual(filterOptions(protocols, 'VENDOR/Chat'), [protocols[0]])
  assert.deepEqual(filterOptions(protocols, '识别'), [protocols[1]])
})

test('cancelling or reselecting a result leaves the draft untouched and automatic is a real value', () => {
  const list = { title: '模式', selected: 'on', items: enumOptions(schema.fields[0]) }
  assert.equal(changedSelection(list), false)
  assert.equal(changedSelection(list, 'on'), false)
  assert.equal(changedSelection(list, 'gone'), false)
  assert.equal(changedSelection(list, ''), true)
  assert.equal(changedSelection(list, 'off'), true)
  assert.equal(changedSelection({ ...list, selected: '' }, ''), false)
  assert.equal(list.selected, 'on')
})

test('route search keeps duplicate model IDs under the right providers and excludes secrets', () => {
  const sources = [{ ...provider, id: 'a', label: '甲方', models: ['chat', 'lite'] },
    { ...provider, id: 'b', label: '乙方', models: ['chat', 'plus'] }]
  assert.deepEqual(routeGroups(sources, ' Chat '), [
    { id: 'a', label: '甲方', models: ['chat'] }, { id: 'b', label: '乙方', models: ['chat'] }
  ])
  assert.deepEqual(routeGroups(sources, '乙方'), [{ id: 'b', label: '乙方', models: ['chat', 'plus'] }])
  assert.deepEqual(routeGroups(sources, 'example.org'), [])
  assert.deepEqual(routeGroups(sources, ''), sources.map(({ id, label, models }) => ({ id, label, models })))
})

test('the auto protocol can be found by the resolved label without rewriting the original choice', () => {
  const protocols = [{ id: 'auto', label: '自动识别' }, { id: 'chat', label: '对话服务' }]
  const choices = protocolOptions(protocols, 'auto', '对话服务')
  assert.deepEqual(filterOptions(choices, '对话').map(c => c.id), ['auto', 'chat'])
  assert.deepEqual(protocolOptions(protocols, 'chat', '对话服务'), protocols)
  assert.equal(protocols[0].label, '自动识别')
})
