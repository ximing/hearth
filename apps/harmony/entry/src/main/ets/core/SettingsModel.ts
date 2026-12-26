// Keep the wire format here so the UI only works with a single selected model.
// Both schema v1 and the earlier temperature-only endpoint accept this editor.
export interface Route { providerId: string; model: string }
export type Protocol = SelectItem
export interface Capability { protocol: string; temperature: boolean }
export interface Parameter { temperature?: number }
export type Options = Record<string, number | string>
export interface Provider {
  id: string
  label: string
  baseUrl: string
  models: string[]
  apiKeySet: boolean
  modelOptions?: Record<string, Options>
  modelParameters?: Record<string, Parameter>
  modelCapabilities?: Record<string, Capability>
}
export interface SettingsData {
  version: string
  speechConfigured: boolean
  route: Route | null
  providers: Provider[]
  modelSchemaVersion?: number
  modelParametersVersion?: number
  modelProtocols?: Protocol[]
}
export interface ProviderInput {
  label: string
  baseUrl: string
  models: string[]
  apiKey?: string
  version?: string
}
export interface SchemaRequest { model: string; protocol?: string; version?: string }
export interface EditorPatch {
  version?: string
  modelOptions?: Record<string, Options>
  modelParameters?: Record<string, Parameter>
}
export interface Condition { key: string; values: (string | null)[] }
export interface Field {
  key: string
  type: string
  label: string
  description: string
  defaultValue?: number | string
  minimum?: number
  maximum?: number
  labels?: Record<string, string>
  values?: string[]
  visibleWhen?: Condition[]
  conflictsWith?: string[]
}
export interface SelectItem { id: string; label: string; detail?: string }
export interface SelectList { title: string; selected: string; items: SelectItem[] }

// The RN chooser counts the automatic/default entry towards the ten visible items.
export function searchable(count: number): boolean {
  return count > 10
}

export function filterOptions(items: SelectItem[], input: string): SelectItem[] {
  const query = input.trim().toLowerCase()
  return query ? items.filter(item => (item.label + ' ' + item.id).toLowerCase().includes(query)) : items
}

export function enumOptions(field: Field): SelectItem[] {
  return [''].concat(field.values || []).map((id: string): SelectItem => {
    const label = labelOf(field, id)
    return { id, label, detail: label !== id ? id : '' }
  })
}

export function modelOptions(models: string[], active: string): SelectItem[] {
  return models.map((id: string): SelectItem => ({ id, label: id, detail: id === active ? '正在使用' : '' }))
}

export interface RouteGroup { id: string; label: string; models: string[] }

// Keep each choice with its own provider even when model names are identical.
export function routeGroups(providers: Provider[], input: string): RouteGroup[] {
  const query = input.trim().toLowerCase()
  const results: RouteGroup[] = []
  for (const p of providers) {
    const models = p.models.filter(model => !query || (p.label + ' ' + model).toLowerCase().includes(query))
    if (models.length) results.push({ id: p.id, label: p.label, models })
  }
  return results
}

export function protocolOptions(protocols: Protocol[], selected: string, resolved: string): SelectItem[] {
  return protocols.map((p: Protocol): SelectItem => ({
    id: p.id, label: p.id === 'auto' && selected === 'auto' && resolved ? p.label + ' · ' + resolved : p.label
  }))
}

export function changedSelection(list: SelectList, id?: string): boolean {
  return id !== undefined && id !== list.selected && list.items.some(item => item.id === id)
}

export interface Schema {
  protocol: string
  allowedProtocols: string[]
  fields: Field[]
  notes: string[]
}
export interface Draft { protocol: string; values: Record<string, string> }
export interface Evaluation { errors: Map<string, string>; options?: Options }

function own<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (record && Object.prototype.hasOwnProperty.call(record, key)) return record[key]
  return undefined
}

export function providerInput(old: Provider | undefined, label: string, url: string, ids: string,
  secret: string, version?: string): ProviderInput | undefined {
  const baseUrl = url.trim()
  const apiKey = secret.trim()
  const models = old && old.models.join(', ') === ids ? old.models :
    Array.from(new Set(ids.split(/[,，\n]+/).map(id => id.trim()).filter(id => id.length > 0)))
  if (!label.trim() || !baseUrl.startsWith('https://') || models.length === 0 ||
    ((!old?.apiKeySet || old.baseUrl !== baseUrl) && !apiKey)) return undefined
  const body: ProviderInput = { label: label.trim(), baseUrl, models }
  if (apiKey) body.apiKey = apiKey
  if (version) body.version = version
  return body
}

export function legacySchema(p: Provider, model: string): Schema {
  const cap = own(p.modelCapabilities, model)
  const temperature: Field = { key: 'temperature', type: 'number', label: '采样温度', minimum: 0, maximum: 2,
    description: '温度越低，措辞通常越稳定。留空使用模型默认值。' }
  return { protocol: cap?.protocol || 'auto', allowedProtocols: ['auto'], notes: [],
    fields: cap?.temperature ? [temperature] : [] }
}

function temperatureOf(p: Provider, model: string): number | undefined {
  return own(p.modelCapabilities, model)?.temperature ? own(p.modelParameters, model)?.temperature : undefined
}

