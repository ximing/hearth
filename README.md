# Hearth · 围炉

一部手机，一家人。先安静十分钟，再聊聊对彼此重要的事。

围炉是一款 Android 家庭沟通应用。手机负责倒计时、录音和回放。服务端保存原声，按发起人的配置在会后完成转写与总结。每次对话单独确认说话人，家庭成员无需注册声纹。

[下载 Android ARM64 正式版](https://github.com/ximing/hearth/releases/latest) · [服务状态](https://hearth.aimo.plus/health) · [安装、验签与发布](docs/RELEASE.md)

## 使用

1. 通过统一账号登录，在「我的」添加家庭成员。昵称、头像和颜色只帮助识别发言，成员没有额外访问权限。
2. 在「我的」配置个人听悟项目与总结供应商，选择模型。没有云端 AI 配置时仍可录音。服务端对已登录用户使用私有 S3 保存原声。
3. 开始围炉，选话题和在场家人。共同同意后可勾选到点自动录音，否则提醒后手动确认。离开前台后必须主动恢复录音。
4. 结束后等待上传确认。断网时请保留应用和数据，重新打开会补传。打断正在录制的 M4A 文件可能导致尾段不可恢复。
5. 在回顾中试听发言，手动关联姓名，必要时纠正单句。点总结依据回听原话。请参与者一起核对总结，尤其是约定和分歧。

## 工程

- apps/mobile 使用 Expo SDK 54、React Native、Expo Router、RabJS 和 expo-audio。补丁移除了 Android 返回前台自动恢复录音的逻辑，升级录音组件必须重新检查。
- apps/server 使用 Fastify、Drizzle、PostgreSQL、S3 和 Keycloak。转写及总结由同一进程中的任务队列执行。服务端启动时执行幂等迁移。
- [产品需求](docs/PID.md) · [技术调研](docs/TECHNICAL-PLAN.md) · [API](docs/API.md) · [服务端配置](apps/server/README.md)

使用 Node 22.13+、pnpm 10、JDK 17 和 Android SDK 36。先安装依赖并校验。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

### 本机测试

按服务端配置说明准备独立的测试环境。设置 HEARTH_TEST_ENV 指向本地测试配置文件的绝对路径。下列脚本从项目根目录运行。

```sh
# 终端一，设置 ANDROID_SERIAL 时也会配置 adb reverse
bash scripts/test-server.sh
# 终端二，打包内置 JS 的 ARM64 测试版
bash scripts/test-apk.sh
adb -s "$ANDROID_SERIAL" reverse tcp:13210 tcp:13210
adb -s "$ANDROID_SERIAL" install -r artifacts/Hearth-debug-arm64.apk
```

测试版包名为 plus.aimo.hearth.test，使用开发签名。应用和浏览器回调均使用 http://localhost:13210，需保持 USB 反向转发和本机服务可用。断开后重新连接需重做端口转发。登录后断网时仍可录音，历史云端原声、上传和 AI 处理需要联网。

### 测试版验证范围

红米 K40 已验证统一登录、计时页面、会话列表、回顾和发言人页面。Android 浏览器无法直接返回时，可在发起登录的应用输入页面显示的 8 位一次性码，90 秒内有效。

用合成 M4A 通过服务接口验证私有桶上传、听悟转写、个人百炼总结和发言人关联。63 秒样本分出两位发言人，16 秒样本只分出一位，需要手动修正单句。多人对话保存在同一条原声里，发言人标签对应时间段。没有独立音轨。回顾会舍弃缺少有效原话编号的条目，对容易混淆归属的建议保留原话，仍可能误解语义或遗漏安排。

尚未验证的场景包括真机完整十分钟提醒、实际麦克风录制、来电中断、断网恢复上传与三人以上场景。

### 部署注意事项

- 独立生产 realm、HTTPS 回调、数据库、私有桶、应用加密主密钥和正式签名。通过 EXPO_PUBLIC_API_URL 设置生产服务地址。重新生成对应环境的原生工程。确认 Android 包名、回调、备份和网络策略，再发布。
- 听悟试用控制台给出的最长等待为 24 小时。下载授权默认 25 小时，商用可按服务 SLA 改为 4 小时。普通回听仅签发 5 分钟。服务端不会默认使用公共 AI 账号。
- 真实家庭信息送往外部服务前，向已选云厂商核实留存、删除、训练和地域政策。删除应用数据不代表第三方副本立即清除。征得所有参与者同意后再录音。
