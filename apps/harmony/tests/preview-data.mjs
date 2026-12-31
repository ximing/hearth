// Applied only to the transient project created by scripts/preview.mjs.
// The preview has no session, network, microphone, native library or signing dependencies.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const user = { id: '66000000-0000-4000-a000-000000000001', name: '小林', email: '', photoId: null }
const members = [
  { id: 'm1', name: '琳琳', color: '#277059', avatar: '琳' },
  { id: 'm2', name: '阿晨', color: '#3985A3', avatar: '晨' },
  { id: 'm3', name: '外婆', color: '#AA582D', avatar: '外' },
]
const spaces = [{ id: 's1', name: '家常', owner: true, partnerName: '阿晨', photoId: null, inviteExpiresAt: null }]
const cfg = { version: 'sample', providers: [], route: null, speechConfigured: false }
const titles = ['这个周末去哪里', '和外婆吃晚饭', '一起整理阳台', '留一点自己的时间', '聊聊新学期', '今年的旅行计划']
const conversations = titles.map((title, index) => {
  const date = new Date(2026, 11, 20 - index * 3, 16, 15 - index).toISOString()
  return {
    id: 'c' + index, title, ownerName: user.name, readOnly: false, startedAt: date, updatedAt: date,
    durationMs: 960000 + index * 93200, memberIds: ['m1', 'm2'], status: 'done', error: null,
    stale: false, spaceId: null, spaceName: null,
  }
})
const sentences = Array.from({ length: 80 }, (_, i) => ({
  id: 'line' + i, memberId: members[i % 2].id, speaker: i % 2 ? 'B' : 'A', speakerName: members[i % 2].name,
  startMs: 12000 * i, endMs: 12000 * i + 5800 + Math.floor(4600 * Math.sin(i)),
  text: i % 2 ? '那就早点出发，我来准备三明治。' : '周六要不要一起去山里走走？野餐也不错。',
}))
const detail = {
  ...conversations[0], sentences, reviewMode: 'summary',
  summary: {
    views: [{ text: '琳琳想去山里散步，阿晨希望能早点出发。', sentenceIds: ['line0', 'line1'] }],
    agreements: [{ text: '周六一起去野餐。', sentenceIds: ['line1'] }],
    open: [], actions: [{ text: '阿晨准备三明治。', sentenceIds: ['line1'] }],
  },
}

const literal = value => 'JSON.parse(' + JSON.stringify(JSON.stringify(value)) + ')'

// Fail on source drift instead of producing a convincing but unrelated screen.
function edit(file, pattern, next) {
  const source = readFileSync(file, 'utf8')
  const updated = source.replace(pattern, () => next)
  assert.notEqual(source, updated, 'Preview fixture target missing in ' + file)
  writeFileSync(file, updated)
}

