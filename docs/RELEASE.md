# 安装与发布

## 使用正式版

从 [GitHub Releases](https://github.com/ximing/hearth/releases/latest) 获取 ARM64 APK 和 SHA256SUMS。正式包名为 `plus.aimo.hearth`。在下载目录用以下命令检查文件完整性和签名，第二条需要 Android SDK Build Tools。

```sh
shasum -a 256 -c SHA256SUMS
apksigner verify --print-certs Hearth-v*-arm64.apk
```

正式签名证书的 SHA-256 指纹为 `55a2c8764aadad5ffd2ca2fdc2c5944db458a4b6f5ad946b2311d111a58939a2`。每个版本有不同的 APK 文件哈希，同一签名证书的指纹保持不变。

用已有统一账号登录。若手机同时装有测试版，请在浏览器返回时选择「围炉」。浏览器无法直接拉起应用时，回到刚才发起登录的应用，在 90 秒内输入页面上的一次性登录码。不要把登录码发给他人。

在「我的」配置个人转写凭据，并添加总结供应商、API Key 和模型 ID。选择用于总结的模型。只给听悟授权创建和查询任务所需的权限。使用第三方服务前请核对数据处理方式与费用，并征得所有参与者同意。

## 共享功能升级检查

先备份数据库并在隔离环境校验可恢复性，再升级服务端。启动迁移为账号及家庭成员新增照片字段，创建共同空间、成员关系和邀请码表，并为对话增加可空的空间归属。未分配空间的旧对话仍属个人空间。迁移完成、服务健康后再分发更新。共同空间双方应使用支持此功能的版本。

使用两个测试账号和合成音频验收。核对每次只移入明确选择的记录，另一方可回听而无法改写、重试、移动或删除。撤销邀请码后旧码不能加入，任一方退出后原对话回到各自的个人空间。核实新回听请求被拒绝，已有临时链接最多 5 分钟失效。请勿在生产账号测试邀请或使用真实家庭素材。

## 发布 Android

发布者需在仓库创建仅允许发布标签使用的 GitHub Environment `android-release`。将 PKCS12 签名库的单行 Base64 存入 `ANDROID_KEYSTORE_BASE64`，口令存入 `ANDROID_KEYSTORE_PASSWORD`。密钥别名为 `hearth`。签名库与口令需在仓库外妥善备份。独立分发应用时请使用自己的包名、域名、签名库及预期证书指纹。

1. 同步调整 `apps/mobile/app.json` 的 `version` 与递增的 `android.versionCode`。确认 `scripts/release-apk.sh` 中的服务地址。
2. 本地通过 `pnpm typecheck` 和 `pnpm test`，将已审核的提交推送到主分支。
3. 发布与 version 相符的 `vX.Y.Z` 标签。Android release 工作流从干净目录生成原生工程，编译内置 JS 的 ARM64 APK。
4. 独立签名任务只下载未签名产物，校验证书指纹及包名后发布 APK 和 SHA256SUMS。下载复核签名与校验和。

## 运行服务

Server 工作流在主分支的服务相关变更通过测试后，构建 Linux AMD64 镜像并检查模块加载。GHCR 中的 `hearth-server` 有完整提交 SHA 和 `stable` 两种标签。部署时固定镜像摘要，记录上一份健康镜像。数据库变更前先备份，并核对回退版本的兼容性。

运行时通过环境变量注入[服务端配置](../apps/server/README.md)。默认容器端口为 13210，进程以 UID 1000 运行。不要将生产环境文件放入镜像或公开仓库。

反向代理与应用跨网络通信时，设置 `ORIGIN_DIR` 和 `ORIGIN_NAME`。将独立的源站证书 `tls.crt`、私钥 `tls.key`、64 个小写十六进制字符的随机 `token` 只读挂载到该目录。证书须覆盖 ORIGIN_NAME。代理必须验证源站证书，覆盖来自客户端的 `X-Hearth-Origin` 与转发地址头，并禁止在日志中记录授权请求的查询参数。未设置 ORIGIN_DIR 时服务使用 HTTP，只应在受控的私有网络中运行。

上线后检查 `/health` 返回 200、未登录访问 `/api/me` 返回 401、授权跳转使用正确的生产回调。用不包含私人信息的样本验证存储、转写、回听及删除。
