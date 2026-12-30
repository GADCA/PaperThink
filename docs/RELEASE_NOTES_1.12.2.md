# V1.12.2 分栏拖动与 PDF 预览性能优化

## 新增功能

- **拖动时保持阅读位置**。调整分栏宽度时，正文尽量停留在原段落，PDF 预览保持当前页和页内位置。

## 问题修复

- **PDF 预览拖动卡顿**。拖动时，页面和可选文字同步缩放，松手后按新宽度补绘高清画面。
- **长文档分栏响应**。减少正文、大纲和 AI 对话中公式的重复排版，改善左右侧栏连续拖动时的流畅度。

## 使用说明

拖动分界线时可直接预览栏宽。松手后，正文按设定字号重新换行。按 Esc 可取消本次拖动。

[查看使用说明](https://github.com/GADCA/PaperThink/blob/v1.12.2/docs/USER_GUIDE.md)

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.12.2/PaperThink-Setup-1.12.2-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.12.2/PaperThink-Portable-1.12.2-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.12.2/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
