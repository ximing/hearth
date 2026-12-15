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
type ModelParameters=Record<string,{temperature?:number}>
type Provider={id:string,label:string,baseUrl:string,models:string[],temperature?:number,apiKeySet:boolean,modelParameters:ModelParameters,modelCapabilities:Record<string,{protocol:string,temperature:boolean}>}
type Settings={version:string,modelParametersVersion:1,speechConfigured:boolean,providers:Provider[],route:{providerId:string,model:string}|null}
```
- GET /health
- Browser GET /api/auth/oidc/start?challenge=<hex SHA256(verifier)> (verifier random 32 bytes hex string) returns through /api/auth/oidc/callback. The return page opens hearth://auth/callback?code=... or ?error=... and shows an 8-digit fallback code for browsers that block the link. Only the originating app with the matching verifier can exchange this single-use code within 90 seconds.
- POST /api/auth/oidc/mobile-exchange {code,verifier} → {token:string,user:User}. GET /api/me → User. POST /api/logout → {ok:true}
- PUT /api/me/photo {photo:string|null} → {photoId:string|null}
- GET /api/me/photo and GET /api/members/:id/photo → {photoId:string,photo:string}. Owner only. Missing photos and other accounts’ member photos return 404. Each replacement generates a new UUID, including a re-upload of the same image. Personal and family photo bytes appear only in these two reads.
- Photos must be 256 × 256 JPEGs up to 80 KiB before Base64 encoding, submitted as `data:image/jpeg;base64,...`. The server re-encodes the image without metadata. Send null to clear. Omitting photo on a member edit preserves the current image. IDs are server-assigned and cannot be provided on writes.
- GET /api/members → Member[]. POST /api/members {name,color,avatar,photo?:string|null} → Member. PATCH /api/members/:id partial same → Member. DELETE /api/members/:id → {ok:true}
- GET /api/settings → Settings. All settings writes return Settings. PUT /api/settings/speech {appKey,accessKeyId,accessKeySecret}. DELETE /api/settings/speech. POST /api/settings/providers {label,baseUrl,models,apiKey,modelParameters?}. PATCH /api/settings/providers/:id partial same. DELETE /api/settings/providers/:id. PUT /api/settings/route {providerId,model}. Keep the provider base URL, including its version path if any, without /chat/completions. Changing it requires a fresh API key.
- When modelParametersVersion is 1, use modelCapabilities[model].temperature to decide whether to offer an override (0–2 inclusive). A compatible gateway may ignore this field. New settings use model defaults unless explicitly set. PATCH without modelParameters preserves applicable overrides. Sending the map replaces all overrides for this provider. Remove an entry to reset one model, or send {} for the whole map to reset all. Legacy provider-level temperature is honored on supported models until per-model settings take over. Older clients cannot overwrite a per-model map with a provider-wide value.
- POST /api/settings/providers/:id/test {model} → {ok:true}. POST /api/settings/speech/test {} → {ok:true} (checks access, not project).
- GET /api/conversations → Conversation[] newest first. GET /api/conversations/:id → Detail. reviewMode is excerpts for transcript extracts, summary for a model review, and null when unavailable. All timestamps ISO.
- POST /api/conversations {id:stable UUID generated on device,title,startedAt,durationMs,memberIds:string[],sizeBytes:number,md5?:string,spaceId?:string|null,settingsVersion:string|null} → {conversation:Detail,uploadUrl:string|null}. md5 is the lowercase hexadecimal file digest. Pass settings.version shown at consent, null if unavailable. Idempotent by id. PUT raw m4a bytes to uploadUrl as audio/mp4 without Authorization. URL null when already uploaded. POST /api/conversations/:id/complete {} → Detail. Poll GET for progress.
- GET /api/conversations/:id/audio → {url:string}. DELETE /api/conversations/:id → {ok:true}.
- PATCH /api/conversations/:id {speaker:string,memberId:string|null} OR {sentenceId:string,memberId?:string|null,text?:string} OR {title:string} → Detail. For a group, speaker is original label. Sentence ID overrides survive group changes. Summary attribution is rendered by server.
- POST /api/conversations/:id/retry {settingsVersion:string} → Detail uses current settings after confirmation. Retries summary only if transcript exists.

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
