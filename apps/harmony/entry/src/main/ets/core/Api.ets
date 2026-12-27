import { common } from '@kit.AbilityKit'
import { asset } from '@kit.AssetStoreKit'
import { util } from '@kit.ArkTS'
import { BusinessError } from '@kit.BasicServicesKit'
import { cryptoFramework } from '@kit.CryptoArchitectureKit'
import { rcp } from '@kit.RemoteCommunicationKit'
import { User } from './Model'

const origin = 'https://hearth.aimo.plus'
const RCP_TIMEOUT = 1007900028
const RCP_CANCELED = 1007900992
const RCP_SESSION_CLOSED = 1007900993
const PHOTO_CACHE_LIMIT = 32

interface Session { user: User; token: string }
interface Failure { message?: string }
interface Photo { photoId: string; photo: string }
interface Exchange { code: string; verifier: string }

let auth: Session | null = null
let apiSession: rcp.Session | null = null
let uploadSession: rcp.Session | null = null
const activeApiRequests = new Set<() => void>()
const photos = new Map<string, Promise<string>>()
const resolvedPhotos = new Map<string, string>()

export class CancelToken {
  aborted: boolean = false
  private handlers: Array<() => void> = []

  onCancel(fn: () => void): void {
    if (this.aborted) {
      try { fn() } catch {}
      return
    }
    this.handlers.push(fn)
  }

  offCancel(fn: () => void): void {
    const idx = this.handlers.indexOf(fn)
    if (idx >= 0) this.handlers.splice(idx, 1)
  }

  cancel(): void {
    if (this.aborted) return
    this.aborted = true
    const list = this.handlers.splice(0, this.handlers.length)
    for (const fn of list) {
      try { fn() } catch {}
    }
  }
}

export class RequestError extends Error {
  status: number
  canceled: boolean
  constructor(status: number, text: string, canceled: boolean = false) {
    super(text)
    this.status = status
    this.canceled = canceled
    this.name = 'RequestError'
  }
}

export function message(error: Object): string {
  return error instanceof RequestError ? error.message : '暂时无法连接，请检查网络后再试。'
}

export function assertOwner(owner: string): void {
  if (!owner || auth?.user.id !== owner) throw new RequestError(401, '请重新登录。')
}

function errorCode(error: Object): number {
  const err = error as BusinessError
  return typeof err?.code === 'number' ? err.code : 0
}

function getApiSession(): rcp.Session {
  if (!apiSession) apiSession = rcp.createSession()
  return apiSession
}

function resetApiSession(failed: rcp.Session): void {
  if (apiSession === failed) apiSession = null
  try { failed.close() } catch {}
}

function getUploadSession(): rcp.Session {
  if (!uploadSession) uploadSession = rcp.createSession()
  return uploadSession
}

function resetUploadSession(failed: rcp.Session): void {
  if (uploadSession === failed) uploadSession = null
  try { failed.close() } catch {}
}

export async function api<T>(path: string, method: string = 'GET', body?: Object, token?: CancelToken): Promise<T> {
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
  for (let attempt = 0; attempt < 2; attempt++) {
    if (token?.aborted) throw new RequestError(0, '操作已取消。', true)
    const client = getApiSession()
    const req = new rcp.Request(origin + path, method, headers, data)
    req.configuration = { transfer: { autoRedirect: false, timeout: { connectMs: 12000, transferMs: probe ? 95000 : 30000 } } }
    const abort = (): void => {
      try { client.cancel(req) } catch {}
    }
    activeApiRequests.add(abort)
    if (token) token.onCancel(abort)
    try {
      const response = await client.fetch(req)
      if (token?.aborted) throw new RequestError(0, '操作已取消。', true)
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
      const code = errorCode(e as Object)
      if (code === RCP_SESSION_CLOSED) {
        resetApiSession(client)
        if (attempt === 0 && !token?.aborted && auth === current) continue
      }
      if (code === RCP_CANCELED || token?.aborted) {
        throw new RequestError(0, '操作已取消。', true)
      }
      if (code === RCP_TIMEOUT) {
        throw new RequestError(408, probe
          ? '测试等待超时。请求可能已经送达，请先核对服务商用量再决定是否重试。'
          : '请求超时，请检查网络后重试。')
      }
      throw new RequestError(0, '无法连接围炉，请检查网络。')
    } finally {
      activeApiRequests.delete(abort)
      if (token) token.offCancel(abort)
    }
  }
  throw new RequestError(0, '无法连接围炉，请检查网络。')
}

