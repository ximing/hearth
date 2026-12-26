# Hearth HTTP API

All paths absolute, JSON bodies, bearer token except login and health. Errors {code:string,message:string}. IDs UUID unless noted. Empty POSTs send {}.
```ts
type User={id:string,name:string,photoId:string|null}
type Member={id:string,name:string,color:string,avatar:string,photoId:string|null} // avatar is one emoji, an initial, or empty
type Space={id:string,name:string,owner:boolean,partnerName:string|null,photoId:string|null,inviteExpiresAt:string|null}
type Sentence={speakerName:string|null,id:string,startMs:number,endMs:number,speaker:string,memberId:string|null,text:string} // speaker e.g. A
type Point={text:string,sentenceIds:string[]}
type Summary={views:Point[],agreements:Point[],open:Point[],actions:Point[]}
type Conversation={id:string,spaceId:string|null,spaceName:string|null,readOnly:boolean,ownerName:string,title:string,startedAt:string,durationMs:number,memberIds:string[],status:"uploading"|"needs_speech"|"transcribing"|"needs_model"|"summarizing"|"done"|"failed",error:string|null,updatedAt:string,stale:boolean}
type Detail=Conversation & {sentences:Sentence[],summary:Summary|null,reviewMode:"excerpts"|"summary"|null}
type Protocol = "auto" | "deepseek/chat" | "openai/chat" | "kimi/chat" | "openai-compatible/v1/chat"
type ModelOptions = {
  protocol?: Protocol
  thinking?: "enabled" | "disabled"
  reasoningEffort?: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"
  temperature?: number
  topP?: number
  verbosity?: "low" | "medium" | "high"
  cacheTtl?: "5m" | "1h"
  maxOutputTokens?: number
}
type FieldKey = Exclude<keyof ModelOptions, "protocol">
type ModelSchema = {
  protocol: Exclude<Protocol, "auto">
  allowedProtocols: Protocol[]
  notes: string[]
  fields: Array<{
    key: FieldKey
    type: "enum" | "number" | "integer"
    label: string
    description: string
    values?: string[]
    labels?: Record<string,string>
    minimum?: number
    maximum?: number
    defaultValue?: number | string
    visibleWhen?: {key:FieldKey,values:(string|null)[]}[]
    conflictsWith?: FieldKey[]
  }>
}
type Provider={id:string,label:string,baseUrl:string,models:string[],apiKeySet:boolean,modelOptions:Record<string,ModelOptions>,temperature?:number,modelParameters:Record<string,{temperature?:number}>,modelCapabilities:Record<string,{protocol:string,temperature:boolean}>}
type Settings={version:string,modelSchemaVersion:1,modelProtocols:{id:Protocol,label:string}[],modelParametersVersion:1,speechConfigured:boolean,providers:Provider[],route:{providerId:string,model:string}|null}
```
- GET /health
- Browser GET /api/auth/oidc/start?challenge=<hex SHA256(verifier)> (verifier random 32 bytes hex string) returns through /api/auth/oidc/callback. The callback returns to hearth://auth/callback?code=... or hearth://auth/callback?error=oidc_failed. Android, MiuiBrowser, HarmonyOS, OpenHarmony and ArkWeb user agents receive a return link plus an 8-digit fallback code. Other browsers redirect directly with a 43-character code. Only the originating app with the matching verifier can exchange this single-use code within 90 seconds.
- When configured, `GET /api/auth/oidc/dedicated/start?challenge=…` and `/api/auth/oidc/dedicated/callback` use the Hearth-only identity provider and a single allowed subject. Browser cookies and authorization state are scoped to that provider. The same mobile exchange applies with a one-day session.
- POST /api/auth/oidc/mobile-exchange {code,verifier} → {token:string,user:User}. GET /api/me → User. POST /api/logout → {ok:true}
- PUT /api/me/photo {photo:string|null} → {photoId:string|null}
- GET /api/me/photo and GET /api/members/:id/photo → {photoId:string,photo:string}. Owner only. Missing photos and other accounts’ member photos return 404. Each replacement generates a new UUID, including a re-upload of the same image. Personal and family photo bytes appear only in these two reads.
- Photos must be 256 × 256 JPEGs up to 80 KiB before Base64 encoding, submitted as `data:image/jpeg;base64,...`. The server re-encodes the image without metadata. Send null to clear. Omitting photo on a member edit preserves the current image. IDs are server-assigned and cannot be provided on writes.
- GET /api/members → Member[]. POST /api/members {name,color,avatar,photo?:string|null} → Member. PATCH /api/members/:id partial same → Member. DELETE /api/members/:id → {ok:true}
- GET /api/settings → Settings. All settings writes return Settings. PUT /api/settings/speech {appKey,accessKeyId,accessKeySecret}. DELETE /api/settings/speech. POST /api/settings/speech/test {} → {ok:true} (checks access, not project). See [model settings](#model-settings) for model-specific calls.
- GET /api/conversations → Conversation[] newest first. GET /api/conversations/:id → Detail. reviewMode is excerpts for transcript extracts, summary for a model review, and null when unavailable. All timestamps ISO.
- POST /api/conversations {id:stable UUID generated on device,title,startedAt,durationMs,memberIds:string[],sizeBytes:number,md5?:string,spaceId?:string|null,settingsVersion:string|null} → {conversation:Detail,uploadUrl:string|null}. md5 is the lowercase hexadecimal file digest. Pass settings.version shown at consent, null if unavailable. Idempotent by id. PUT raw m4a bytes to uploadUrl as audio/mp4 without Authorization. URL null when already uploaded. POST /api/conversations/:id/complete {} → Detail. Poll GET for progress.
- GET /api/conversations/:id/audio → {url:string}. DELETE /api/conversations/:id → {ok:true}.
- PATCH /api/conversations/:id {speaker:string,memberId:string|null} OR {sentenceId:string,memberId?:string|null,text?:string} OR {title:string} → Detail. For a group, speaker is original label. Sentence ID overrides survive group changes. Summary attribution is rendered by server.
- Only the recording owner can PATCH `{"title":"…"}` with no other fields. Missing, deleted and other accounts’ conversations return 404, including a partner’s recording in a space you created. The API trims whitespace and accepts up to 200 UTF-16 code units. An empty title defaults to `围炉时光` on creation but stays empty on PATCH. Android sends `围炉时光` when clearing a topic. Its usual limit is 64, extended to 200 when editing an existing longer title.
- The last committed title wins. A fresh GET before saving can detect intervening edits but cannot prevent a simultaneous overwrite. Renaming updates `updatedAt`, preserves `startedAt` ordering, sharing, transcript, review and processing state, and starts no jobs. Refresh lists and local search from the returned detail or a fresh read.
- POST /api/conversations/:id/retry {settingsVersion:string} → Detail uses current settings after confirmation. Retries summary only if transcript exists.

## Model settings

`GET /api/settings` returns the caller's settings and an opaque `version`. Model keys stay in the encrypted account record. Supply a key on creation and whenever the base URL changes. Include the version path in the HTTPS base URL and omit `/chat/completions`. Selecting a protocol changes request encoding only.

| Method and route | Body | Result |
| --- | --- | --- |
| `POST /api/settings/providers` | `{label,baseUrl,models,apiKey,version?,modelOptions?}` | Updated `Settings` |
| `PATCH /api/settings/providers/:id` | Partial fields as above | Updated `Settings` |
| `DELETE /api/settings/providers/:id` | `{}` | Updated `Settings` |
| `PUT /api/settings/route` | `{providerId,model}` | Updated `Settings` |
| `POST /api/settings/providers/:id/schema` | `{model,protocol?,version?}` | `ModelSchema` for a saved model, without contacting a model service |
| `POST /api/settings/providers/:id/test` | `{model,version?}` | `{ok:true}` after one successful request with the saved configuration |

- When `modelSchemaVersion` is 1, render the returned schema for the selected model. An omitted preview protocol uses the saved choice. Request `auto` explicitly to preview automatic routing. Match `allowedProtocols` against `modelProtocols` for labels. The resolved protocol can differ from the stored choice.
- Require all `visibleWhen` clauses to match, treating an unset value as `null`. Drop hidden and conflicting overrides when a choice changes. Omit a field to use its default. The server rejects unknown fields, arbitrary payload extensions and invalid combinations. Protocol and model restrictions may narrow the ranges and choices above.
- Include the current `version` on writes, previews and probes. It is mandatory when submitting `modelOptions`. A stale version returns HTTP 409 `SETTINGS_CHANGED`. Reload settings and ask the user to review the change. Do not automatically retry a probe. Changing settings invalidates earlier consent for pending work.
- Each supplied `modelOptions` entry replaces that model’s complete override set. Other models keep their settings. For example, `{"version":"<settings.version>","modelOptions":{"example":{"maxOutputTokens":8192}}}` selects a custom output limit. Sending `{"version":"<settings.version>","modelOptions":{"example":{}}}` resets just that model to automatic routing and defaults. Removing a model clears its settings and any route pointing to it.
- Summaries default to 4096 output tokens with an allowed range of 4096–16384. A probe uses the same saved protocol and sampling or reasoning options with a short test prompt, a 20-token cap and no summary-specific JSON format. Reasoning can exhaust the test budget before returning text. Probes never accept draft options or an alternate URL.
- Legacy `modelParametersVersion:1` clients read `modelCapabilities[model].temperature` and submit a complete `modelParameters` temperature map. Omitted entries clear applicable temperatures only. Advanced fields remain unchanged. After migration, stale temperature values that conflict with thinking or Top P cannot reappear. The older provider-level `temperature` applies only until per-model settings take over. Never combine either legacy format with `modelOptions` in the same write.

## Shared spaces

A signed-in account may own or join multiple independent spaces. Each holds its creator and at most one invited account. Personal space uses `spaceId: null`. Remember the selected space on-device per account. If it disappears after a refresh, return to personal space.

| Method and route | Input | Response |
| --- | --- | --- |
| `GET /api/spaces` | — | `Space[]` for the caller |
| `POST /api/spaces` | `{name, photo?, conversationIds?:string[]}` | `Space`. Only the selected recordings are moved. Empty or omitted IDs are allowed. |
| `PATCH /api/spaces/:id` | `{name?, photo?}` | Updated `Space`, creator only |
| `GET /api/spaces/:id/photo` | — | `{photoId,photo}`, space members only. Same JPEG rules as profile photos. |
| `POST /api/spaces/:id/invite` | `{}` | `{code,expiresAt}`. Creator only, unoccupied spaces. Replaces any previous code. |
| `DELETE /api/spaces/:id/invite` | — | `{ok:true}`. Creator revokes the pending code. |
| `POST /api/spaces/preview` | `{code}` | `{name,inviterName}`. No member IDs or conversation data. |
| `POST /api/spaces/join` | `{code}` | `Space`. Call after the recipient confirms the preview. |
| `DELETE /api/spaces/:id` | — | `{ok:true}`. Either participant dissolves this space. |
| `POST /api/conversations/move` | `{ids:string[],spaceId:string\|null}` | `{ok:true}`. One to 1,000 uploaded conversations owned by the caller. |

- The 16-character invite has 80 random bits. Copy it when issued. The server stores only the SHA-256 digest. Codes expire after 24 hours, accept lowercase, spaces and hyphens, and cannot be consumed twice or by the creator. Issue, preview and join share a per-minute limit of 20 attempts per account and 100 per IP per service process.
- Joining gives access to already uploaded conversations explicitly put in that space, and later uploads assigned to it. `GET /api/conversations` includes only the caller’s recordings. Add `?shared=1` to include eligible partner recordings from every current space. Filter by `spaceId` on the client.
- `readOnly` indicates partner records. The partner may request detail and playback. Shared views include the conversation’s assigned speaker display names only, return `memberIds:[]`, `memberId:null` and `error:null`, and expose no account IDs, member photos, settings or edit history. All mutations remain owner-only, including when the partner created the space.
- Omitting `spaceId` or providing null on creation makes a recording personal. On a new upload a stale or foreign space UUID falls back to personal storage. Inspect the returned `spaceId` to notify the user. Reusing an existing recording ID never changes its owner or destination. Only the move endpoint and explicit selection during space creation can reassign uploaded records. Invalid batch destinations and unauthorized or unuploaded records fail the entire operation. Moving to null returns records to personal storage.
- Dissolving a space revokes invites, removes memberships and clears its destination on all recordings, including pending uploads and background jobs. New requests for partner data fail immediately. A previously issued signed playback URL may work for up to five minutes. Rejoining the same person in a new space does not restore access.

## 公开说明与注销

- `GET /privacy`、`GET /terms`、`GET /support` 返回无需登录的中文 HTML，正文与鸿蒙应用内离线文本一致。更新时同步修改 `apps/server/src/notices.ts` 的日期与内容，并复制到 `apps/harmony/entry/src/main/ets/core/Notices.ts`。
- `POST /api/account/close` 仅接受已登录的当前账号。请求体为 `{"accountId":"当前用户 UUID","confirmation":"注销围炉"}`，必须先核对账号、明确展示不可恢复的影响并由用户主动确认。收到 `{"closed":true}` 后才可以清理本机相应账号的录音和偏好。超时或异常时不要推定成功，也不要自动重试。
- 在一个事务中撤销围炉的全部会话与授权码、删除该账号的家庭档案和服务配置、解散共同空间、删除本人发起的对话和历史总结。对方发起的记录保留在其个人空间。统一身份服务及其他应用不受影响。再次使用统一登录会重新建立一个空账号。
- 丢弃的云端录音只保留随机对象键至 `discarded_audio`。后台进程删除原声和暂存对象，超过 15 分钟上传签名时限后再复查一次。失败或进程重启时由租约超时恢复。已经发送至第三方的请求与其他设备离线保存的文件独立处理。