export function seed(folder, screen) {
  assert.ok(['app', 'login', 'pin-retry', 'pin-success', 'consent', 'privacy', 'intro', 'home', 'history', 'mine', 'review', 'transcript', 'setup', 'resize', 'timer', 'paused', 'recording', 'tabletop', 'trifold',
    'parameters', 'choices', 'choices-empty', 'choices-back', 'choices-route', 'choices-edit'].includes(screen),
    'Expected login, home, history, mine, review, transcript, setup, resize, timer, paused, recording, tabletop, trifold, parameters or choices')
  const path = name => join(folder, 'entry/src/main/ets', name)
  const pin = screen === 'pin-retry' || screen === 'pin-success'
  const guest = ['app', 'login', 'consent', 'privacy', 'intro'].includes(screen)
  edit(path('pages/Index.ets'), 'this.consent = accepted(this.getUIContext().getHostContext() as common.UIAbilityContext)',
    'this.consent = ' + !guest)
  if (pin) {
    edit(path('pages/Index.ets'), 'if (this.consent) this.resume()', `if (this.consent) this.resume()
      setTimeout(() => { this.enterPin('1234567'); this.enterPin('12345678') }, 350)`)
  }
  if (['consent', 'privacy', 'intro'].includes(screen)) {
    edit(path('pages/Index.ets'), "private page: string = ''", "private page: string = '" + screen + "'")
  }
  for (const name of ['build-profile.json5', 'oh-package.json5']) {
    const file = join(folder, 'entry', name)
    const obj = JSON.parse(readFileSync(file, 'utf8'))
    if (name === 'build-profile.json5') delete obj.buildOption.externalNativeOptions
    else delete obj.dependencies['libhearth.so']
    writeFileSync(file, JSON.stringify(obj))
  }
  edit(join(folder, 'scripts/build.sh'), /^.*ohpm install.*$/m, '')
  writeFileSync(path('core/Capture.ets'), `
export interface CaptureScan { durationMs: number; parts: number; gap: boolean; damagedTail: boolean }
export interface CaptureStatus { durationMs: number; savedMs: number; level: number; warning: string; recording: boolean; reason: string }
export class Capture {
  constructor(dir: string) {}
  async start(): Promise<void> { throw new Error() }
  async pause(): Promise<void> {}
  async resume(): Promise<void> { throw new Error() }
  async stop(): Promise<CaptureScan> { throw new Error() }
  status(): CaptureStatus { throw new Error() }
  static async scan(dir: string): Promise<CaptureScan> { throw new Error() }
  static async prepare(dir: string, expectedMs: number, report: (label: string) => void): Promise<string> { throw new Error() }
  static async preview(dir: string, part: number = 0): Promise<string> { throw new Error() }
}
`)
  writeFileSync(path('core/Api.ets'), `
import { common } from '@kit.AbilityKit'
import { User } from './Model'
export class RequestError extends Error {
  status: number
  constructor(status: number, reason: string) { super(reason); this.status = status }
}
export function message(error: Object): string { return '仅供预览' }
export function assertOwner(id: string): void { throw new Error() }
export async function api<T>(path: string, method: string = 'GET', body?: Object): Promise<T> {
  if (method === 'GET' && path === '/api/conversations/c0') return ${literal(detail)} as T
  throw new RequestError(404, '仅供预览')
}
export async function upload(url: string, path: string): Promise<void> { throw new Error() }
export async function loadPhoto(photoId: string, memberId: string = '', spaceId: string = ''): Promise<string> { throw new Error() }
export function restore(): User | null { return ${guest || pin ? 'null' : literal(user) + ' as User'} }
export function pendingLogin(): boolean { return ${pin} }
export function cancelLogin(): void {}
export async function login(context: common.UIAbilityContext): Promise<void> { throw new Error() }
export async function exchange(code: string): Promise<User> { ${screen === 'pin-success' ? 'return ' + literal(user) + ' as User' : 'throw new Error()'} }
export function logout(expired: boolean): void {}
`)

  const picker = ['parameters', 'choices', 'choices-empty', 'choices-back', 'choices-edit', 'choices-route'].includes(screen)
  if (picker) {
    const provider = { id: 'sample', label: '演示供应商', apiKeySet: false, baseUrl: 'https://example.org/v1',
      models: ['demo-flash', 'demo-flash-2', 'demo-flash-mini', 'demo-flash-extended',
        ...Array.from({ length: 12 }, (_, i) => 'demo-pro-' + (i + 1))] }
    const other = { ...provider, id: 'secondary', label: '第二供应商', models: ['demo-flash', 'demo-local'] }
    const data = { ...cfg, providers: [provider, other], route: { providerId: provider.id, model: provider.models[0] },
      modelSchemaVersion: 1, modelProtocols: [{ id: 'auto', label: '自动识别' }, { id: 'chat', label: '对话服务' }] }
    const schema = { protocol: 'chat', allowedProtocols: ['auto', 'chat'], notes: [],
      fields: [{ key: 'tone', type: 'enum', label: '表达风格', description: '用于控制生成文本的语气。',
        labels: { 'style-4': '简洁' }, values: Array.from({ length: 11 }, (_, i) => 'style-' + (i + 1)) }] }
    let task = ''
    if (screen === 'choices-route') {
      task = "this.section = 'route'\n    this.optionQuery = 'FLASH'"
    } else if (screen === 'choices-edit') {
      task = `const field = this.schema!.fields[0]
    this.openPicker({ title: field.label, selected: '', items: enumOptions(field) },
      (id: string) => this.fieldChanged(field.key, id))
    this.optionQuery = '简洁'
    setTimeout(() => this.finishPicker('style-4'), 500)`
    } else if (screen !== 'parameters') {
      task = `this.openPicker({ title: '模型', selected: this.model, items: this.modelChoices() },
      (id: string) => this.pickModel(id))
    this.optionQuery = '${screen === 'choices-empty' ? 'not-found' : 'FLASH'}'
    ${screen === 'choices-back' ? 'setTimeout(() => this.handleBack(), 500)' : ''}`
    }
    edit(path('pages/Settings.ets'), '    this.load()\n  }', `    this.config = ${literal(data)} as SettingsData
    this.provider = ${literal(provider)} as Provider
    this.model = 'demo-flash'
    this.schema = ${literal(schema)} as Schema
    this.section = 'parameters'
    ${task}
  }`)
  }
  const home = path('pages/Home.ets')
  const ritual = ['timer', 'paused', 'recording'].includes(screen)
  const setup = ['setup', 'resize', 'tabletop', 'trifold'].includes(screen)
  const review = screen === 'review' || screen === 'transcript'
  edit(home, '@Component\nexport struct Home', 'let opened = false\n\n@Component\nexport struct Home')
  edit(home, /  aboutToAppear\(\): void \{[\s\S]*?\n  \}/, `  aboutToAppear(): void {
    this.setBack(() => this.back())
    this.members = ${literal(members)} as Member[]
    this.remote = ${literal(conversations)} as Conversation[]
    this.spaces = ${literal(spaces)} as Space[]
    this.cfg = ${literal(cfg)} as Services
    this.ready = true
    ${picker ? "this.screen = 'settings'" : ''}
    ${ritual ? `this.draft = { title: '周六去湖边散步', memberIds: ['m1', 'm2'], settingsVersion: null }
    this.notice = '个人空间 · 仅自己可见。原声会保存在云端。'
    this.screen = 'ritual'` : ''}
    this.activeTab = ${review || screen === 'history' ? "'history'" : screen === 'mine' ? "'mine'" : "'home'"}
    ${review ? "this.review('c0')" : ''}
    ${setup ? `this.setup()
    if (!opened) {
      opened = true
      this.topic = '周六去湖边散步'
      this.selected = ['m1', 'm2']
    }` : ''}
  }`)
  if (ritual) {
    edit(path('pages/Ritual.ets'), /  aboutToAppear\(\): void \{[\s\S]*?\n  \}/, `  aboutToAppear(): void {
      this.setBack(() => true)
      ${screen === 'paused' ? `this.row = JSON.parse('{"id":"one","title":"周六去湖边散步"}') as RecordItem
      this.phase = 'paused'
      this.saved = 650000
      this.elapsed = 650000
      this.warning = '已离开前台，录音暂停。请确认后继续。'` : screen === 'recording' ? `this.row = JSON.parse('{"id":"one","title":"周六去湖边散步"}') as RecordItem
      this.phase = 'recording'
      this.elapsed = 17999000
      this.saved = 17998000
      this.levels = ticks.map((i: number) => 0.2 + Math.abs(Math.sin(i)) * 0.7)` : ''}
    }`)
  }
  if (screen === 'transcript') {
    edit(path('pages/Review.ets'), 'this.apply(detail)', 'this.apply(detail)\n      this.tab = 1')
  }

  if (screen === 'tabletop' || screen === 'trifold') {
    const fold = screen === 'tabletop'
      ? { window: 440, tall: 840, vertical: [], horizontal: [{ start: 405, size: 26 }] }
      : { window: 1180, tall: 780, vertical: [{ start: 380, size: 18 }, { start: 788, size: 20 }], horizontal: [] }
    edit(path('pages/Index.ets'), '  aboutToAppear(): void {', `  aboutToAppear(): void {
    this.fold = ${literal(fold)} as Fold`)
  }

  if (screen === 'resize') {
    const index = path('pages/Index.ets')
    // Resize the same root. Home receives only actual .onAreaChange values;
    // no remount or second draft assignment is allowed during these frames.
    edit(index, 'struct Index {', 'struct Index {\n  @State private viewport: number = 360')
    edit(index, '  aboutToAppear(): void {', `  aboutToAppear(): void {
    setTimeout(() => { this.viewport = 840 }, 2500)
    setTimeout(() => { this.viewport = 600 }, 5000)
    setTimeout(() => { this.viewport = 360 }, 7500)`)
    edit(index, /\}\.width\('100%'\)\.height\('100%'\)\.backgroundColor\(paper\)\n\s*\.onAreaChange/,
      "}.width(this.viewport).height('100%').backgroundColor(paper)\n      .onAreaChange")
  }
}
