# GitHub 发布 Windows 版

PaperThink 的发布仓库为 `GADCA/PaperThink`。首次安装从 Release 下载 Windows x64 安装程序。后续启动 PaperThink 时，客户端从 `/releases/latest/download/update-win-x64.json` 检查最新正式版。签名通过后，客户端只向 `/releases/download/vMAJOR.MINOR.PATCH/` 请求本机缺少的文件。

## 一次性准备

- 保持 Releases 公开，客户端直接下载更新。
- 准备固定的 Ed25519 更新签名密钥。在 GitHub Actions 中用 `PAPERTHINK_UPDATE_PRIVATE_KEY` Secret 保存私钥 PEM，用 `PAPERTHINK_UPDATE_PUBLIC_KEY` Variable 保存公钥 PEM。后续发布沿用同一对密钥。
- 更新清单签名由这对密钥完成。Windows EXE 的代码签名可在正式分发前按发布者的证书流程单独完成。

## 每次发布

1. 将需要公开的源码同步到 GitHub，并给待发布的提交创建 `vMAJOR.MINOR.PATCH` 标签，例如 `v1.2.0`。
2. 在 Actions 手动运行 **Prepare Windows release draft**，填入现有标签。它从该标签取源码，检查代码和更新逻辑，生成 Windows 安装程序，并上传到同标签的 Release 草稿。
3. 检查说明、安装包、校验值和附件后，将草稿发布为正式版并标为 Latest。该版本的 `file-<sha256>` 附件供更新程序按需下载。

本地也可用 `tools/package-windows-release.ps1` 生成相同格式的文件。传入 `-Version`、`-ChannelConfig` 和 `-UpdateSigningKeyFile`。本地渠道 JSON 使用 `githubRepository` 和 `publicKey`，其中仓库值为 `GADCA/PaperThink`，公钥值是 Ed25519 PEM。签名私钥文件放在仓库之外，渠道配置可放在已忽略的 `release-channel.local.json`。

发布后，以未登录 GitHub 的客户端访问 Latest Release 的更新清单，并检查清单版本、签名、版本附件及安装包 SHA-256。仓库名应与安装包写入的更新渠道一致。已签名的首发安装包应和后续版本沿用同一公钥。

## 上传边界

| 位置 | 内容 |
| --- | --- |
| Git 源码仓库 | `src/`、`lib/`、`desktop/`、`tools/`、`.github/`、`docs/`、`assets/`、`vendor/`、`examples/` 和 `fixtures/`，以及入口文件、图标和 `package.json` |
| Git 源码仓库 | 由 `npm run build` 生成的 `client.js`，供直接克隆后的免构建启动使用 |
| GitHub Release 附件 | `PaperThink-Setup-<版本>-x64.exe`、`SHA256SUMS.txt`、`release-index.json`、`update-win-x64.json` 和该版本的 `file-<sha256>` |
| 本机保存 | `dist/` 构建目录、临时与测试输出、个人工程的 `.paperthink/` 数据、运行日志、`.env` 和私钥文件 |