// Never forward the account bearer to a signed object-storage URL.
export async function upload(url: string, path: string, token?: CancelToken): Promise<void> {
  if (!url.startsWith('https://')) throw new RequestError(422, '录音上传地址无效。')
  for (let attempt = 0; attempt < 2; attempt++) {
    if (token?.aborted) throw new RequestError(0, '操作已取消。', true)
    const client = getUploadSession()
    const request = new rcp.Request(url, 'PUT', { 'content-type': 'audio/mp4' }, new rcp.UploadFromFile(path))
    request.configuration = { transfer: { autoRedirect: false, timeout: { connectMs: 15000, transferMs: 1800000 } } }
    const abort = (): void => {
      try { client.cancel(request) } catch {}
    }
    if (token) token.onCancel(abort)
    try {
      const response = await client.fetch(request)
      if (token?.aborted) throw new RequestError(0, '操作已取消。', true)
      if (response.statusCode < 200 || response.statusCode >= 300) throw new Error()
      return
    } catch (e) {
      if (e instanceof RequestError) throw e
      const code = errorCode(e as Object)
      if (code === RCP_SESSION_CLOSED) {
        resetUploadSession(client)
        if (attempt === 0 && !token?.aborted) continue
      }
      if (code === RCP_CANCELED || token?.aborted) {
        throw new RequestError(0, '操作已取消。', true)
      }
      throw new RequestError(502, '原声仍在本机。上传未完成，请稍后重试。')
    } finally {
      if (token) token.offCancel(abort)
    }
  }
  throw new RequestError(502, '原声仍在本机。上传未完成，请稍后重试。')
}

function photoPath(memberId: string = '', spaceId: string = ''): string {
  return (spaceId ? '/api/spaces/' + spaceId : memberId ? '/api/members/' + memberId : '/api/me') + '/photo'
}

function photoKey(photoId: string, memberId: string = '', spaceId: string = ''): string {
  return photoPath(memberId, spaceId) + ':' + photoId
}

export function peekPhoto(photoId: string, memberId: string = '', spaceId: string = ''): string {
  if (!photoId) return ''
  return resolvedPhotos.get(photoKey(photoId, memberId, spaceId)) || ''
}

export function loadPhoto(photoId: string, memberId: string = '', spaceId: string = ''): Promise<string> {
  const path = photoPath(memberId, spaceId)
  const key = path + ':' + photoId
  const cached = resolvedPhotos.get(key)
  if (cached) return Promise.resolve(cached)
  const hit = photos.get(key)
  if (hit) return hit
  const sessionAtStart = auth
  const flight = api<Photo>(path).then((result: Photo): string => {
    if (result.photoId !== photoId) throw new Error()
    if (auth === sessionAtStart) {
      resolvedPhotos.set(key, result.photo)
      if (resolvedPhotos.size > PHOTO_CACHE_LIMIT) {
        const first = resolvedPhotos.keys().next()
        if (!first.done) resolvedPhotos.delete(first.value)
      }
    }
    return result.photo
  })
  photos.set(key, flight)
  if (photos.size > PHOTO_CACHE_LIMIT) {
    const first = photos.keys().next()
    if (!first.done) photos.delete(first.value)
  }
  flight.catch(() => { if (photos.get(key) === flight) photos.delete(key) })
  return flight
}

function alias(name: string): asset.AssetMap {
  const map: asset.AssetMap = new Map()
  map.set(asset.Tag.ALIAS, util.TextEncoder.create().encodeInto('hearth.' + name))
  return map
}

function save(name: string, value: string): void {
  const map = alias(name)
  map.set(asset.Tag.SECRET, util.TextEncoder.create().encodeInto(value))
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
  try {
    const stored = JSON.parse(raw) as Session
    if (!stored || typeof stored !== 'object' || !stored.user || typeof stored.user !== 'object' ||
      typeof stored.user.id !== 'string' || !stored.user.id ||
      typeof stored.token !== 'string' || !stored.token) {
      try { clear('session') } catch {}
      return null
    }
    auth = stored
    return stored.user
  } catch {
    try { clear('session') } catch {}
    return null
  }
}

export function pendingLogin(): boolean {
  return !!read('verifier')
}

export function cancelLogin(): void {
  clear('verifier')
}

export async function login(context: common.UIAbilityContext): Promise<void> {
  const verifier = hex((await cryptoFramework.createRandom().generateRandom(32)).data)
  const digest = cryptoFramework.createMd('SHA256')
  await digest.update({ data: util.TextEncoder.create().encodeInto(verifier) })
  const challenge = hex((await digest.digest()).data)
  save('verifier', verifier)
  try {
    await context.openLink(origin + '/api/auth/oidc/start?client=harmony&challenge=' + challenge, { appLinkingOnly: false })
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
  resolvedPhotos.clear()
  auth = next
  return next.user
}

function sendLogout(bearer: string): void {
  const send = (attempt: number): void => {
    const client = getApiSession()
    const headers: rcp.RequestHeaders = {
      'accept': 'application/json',
      'content-type': 'application/json',
      'authorization': 'Bearer ' + bearer
    }
    const req = new rcp.Request(origin + '/api/logout', 'POST', headers, '{}')
    req.configuration = { transfer: { autoRedirect: false, timeout: { connectMs: 12000, transferMs: 15000 } } }
    client.fetch(req).catch((e: Object) => {
      if (errorCode(e) === RCP_SESSION_CLOSED) {
        resetApiSession(client)
        if (attempt === 0) send(1)
      }
    })
  }
  send(0)
}

export function logout(expired: boolean): void {
  const previous = auth
  auth = null
  photos.clear()
  resolvedPhotos.clear()
  AppStorage.setOrCreate('hearth.expired', false)
  const inflight = Array.from(activeApiRequests)
  activeApiRequests.clear()
  for (const abort of inflight) {
    try { abort() } catch {}
  }
  if (!expired && previous) {
    sendLogout(previous.token)
  }
  clear('session')
}
