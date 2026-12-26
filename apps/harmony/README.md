# 围炉 · HarmonyOS

在 DevEco Studio 中打开本目录。手机、平板和折叠屏共用一个 Stage 工程，使用 ArkTS、ArkUI 和原生 C++ 录音。功能基线是同仓 [React Native 安卓 0.1.9](../mobile)（`bf10f5f`）。应用图标、插画、字体和提示音沿用围炉的移动端资源。

| 手机首页 · 360 vp | 展开后继续选话题 · 840 vp |
| --- | --- |
| ![最近对话与当前空间](../../docs/screenshots/harmony-home.jpg) | ![话题与在场家人](../../docs/screenshots/harmony-setup.jpg) |

[折叠屏双栏回顾](../../docs/screenshots/harmony-fold.jpg) · [平板回顾](../../docs/screenshots/harmony-review.jpg) · [横向悬停](../../docs/screenshots/harmony-tabletop.jpg) · [三折屏](../../docs/screenshots/harmony-trifold.jpg)。以上为 DevEco 预览器的虚构账号和对话。

## 窗口与录音

- [首页](entry/src/main/ets/pages/Home.ets)按应用可用宽度布局。窄窗为单栏，返回恢复原列表与搜索。600 vp 起，左边保留首页或历史，右边显示准备、回顾、空间或设置。两侧能放下内容时，[布局计算](entry/src/main/ets/core/Policy.ts)优先避开系统报告的折痕。横向折痕上下空间充足时，列表在上、操作在下。双折痕可分出第三栏显示话题、在场家人和可见范围。编辑模型参数时，从左栏切走也会检查未保存的修改。[窗口监听](entry/src/main/ets/entryability/EntryAbility.ets)参考[华为折叠屏显示接口](https://developer.huawei.com/consumer/cn/doc/harmonyos-references/js-apis-display/)。折叠、展开和分屏时复用原页面，保留话题、选人、播放与录音状态。系统将应用切到后台时以暂停录音为先。
- 从「开始一次围炉」进入[准备与计时](entry/src/main/ets/pages/Ritual.ets)。默认仅提醒。自动开始需在场人同意且获得麦克风权限。提前开聊、曾离开前台或提醒音未能播放时，需要手动确认。每 10 分钟的提示按录入时长计算，按账号记住开关。录音时离开前台会暂停，回来后需手动继续。麦克风被系统中断、可用空间过低或写入异常会结束采集，进入本机找回。达到 5 小时上限自动结束保存。拒绝麦克风权限后可从录音页进入权限设置。
- [采集](entry/src/main/cpp/Mic.cpp)使用 OHAudio，优先申请 16 kHz 单声道，设备不支持时尝试 48 kHz 并滤波降采样。统一保存为 16 kHz、16 位 PCM。每两秒同步原声及两份带校验的块索引，暂停时写入尾块。5 小时上限约需 576 MB 原始音频，另需预留导出和系统空间。原声存于应用私有目录 `files/recordings/<账号 UUID>/<会话 UUID>/`。卸载或清除数据会丢失未上传的录音。
- 正常结束后按[原生 AAC 编码流程](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/synchronous-audio-encoding/)导出单份 M4A。[导出器](entry/src/main/cpp/Export.cpp)核对音轨、采样率和时长，并实际解码首尾音频。[补传流程](entry/src/main/ets/core/Journal.ets)记录首次文件大小与 MD5，以同一 UUID 申请上传地址，单独 PUT 文件，收到云端完成响应后写入完成标记，再清理本机副本。清理中断后仅重试本机清理。后台按顺序补传，每条可独立查看进度、重试或删除。导出时按编码进度显示百分比，封装完成后再核对文件。
- 进程异常退出后由原账号在首页「本机找回」回听、确认上传或删除。清单包含版本、账号、会话编号与 CRC。无法校验的清单会隔离并保留原件，旧版未加校验的待传录音需重新确认。缺口录音只允许分段回听。两个块索引均丢失时，能从完整 WAV 恢复的部分也仅允许本机回听。共同空间建单前先核对会话，落盘记录创建意图。建单结果不明或已取得上传地址后，若原会话消失则停止自动补传。手动恢复仅可选个人空间。已被删除的 UUID 可能要等待服务端完成清理。

## 账号与功能

| 入口 | 用法 |
| --- | --- |
| 统一账号 | 使用系统浏览器登录，回到 `hearth://auth/callback`。登录凭据和本次验证信息使用系统安全资产存储。若浏览器未唤起围炉，手动切回并输入 8 位登录码。输满后自动登录，失败可点击「完成登录」重试。登录码仅在发起登录的设备和应用内有效，90 秒过期。 |
| 空间 | 选择个人或共同空间，创建、改名、设置头像、生成与撤销邀请码、预览邀请、加入、批量移入移出、退出或解散。邀请前确认共享范围，等待加入时可刷新，前台每 12 秒自动核对。个人空间可一次收回多个共同空间的自有对话。加入后需主动切换。空间关系无法确认时新录音回到个人空间。 |
| 对话回顾 | 按日期或话题搜索，筛选当前或全部空间。回听原声、拖动进度、前后跳转 10 秒、按发言人筛选逐字稿、定位总结依据。可从回顾直达家庭成员、听悟和总结模型设置。发起人可改话题、关联发言人、纠正单句、重试转写或总结、移动与删除。对方只读。 |
| 我的 | 账号和家人头像可从相册选取、缩放、拖动裁剪、重选、重置和移除。头像上传失败后可直接重试。家庭档案与空间成员独立。可配置、测试个人听悟及总结服务，维护供应商、模型路由、协议和动态参数。选项超过 10 个时，按名称或 ID 搜索，切换总结模型时还可按供应商筛选。 |

客户端默认连接 `https://hearth.aimo.plus`，使用现有 [HTTP API](../../docs/API.md)。服务端 [return-page.ts](../server/src/return-page.ts) 和 [auth.ts](../server/src/auth.ts) 为识别到的 HarmonyOS、OpenHarmony 或 ArkWeb 浏览器提供手动返回页和 8 位备用码。旧服务端仍依赖系统浏览器直接跳转。模型与听悟凭据由账号自行填写，照片不发送给模型。

## 构建与运行

鸿蒙应用在华为开发者中心的项目名为 `Hearth`，APP ID 为 `6917625479270115476`，包名为 `plus.aimo.hearthos`。客户端版本和构建号以 [AppScope 配置](AppScope/app.json5) 中的 `versionName` 与 `versionCode` 为准。最低 HarmonyOS 6.0.0（API 20），目标 6.0.2（API 22）。本地命令使用 macOS DevEco Studio 的 SDK、JBR、Node、ohpm 和 Hvigor。安装位置不同时将 `DEVECO_HOME` 设为 DevEco Studio 的 Contents 目录。在本目录运行以下命令。

```sh
bash scripts/build.sh
node scripts/check-hap.mjs
BUILD_MODE=release bash scripts/build.sh
node scripts/check-hap.mjs
```

默认产物为 `entry/build/default/outputs/default/entry-default-unsigned.hap`。两种构建会覆盖同名文件。默认构建不带签名，不能直接安装。调试时在 DevEco Studio 的 Project Structure → Signing Configs 配置与包名和设备匹配的签名，再运行 entry。发布需要独立签名。证书、密钥、口令、描述文件和本机路径请勿提交。

### 发布签名

从本目录执行 `bash scripts/release.sh`。签名材料放在仓库外，默认目录为 `~/.config/hearth/harmony-release/`，可用 `HEARTH_SIGNING_DIR` 指定。目录权限设为 0700，文件权限设为 0600。

| 输入文件 | 用途 |
| --- | --- |
| `hearth-release.p12` | 发布密钥库，别名为 `hearth-release` |
| `.p12-pass` | 密钥库与私钥共用的本地口令。由 Java 在进程内读取 |
| `hearth-release-chain.cer` | 发布证书和完整签发链 |
| `HearthHarmonyRelease.p7b` | 与包名和发布证书匹配的发布 Profile |

脚本调用 Hvigor 的 `assembleApp`，从完整包中取出 HAP，检查生产地址、权限、版本和原生库，再分别签名并用官方工具验签，逐字节核对 Profile。每次成功都会输出 `artifacts/harmony/releases/<版本>-<构建号>-<摘要前12位>/`，包含已签名 APP、HAP 与 SHA256SUMS。提交应用市场使用 APP。新构建要递增 AppScope 中的 versionCode，并保留历史文件以便核对。

### 大陆发布前核对

取得围炉本身的 APP 备案号后，将工信部备案结果中的完整号码写入 [Registration.ts](entry/src/main/ets/core/Registration.ts) 的 `appRegistration`，递增构建号后重新打包。留空时界面不显示编号，也不会自动请求查询网站。格式检查只能拦截误填的网站号或小程序号，最终以备案结果为准。

使用 Node.js 22.18 或更高版本，在本目录用 `node scripts/check-app.mjs <实际上传的APP路径> --mainland` 复核待提交文件。脚本检查 App Pack 的包名、版本、构建号、设备类型，解出包内的 HAP 按发布模式检查，并在编译后的代码里查找已配置的 APP 备案号和查询入口。只做内测时可以省略 `--mainland`。此检查不查询工信部登记状态，签名仍由发布脚本核验。

在启动页和「我的 → 关于围炉」核对编号，点编号下方的「工信部备案查询」应在浏览器打开 [备案系统](https://beian.miit.gov.cn/)。打开失败时可长按复制网址。应用包的 SHA-256、证书指纹与备案号用途各异，须分开核对。[工信部通知第八项](https://www.miit.gov.cn/zwgk/zcwj/wjfb/tz/art/2023/art_920db564162e4312916a01bed6540ad8.html)说明了编号和链接的展示要求。

### 独立测试包

从 `apps/harmony` 运行 `node scripts/test-hap.mjs`。脚本在临时工程中替换包名、显示名、服务地址和浏览器回调，编译后检查接口地址、权限、回调和原生库。测试产物为 `entry/build/test/outputs/test/entry-test-unsigned.hap`。使用 `node scripts/test-hap.mjs --prepare-only` 保留临时工程，在 DevEco Studio 中单独配置测试签名。

- 正式包 `plus.aimo.hearthos` 使用 `https://hearth.aimo.plus` 和 `hearth://auth/callback`。
- 手机连接线上服务时运行 `node scripts/test-hap.mjs --device`，生成同一目录下的 `entry-device-unsigned.hap`。显示名、服务地址、回跳协议与正式版相同，仅换用独立包名。与本地联调包共用测试包名，不能同时安装。
- 本地联调包 `plus.aimo.hearthos.test` 使用 `http://localhost:13210` 和 `hearth-test://auth/callback`，独立保存登录态、录音及偏好。
- 先按仓库根目录的测试环境说明配置隔离的服务端。在仓库根目录执行 `MOBILE_REDIRECT_URI=hearth-test://auth/callback bash scripts/test-server.sh`，从装有 SDK 的终端执行 `hdc rport tcp:13210 tcp:13210` 连接本机服务。使用测试账号和测试存储。

## 验证

以下命令在本目录运行。脚本需要 Node 22.18 或更高版本，主机录音测试使用 C++17 和 zlib。两组五小时合成测试建议预留 1.3 GB 临时空间。它们分别检查采集线程是否精确停止以及长文件是否完整，麦克风回调由主机模拟。

```sh
node --experimental-strip-types --test tests/*.test.mjs
bash tests/recording.sh
HEARTH_MIC_LONG_TEST=1 HEARTH_LONG_TEST=1 bash tests/recording.sh
node scripts/preview.mjs login /tmp/login.jpg 360x780 1024x720
node scripts/preview.mjs home /tmp/home.jpg 320x640 360x780 1280x800
node scripts/preview.mjs timer /tmp/timer.jpg 360x780
node scripts/preview.mjs paused /tmp/paused.jpg 280x300 568x320 600x520 320x640 840x780
node scripts/preview.mjs recording /tmp/recording.jpg 280x300 568x320 600x520 840x780
node scripts/preview.mjs resize /tmp/fold.jpg
node scripts/preview.mjs tabletop /tmp/tabletop.jpg 440x840
node scripts/preview.mjs trifold /tmp/trifold.jpg 1180x780
node scripts/preview.mjs review /tmp/review.jpg 360x780 840x780 1280x800
node scripts/preview.mjs transcript /tmp/transcript.jpg 1280x800
node scripts/preview.mjs choices /tmp/choices.jpg 320x640 840x780 1200x800
node scripts/preview.mjs choices-empty /tmp/no-results.jpg 280x420 568x320
node scripts/preview.mjs choices-back /tmp/return.jpg 320x640 840x780
```

录音页将暂停、继续、结束保存和重试保存放在滚动区外。检查横屏和短分屏时，应在首屏看到录音状态和两个操作按钮。`recording` 模拟距五小时上限一秒，`paused` 模拟离开前台后返回，二者都不使用真实麦克风。

预览器只修改临时工程，替换网络、账号和录音模块。`resize` 只在第一次进入时填入「周六去湖边散步」并选两位成员。依次检查 360、840、600、360 vp 下草稿和选人是否保留。窄窗旁的空白是预览器画布。横向和三折屏预览使用固定的模拟折痕，需另行在实体设备校验折痕坐标。

在仓库根目录执行 `pnpm install --frozen-lockfile` 和 `pnpm --filter @hearth/server test`。[跨端测试](../server/tests/harmony.test.ts)以临时 PostgreSQL 和真实 Fastify 路由验证两种登录码的一次性兑换、新建共享录音、上传中断、补传、确认重试及云端删除。身份提供方和对象存储使用测试数据。

### 真机验收清单

- 统一登录、浏览器回跳、8 位码、过期重登和退出账号。换账号后看不到原账号的录音。
- 麦克风拒绝与恢复、前台常亮、计时结束、实际十分钟提示音、来电和锁屏。折叠、展开、横竖屏与分屏过程中确认只有一次采集。
- 录音中强制结束进程后检查本机找回，实听 AAC 导出首尾，断网补传、云端删除、存储不足与真实长录音。
- 两个测试账号验证共享访问、撤销与只读，核对相册裁剪、云端回听、听悟转写与模型总结。须先取得所有参与者同意。

## 隐私选择与数据清理

围炉只提供「使用统一账号登录」。审核使用全新的普通统一账号。登录成功后浏览器尝试唤回应用，若被拦截，点「回到围炉」或在原设备上输入 8 位登录码。

登录前可以浏览介绍、隐私政策、用户协议与帮助，不依赖网络。接受当前版本后才恢复会话或拉起浏览器。「我的 → 隐私与账号」提供撤回同意和注销围炉账号两个独立入口。撤回同意会退出本机，保留未上传录音和云端记录。注销会结束所有围炉会话，清空本人数据并解散相关共同空间，不会注销统一身份。具体限制见 [接口说明](../../docs/API.md#公开说明与注销)。

仅在没有传输任务时允许注销。真机测试请使用隔离测试账号，分别验证取消操作、请求失败时保留本机文件、已确认注销后移除该账号文件与其他成员记录回到个人空间。禁止用日常账号测试注销。
