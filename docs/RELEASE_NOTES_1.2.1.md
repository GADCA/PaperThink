# PaperThink 1.2.1

## Windows x64 下载

- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.2.1/PaperThink-Portable-1.2.1-x64.zip)。完整解压到可写目录，双击 `PaperThink.exe`。
- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.2.1/PaperThink-Setup-1.2.1-x64.exe)。为当前用户安装并创建快捷方式。
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.2.1/SHA256SUMS.txt)。用于核对下载文件。

本版 Windows 程序未做 Authenticode 发布者签名，首次运行时可能出现「未知发布者」或 SmartScreen 提示。应用内增量更新会独立校验更新清单的签名和文件的 SHA-256。

## 本版改动

- **软件更新**。版本号随实际运行版本显示。浏览器版和本地开发版也可手动或自动检查 GitHub 正式版。有更新时可打开发布页。正式发布的 Windows 免安装版和安装版可直接下载并校验增量文件。
- **弹窗可读性**。浅色弹窗的标题、正文和辅助文字使用黑色，深底弹窗使用高对比度浅色文字。主要按钮与危险操作保留各自的提示色。
- **版本说明**。新增统一的版本记录和独立的逐版说明。GitHub 发布草稿使用对应版本的说明。
- **Windows 免安装版**。与安装版共用增量更新渠道，重启 PaperThink 后应用更新。

这次正式版也包含 [1.2.0 的改动](https://github.com/GADCA/PaperThink/blob/v1.2.1/docs/RELEASE_NOTES_1.2.0.md)，包括领域翻译、PDF 编译缓存、公式预览、全文查找和阅读位置恢复。
