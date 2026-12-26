import { common } from '@kit.AbilityKit'
import { asset } from '@kit.AssetStoreKit'
import { util } from '@kit.ArkTS'
import { BusinessError } from '@kit.BasicServicesKit'
import { cryptoFramework } from '@kit.CryptoArchitectureKit'
import { rcp } from '@kit.RemoteCommunicationKit'
import { User } from './Model'

const origin = 'https://hearth.aimo.plus'
interface Session { user: User; token: string }
interface Failure { message?: string }
interface Photo { photoId: string; photo: string }
interface Exchange { code: string; verifier: string }
let auth: Session | null = null
const photos = new Map<string, Promise<string>>()

export class RequestError extends Error {
  status: number
  constructor(status: number, text: string) {
    super(text)
    this.status = status
    this.name = 'RequestError'
  }
}

export function message(error: Object): string {
  return error instanceof RequestError ? error.message : '暂时无法连接，请检查网络后再试。'
}

export function assertOwner(owner: string): void {
  if (!owner || auth?.user.id !== owner) throw new RequestError(401, '请重新登录。')
}

export async function api<T>(path: string, method: string = 'GET', body?: Object): Promise<T> {
  const current = auth
  if (!path.startsWith('/api/') || (!current && path !== '/api/auth/oidc/mobile-exchange')) {
    throw new RequestError(401, '请重新登录。')
  }
  const probe = method === 'POST' && /^\/api\/settings\/providers\/[^/]+\/test$/.test(path)
  const headers: rcp.RequestHeaders = { 'accept': 'application/json' }
  if (current) headers.authorization = 'Bearer ' + current.token
  let data: string | undefined = undefined
  if (method !== 'GET' && method !== 'DELETE') {
    headers['content-type'] = 'application/json'
    data = body ? JSON.stringify(body) : '{}'
  }
  const client = rcp.createSession()
  try {
    const req = new rcp.Request(origin + path, method, headers, data)
    req.configuration = { transfer: { autoRedirect: false, timeout: { connectMs: 12000, transferMs: probe ? 95000 : 30000 } } }
    const response = await client.fetch(req)
    if (auth !== current) throw new RequestError(401, '账号已切换。')
    if (response.statusCode === 401 && current) AppStorage.setOrCreate('hearth.expired', true)
    const text = response.toString() || 'null'
    if (response.statusCode < 200 || response.statusCode >= 300) {
      let error: Failure | null = null
      try { error = JSON.parse(text) as Failure } catch {}
      throw new RequestError(response.statusCode, error?.message || '服务暂时不可用，请稍后再试。')
    }
    const parsed = JSON.parse(text) as T
    if (!parsed) throw new RequestError(502, '没有收到有效结果。')
    return parsed
  } catch (e) {
    if (e instanceof RequestError) throw e
    throw new RequestError(0, probe ? '未收到测试结果，请先核对服务商用量再决定是否重试。' : '无法连接围炉，请检查网络。')
  } finally {
    client.close()
  }
}

// Never forward the account bearer to a signed object-storage URL.
export async function upload(url: string, path: string): Promise<void> {
  if (!url.startsWith('https://')) throw new RequestError(422, '录音上传地址无效。')
  const client = rcp.createSession()
  try {
    const request = new rcp.Request(url, 'PUT', { 'content-type': 'audio/mp4' }, new rcp.UploadFromFile(path))
    request.configuration = { transfer: { autoRedirect: false, timeout: { connectMs: 15000, transferMs: 1800000 } } }
    const response = await client.fetch(request)
    if (response.statusCode < 200 || response.statusCode >= 300) throw new Error()
  } catch {
    throw new RequestError(502, '原声仍在本机。上传未完成，请稍后重试。')
  } finally {
    client.close()
  }
}

