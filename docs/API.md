# Hearth HTTP API

All paths absolute, JSON bodies, bearer token except login and health. Errors {code:string,message:string}. IDs UUID unless noted. Empty POSTs send {}.
```ts
type User={id:string,name:string}
type Member={id:string,name:string,color:string,avatar:string} // emoji or empty
type Sentence={id:string,startMs:number,endMs:number,speaker:string,memberId:string|null,text:string} // speaker e.g. A
type Point={text:string,sentenceIds:string[]}
type Summary={views:Point[],agreements:Point[],open:Point[],actions:Point[]}
type Conversation={id:string,title:string,startedAt:string,durationMs:number,memberIds:string[],status:"uploading"|"needs_speech"|"transcribing"|"needs_model"|"summarizing"|"done"|"failed",error:string|null,updatedAt:string,stale:boolean}
type Detail=Conversation & {sentences:Sentence[],summary:Summary|null}
type Provider={id:string,label:string,baseUrl:string,models:string[],temperature:number,apiKeySet:boolean}
type Settings={version:string,speechConfigured:boolean,providers:Provider[],route:{providerId:string,model:string}|null}
```
- GET /health
- Browser GET /api/auth/oidc/start?challenge=<hex SHA256(verifier)> (verifier random 32 bytes hex string) returns through /api/auth/oidc/callback. The return page opens hearth://auth/callback?code=... or ?error=... and shows an 8-digit fallback code for browsers that block the link. Only the originating app with the matching verifier can exchange this single-use code within 90 seconds.
- POST /api/auth/oidc/mobile-exchange {code,verifier} → {token:string,user:User}. GET /api/me → User. POST /api/logout → {ok:true}
- GET /api/members → Member[]. POST /api/members {name,color,avatar} → Member. PATCH /api/members/:id partial same → Member. DELETE /api/members/:id → {ok:true}
- GET /api/settings → Settings. All settings writes return Settings. PUT /api/settings/speech {appKey,accessKeyId,accessKeySecret}. DELETE /api/settings/speech. POST /api/settings/providers {label,baseUrl,models,apiKey,temperature?}. PATCH /api/settings/providers/:id partial same. DELETE /api/settings/providers/:id. PUT /api/settings/route {providerId,model}. Base URL includes /v1 or /compatible-mode/v1, excludes /chat/completions.
- POST /api/settings/providers/:id/test {model} → {ok:true}. POST /api/settings/speech/test {} → {ok:true} (checks access, not project).
- GET /api/conversations → Conversation[] newest first. GET /api/conversations/:id → Detail. All timestamps ISO.
- POST /api/conversations {id:stable UUID generated on device,title,startedAt,durationMs,memberIds:string[],sizeBytes:number,md5?:string,settingsVersion:string|null} → {conversation:Detail,uploadUrl:string|null}. md5 is the lowercase hexadecimal file digest. Pass settings.version shown at consent, null if unavailable. Idempotent by id. PUT raw m4a bytes to uploadUrl as audio/mp4 without Authorization. URL null when already uploaded. POST /api/conversations/:id/complete {} → Detail. Poll GET for progress.
- GET /api/conversations/:id/audio → {url:string}. DELETE /api/conversations/:id → {ok:true}.
- PATCH /api/conversations/:id {speaker:string,memberId:string|null} OR {sentenceId:string,memberId?:string|null,text?:string} OR {title:string} → Detail. For a group, speaker is original label. Sentence ID overrides survive group changes. Summary attribution is rendered by server.
- POST /api/conversations/:id/retry {settingsVersion:string} → Detail uses current settings after confirmation. Retries summary only if transcript exists.
