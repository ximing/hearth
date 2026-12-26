import { common } from '@kit.AbilityKit'
import { preferences } from '@kit.ArkData'
import { fileIo as fs } from '@kit.CoreFileKit'
import { revision } from './Notices'
import { reminderKey } from './Reminder'
import { api, assertOwner, RequestError } from './Api'

const consentKey = 'accepted-notice-v2'
interface CloseRequest { accountId: string; confirmation: string }
interface CloseResult { closed: boolean }

export function accepted(context: common.UIAbilityContext): boolean {
  const prefs = preferences.getPreferencesSync(context, { name: 'hearth' })
  return prefs.getSync(consentKey, '') === revision
}

export async function remember(context: common.UIAbilityContext, agree: boolean): Promise<void> {
  const prefs = preferences.getPreferencesSync(context, { name: 'hearth' })
  prefs.putSync(consentKey, agree ? revision : '')
  try { await prefs.flush() } catch {
    prefs.putSync(consentKey, '')
    throw new RequestError(0, '无法保存隐私选择，请检查可用空间后重试。')
  }
}

// A lost response is not proof of closure. Never erase unsent audio on
// errors or a timeout, or an unrelated user's recordings on this device.
export async function closeAccount(context: common.UIAbilityContext, owner: string, confirmation: string): Promise<boolean> {
  assertOwner(owner)
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(owner) || confirmation !== '注销围炉') {
    throw new RequestError(400, '请核对账号并输入「注销围炉」。')
  }
  const request: CloseRequest = { accountId: owner, confirmation }
  const result = await api<CloseResult>('/api/account/close', 'POST', request)
  if (result.closed !== true) throw new RequestError(0, '未确认注销结果，请核对账号。')
  const dir = context.filesDir + '/recordings/' + owner
  let clean = true
  try { if (fs.accessSync(dir)) await fs.rmdir(dir) } catch { clean = false }
  try {
    const prefs = preferences.getPreferencesSync(context, { name: 'hearth' })
    prefs.deleteSync('space/' + owner)
    prefs.deleteSync(reminderKey(owner))
    await remember(context, false)
  } catch { clean = false }
  return clean
}
