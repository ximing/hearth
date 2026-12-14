# Hearth 服务端

运行环境为 Node.js 22+ 与 PostgreSQL。API 和后台处理器运行在同一进程。在项目根目录执行以下命令。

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

### 个人设置

用户登录后可在 App 管理个人密钥。服务端没有共享语音或模型账号。也可针对指定的已登录 Hearth 账号执行 `pnpm --filter @hearth/server configure <账号UUID>`。请核对目标环境以及 accounts 表中 issuer 与 subject 对应的账号，不能使用家庭成员档案 ID。输入文件固定为当前操作系统用户的 `~/.config/hearth/aliyun.env`，权限 0600。听悟需要 TINGWU_APP_KEY、ALIBABA_CLOUD_ACCESS_KEY_ID、ALIBABA_CLOUD_ACCESS_KEY_SECRET 三项，百炼使用 DASHSCOPE_API_KEY。只导入已齐备的服务。重复执行会更新该账号对应服务的密钥，已有模型路由保留。

### 测试边界

自动化测试使用内存 PostgreSQL（PGlite）、模拟的存储和 AI 客户端，不连接真实云服务。上线还需进行真实授权登录、设备上传、听悟拉取和模型返回格式验证。模型使用 OpenAI 兼容的 HTTPS 接口，服务商与地域须由账号持有人核实。听悟测试仅以不存在的任务 ID 验证查询授权，无法替代实际项目的提交验证。

[接口定义](../../docs/API.md)