export function optionPatch(p: Provider, model: string, options: Options, version?: string): EditorPatch {
  if (version) return { version, modelOptions: { [model]: options } }
  // Legacy servers replace the complete map. Preserve other editable temperatures including 0.
  const entries: [string, Parameter][] = []
  for (const name of p.models) {
    const temperature = name === model ? options.temperature : temperatureOf(p, name)
    if (typeof temperature === 'number') entries.push([name, { temperature }])
  }
  return { modelParameters: Object.fromEntries(entries) }
}

export function savedDraft(p: Provider, model: string, legacy: boolean): Draft {
  if (!legacy) return draftFrom(own(p.modelOptions, model))
  const temperature = temperatureOf(p, model)
  return temperature === undefined ? draftFrom() : draftFrom({ temperature })
}

export function draftFrom(options: Options = {}): Draft {
  const { protocol, ...fields } = options
  return {
    protocol: typeof protocol === 'string' ? protocol : 'auto',
    values: Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, String(value)]))
  }
}

export function validSchema(schema: Schema): boolean {
  if (!schema || !Array.isArray(schema.fields) || !Array.isArray(schema.notes) ||
    !Array.isArray(schema.allowedProtocols) || !schema.allowedProtocols.includes('auto')) return false
  const keys = new Set<string>()
  for (const field of schema.fields) {
    if (!field?.key || !field.label || keys.has(field.key) ||
      ['__proto__', 'prototype', 'constructor', 'protocol'].includes(field.key) ||
      !['number', 'integer', 'enum'].includes(field.type) ||
      (field.type === 'enum' && (!Array.isArray(field.values) || !field.values.length ||
        !field.values.every(v => typeof v === 'string' && v))) ||
      (field.conflictsWith && !Array.isArray(field.conflictsWith)) ||
      (field.visibleWhen && (!Array.isArray(field.visibleWhen) ||
        !field.visibleWhen.every(c => Array.isArray(c.values))))) return false
    keys.add(field.key)
  }
  return true
}

export function visible(field: Field, draft: Draft): boolean {
  return !field.visibleWhen || field.visibleWhen.every(c => c.values.includes(own(draft.values, c.key) || null))
}

export function valueOf(draft: Draft, key: string): string {
  return own(draft.values, key) ?? ''
}

export function labelOf(field: Field, value: string): string {
  if (value) return own(field.labels, value) ?? value
  if (field.defaultValue === undefined) return '自动'
  const v = String(field.defaultValue)
  return '自动 · ' + (own(field.labels, v) || v)
}

export function editField(schema: Schema, draft: Draft, key: string, input: string): Draft {
  const field = schema.fields.find(f => f.key === key)
  if (!field || !visible(field, draft)) return draft
  const next = { protocol: draft.protocol, values: { ...draft.values } }
  if (input.trim()) {
    next.values[key] = input
    for (const f of schema.fields) {
      if (field.conflictsWith?.includes(f.key) || f.conflictsWith?.includes(key)) delete next.values[f.key]
    }
  } else delete next.values[key]
  // Dropping one override can in turn hide another field. Never restore a hidden value.
  let changed = true
  while (changed) {
    changed = false
    for (const f of schema.fields) {
      if (own(next.values, f.key) !== undefined && !visible(f, next)) {
        delete next.values[f.key]
        changed = true
      }
    }
  }
  return next
}

export function fieldHint(f: Field): string {
  const range = f.minimum !== undefined && f.maximum !== undefined ? f.minimum + ' 到 ' + f.maximum :
    f.minimum !== undefined ? '至少 ' + f.minimum : f.maximum !== undefined ? '最多 ' + f.maximum : ''
  return [range, f.type === 'integer' ? '整数' : ''].filter(Boolean).join(' · ')
}

export function evaluate(schema: Schema, draft: Draft): Evaluation {
  const errors = new Map<string, string>()
  if (!schema.allowedProtocols.includes(draft.protocol)) errors.set('protocol', '此模型不支持当前协议。请重新选择。')
  const options: Options = draft.protocol === 'auto' ? {} : { protocol: draft.protocol }
  for (const [key, input] of Object.entries(draft.values)) {
    const field = schema.fields.find(f => f.key === key)
    if (!field || !visible(field, draft)) {
      errors.set('protocol', '当前设置已失效，请恢复默认后重新选择。')
      continue
    }
    if (field.conflictsWith?.some(k => own(draft.values, k) !== undefined)) {
      errors.set(key, field.label + '与其他设置冲突，请重新选择。')
      continue
    }
    if (field.type === 'enum') {
      if (!field.values?.includes(input)) errors.set(key, '请重新选择' + field.label + '。')
      else options[key] = input
      continue
    }
    const raw = input.trim().replace(/[，,。]/, '.')
    const value = Number(raw)
    if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(value) ||
      (field.type === 'integer' && !Number.isSafeInteger(value)) ||
      (field.minimum !== undefined && value < field.minimum) ||
      (field.maximum !== undefined && value > field.maximum)) {
      errors.set(key, '请核对' + field.label + '的数值，或留空使用默认值。')
      continue
    }
    options[key] = value
  }
  return { errors, options: errors.size ? undefined : options }
}

export function changed(a: Draft, b: Draft): boolean {
  return a.protocol !== b.protocol || Object.keys(a.values).length !== Object.keys(b.values).length ||
    Object.keys(a.values).some(k => a.values[k] !== own(b.values, k))
}
