# Hearth 服务端

运行环境为 Node.js 22.19+ 与 PostgreSQL。API 和后台处理器运行在同一进程。在项目根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm --filter @hearth/server typecheck
pnpm --filter @hearth/server test
pnpm --filter @hearth/server build
pnpm --filter @hearth/server start
```

按本目录的 `.env.example` 设置环境变量。首次启动自动执行幂等迁移，也可单独执行 `pnpm --filter @hearth/server migrate`。连接地址中的口令使用 URL 编码。生产和测试分别配置数据库、Keycloak realm、S3 桶与加密主密钥。建议只在受信网络开放数据库，API 置于 HTTPS 代理后，访问日志去掉查询串和敏感头。健康检查为 `GET /health`，会检查数据库可用性。

- ENCRYPTION_KEY 为独立的 32 字节随机密钥，以 64 位十六进制字符串提供。妥善保存，直接替换会使已有个人设置无法解密。
- OIDC_REDIRECT_URI 为服务端浏览器回调。Keycloak 需向 ID Token 签发客户端受众，Access Token 包含 OIDC_AUDIENCE 和正确的 azp、sub。测试时手机的浏览器必须能访问服务端回调地址。移动回跳固定为 `hearth://auth/callback`。
- S3 使用私有桶与受限服务账号。需要支持单对象预签名读写、HeadObject、CopyObject 与删除，听悟须能从外网通过 HTTPS 下载。建议为 incoming/ 设置一天后过期，避免过期前重放上传请求残留临时副本。当前逻辑按无版本控制的桶设计。普通播放链接 5 分钟，上传 15 分钟。听悟读取签名由 TINGWU_URL_HOURS 设置，默认 25，商用版可调整至 4。
- 业务日志不记录对话文本。音频与逐字稿使用存储服务本身的访问控制，运维方需单独落实磁盘与备份加密。删除会立即撤销应用访问并清理源文件，后台再清扫上传暂存目录。厂商副本和备份按各自的留存策略处置。

### 专用账号

受邀专用账号可选，默认关闭。普通登录、应用自己的业务会话与其他应用的 Keycloak 客户端配置保持独立。只为受邀者配置同一登录服务下单独的 `/realms/hearth-only`。此域关闭注册、自助重置、其他可交互客户端、直接密码授权、隐式授权和服务账号，只允许围炉的机密客户端使用授权码、PKCE S256 和精确的 `/api/auth/oidc/dedicated/callback` HTTPS 回调。保留 basic、profile 默认作用域，访问令牌的受众为围炉 API。

在仅服务端可见的配置中同时提供 `OIDC_DEDICATED_SECRET` 与 `OIDC_DEDICATED_SUBJECT`，前者独立于普通登录密钥，后者为唯一允许登录的受邀用户 UUID。专用登录每次均需在浏览器认证。两条路径的回调、Cookie、令牌签发域与一次性请求记录分别核验。同名用户不会互通对话或服务凭据。专用会话最长一天。停用时移除上述两个配置并重启围炉，已签发的专用会话和待兑换凭据也会被拒绝。若需永久停用，在独立域禁用该账号并清理其围炉会话。请勿将任何日常账号、家庭记录或付费模型凭据交给测试者。

### 个人设置

用户登录后可在 App 管理个人密钥。服务端没有共享语音或模型账号。也可针对指定的已登录 Hearth 账号执行 `pnpm --filter @hearth/server configure <账号UUID>`。请核对目标环境以及 accounts 表中 issuer 与 subject 对应的账号，不能使用家庭成员档案 ID。输入文件固定为当前操作系统用户的 `~/.config/hearth/aliyun.env`，权限 0600。听悟需要 TINGWU_APP_KEY、ALIBABA_CLOUD_ACCESS_KEY_ID、ALIBABA_CLOUD_ACCESS_KEY_SECRET 三项，百炼使用 DASHSCOPE_API_KEY。只导入已齐备的服务。重复执行会更新该账号对应服务的密钥，已有模型路由保留。

### 可选的总结 Trace

总结调用使用 `@soiljs/models`，采集由 `@soiljs/cloud` 独立完成。默认关闭。开启前请向使用者说明采集范围。每次总结尝试生成随机 Trace ID，记录实际执行的请求、解析、引用校验和存库阶段。平台可以看到执行时间、耗时、结果类别、协议别名、HTTP 状态和有限的用量计数。不会上报身份、对话 ID、URL、供应商标签、用户填写的模型名、参数、提示词、录音、对话文本、结果内容、凭据或原始错误。个人模型连通性测试不触发采集。

1. 使用预期的 Foundation 账号登录控制台，为测试和正式环境分别创建专用采集密钥，仅授权 `traces:write`。密钥归签发账号，明文仅创建时可见。不要复用其他应用的密钥，也不要授予读取权限或配置 Runtime 令牌。
2. 将密钥通过部署环境的秘密管理机制注入服务端 `AF_CLOUD_INGEST_TOKEN`，设置 `AF_CLOUD_ENABLED=true` 后重启。只允许 `https://af.aimo.plus`，省略 `AF_CLOUD_ENDPOINT` 时使用此地址，禁止重定向。配置无效会跳过采集。密钥不得进入客户端、镜像、版本库和日志。
3. 在隔离环境用合成统计数据验收。在控制台按随机 ID 检查 `hearth` 的 Trace，确认各阶段与执行状态正确、输入输出引用为空。固定使用 `metadata_only`，不会声明正文采集完整，因此应依据执行状态判断总结成败，采集状态可保持 `open`。正常总结为 `SUMMARY`，原话摘录回退为 `EXCERPTS`。设备端或用户主动重试生成新的 ID，过期租约等未实际发起请求的情况不记模型用量。
4. 关闭时移除开关与密钥，重启服务后在控制台撤销旧密钥。采集使用有界内存队列，失败时仅重试同一份 Trace，队列满或关机等待超时可能丢失记录。不会因采集故障再次请求模型或阻止业务写入。

### 测试边界

自动化测试使用内存 PostgreSQL（PGlite）、模拟的存储和 AI 客户端，不连接真实云服务。上线还需进行真实授权登录、设备上传、听悟拉取和模型返回格式验证。模型使用 OpenAI 兼容的 HTTPS 接口，服务商与地域须由账号持有人核实。听悟测试仅以不存在的任务 ID 验证查询授权，无法替代实际项目的提交验证。

[接口定义](../../docs/API.md)
