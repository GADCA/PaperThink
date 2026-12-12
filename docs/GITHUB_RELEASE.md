# GitHub 发布 Windows 版

PaperThink 的发布仓库为 `GADCA/PaperThink`。用户可从 Release 下载 Windows x64 免安装 ZIP 或安装程序。两种包共用同一个增量更新渠道。客户端通过 GitHub Releases API 查询最新正式版，再从对应标签读取 `update-win-x64.json`。更新清单签名通过后，客户端只向 `/releases/download/vMAJOR.MINOR.PATCH/` 请求本机缺少的文件。

## 一次性准备

- 保持 Releases 公开，客户端直接下载更新。
- 准备固定的 Ed25519 更新签名密钥。在 GitHub Actions 中用 `PAPERTHINK_UPDATE_PRIVATE_KEY` Secret 保存私钥 PEM，用 `PAPERTHINK_UPDATE_PUBLIC_KEY` Variable 保存公钥 PEM。后续发布沿用同一对密钥。
- 更新清单签名由这对密钥完成。当前 Windows 发行包采用未做 Authenticode 发布者签名的分发方式。首次运行安装程序或免安装版时，Windows 可能提示「未知发布者」或 SmartScreen。[微软 SmartScreen 说明](https://learn.microsoft.com/zh-cn/windows/apps/package-and-deploy/smartscreen-reputation)

## 每次发布

1. 更新 `package.json` 中的版本号，补充 `CHANGELOG.md` 和 `docs/RELEASE_NOTES_<版本>.md`。提交标题和发布说明首行使用版本号与简短中文描述，例如 `V1.3 中文论文兼容与自动增量更新`。待发布的提交仍使用 `vMAJOR.MINOR.PATCH` 标签，例如 `v1.3.0`，供现有客户端识别。V1.4 对应标签为 `v1.4.0`。版本说明按 `## 新增功能` 和 `## 问题修复` 分组，升级后首次启动和设置页共用这两组内容。每条以 `- **标题**。正文` 编写。
2. 在 Actions 手动运行 **Prepare Windows release draft**，填入现有标签。工作流核对标签、软件版本和版本说明，生成安装程序、免安装 ZIP 和两者的 SHA-256 校验值，再创建 Release 草稿并上传附件。
3. 核对两种下载包的启动、版本号、SHA-256 和签名更新清单。在发布说明中注明 Windows 发布者签名状态后，将草稿发布为正式版并标为 Latest。该版本的 `file-<sha256>` 附件供更新程序按需下载。

本地也可用 `tools/package-windows-release.ps1` 生成相同格式的文件。传入 `-Version`、`-ChannelConfig` 和 `-UpdateSigningKeyFile`。本地渠道 JSON 使用 `githubRepository` 和 `publicKey`，其中仓库值为 `GADCA/PaperThink`，公钥值是 Ed25519 PEM。签名私钥文件放在仓库之外，渠道配置可放在已忽略的 `release-channel.local.json`。

发布后，以未登录 GitHub 的客户端检查 Latest Release 的版本、清单签名、版本附件及两种下载包的 SHA-256。仓库名应与两种包写入的更新渠道一致。首发版本与后续增量更新应沿用同一 Ed25519 更新公钥。浏览器版和本地构建的开发版通过 GitHub Releases 检查正式版本并提供发布页入口。

## 上传边界

| 位置 | 内容 |
| --- | --- |
| Git 源码仓库 | `src/`、`lib/`、`desktop/`、`tools/`、`.github/`、`docs/`、`assets/`、`vendor/`、`examples/` 和 `fixtures/`，以及入口文件、图标和 `package.json` |
| Git 源码仓库 | 由 `npm run build` 生成的 `client.js`，供直接克隆后的免构建启动使用 |
| GitHub Release 附件 | `PaperThink-Portable-<版本>-x64.zip`、`PaperThink-Setup-<版本>-x64.exe`、`SHA256SUMS.txt`、`release-index.json`、`update-win-x64.json` 和该版本的 `file-<sha256>` |
| 本机保存 | `dist/` 构建目录、临时与测试输出、个人工程的 `.paperthink/` 数据、运行日志、`.env` 和私钥文件 |