export function loadPhoto(photoId: string, memberId: string = '', spaceId: string = ''): Promise<string> {
  const path = (spaceId ? '/api/spaces/' + spaceId : memberId ? '/api/members/' + memberId : '/api/me') + '/photo'
  const key = path + ':' + photoId
  const hit = photos.get(key)
  if (hit) return hit
  const flight = api<Photo>(path).then((result: Photo): string => {
    if (result.photoId !== photoId) throw new Error()
    return result.photo
  })
  photos.set(key, flight)
  if (photos.size > 32) photos.delete(photos.keys().next().value)
  flight.catch(() => { if (photos.get(key) === flight) photos.delete(key) })
  return flight
}

function alias(name: string): asset.AssetMap {
  const map: asset.AssetMap = new Map()
  map.set(asset.Tag.ALIAS, new util.TextEncoder().encodeInto('hearth.' + name))
  return map
}

function save(name: string, value: string): void {
  const map = alias(name)
  map.set(asset.Tag.SECRET, new util.TextEncoder().encodeInto(value))
  map.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_UNLOCKED)
  map.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE)
  asset.addSync(map)
}

function read(name: string): string {
  const map = alias(name)
  map.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL)
  try {
    const found = asset.querySync(map)
    if (!found.length) return ''
    return util.TextDecoder.create('utf-8').decodeToString(found[0].get(asset.Tag.SECRET) as Uint8Array)
  } catch (e) {
    if ((e as BusinessError).code === asset.ErrorCode.NOT_FOUND) return ''
    throw new RequestError(0, '暂时无法读取登录信息，请解锁后重试。')
  }
}

function clear(name: string): void {
  try { asset.removeSync(alias(name)) } catch (e) {
    if ((e as BusinessError).code !== asset.ErrorCode.NOT_FOUND) throw new RequestError(0, '未能清除登录信息，请重试。')
  }
}

function hex(bytes: Uint8Array): string {
  let result = ''
  bytes.forEach((byte: number) => { result += byte.toString(16).padStart(2, '0') })
  return result
}

export function restore(): User | null {
  const raw = read('session')
  if (!raw) return null
  const stored = JSON.parse(raw) as Session
  if (!stored.user?.id || !stored.token) return null
  auth = stored
  return stored.user
}

export function pendingLogin(): boolean {
  return !!read('verifier')
}

export function cancelLogin(): void {
  clear('verifier')
}

export async function login(context: common.UIAbilityContext, dedicated: boolean = false): Promise<void> {
  const verifier = hex((await cryptoFramework.createRandom().generateRandom(32)).data)
  const digest = cryptoFramework.createMd('SHA256')
  await digest.update({ data: new util.TextEncoder().encodeInto(verifier) })
  const challenge = hex((await digest.digest()).data)
  save('verifier', verifier)
  const start = dedicated ? '/api/auth/oidc/dedicated/start' : '/api/auth/oidc/start'
  try {
    await context.openLink(origin + start + '?challenge=' + challenge, { appLinkingOnly: false })
  } catch {
    cancelLogin()
    throw new RequestError(0, '无法打开登录页，请检查浏览器后重试。')
  }
}

export async function exchange(code: string): Promise<User> {
  const verifier = read('verifier')
  if (!verifier || auth) throw new RequestError(401, '请在这台设备上重新发起登录。')
  const body: Exchange = { code, verifier }
  const next = await api<Session>('/api/auth/oidc/mobile-exchange', 'POST', body)
  if (!next.token || !next.user?.id || read('verifier') !== verifier) throw new RequestError(401, '请重新登录。')
  next.user.email = next.user.email || ''
  try {
    clear('verifier')
    save('session', JSON.stringify(next))
  } catch {
    throw new RequestError(0, '未能安全保存登录信息，请解锁后重新登录。')
  }
  photos.clear()
  auth = next
  return next.user
}

export function logout(expired: boolean): void {
  clear('session')
  if (!expired && auth) api<Object>('/api/logout', 'POST').catch(() => {})
  photos.clear()
  auth = null
  AppStorage.setOrCreate('hearth.expired', false)
}
