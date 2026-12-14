# V1.5.0 读写双入口与 Zotero 文献库

## 新增功能

- **PaperRead 与 PaperWrite**。首页分设阅读和写作入口。「最近打开」按时间排列文献与工程，用蓝色书本和紫色纸笔区分阅读与写作，点击即可续读或继续写作。
- **Zotero 与本地文献库**。按标题、作者和期刊查找文献，直接阅读本机 PDF。也可添加本地文件夹或单独打开 PDF。
- **工程参考文献**。在写作工程中选取文献、标记重点参考，或导入 PDF。可预览并确认将已有的 Zotero 条目加入指定分类。

## 问题修复

- **公式回跳**。从公式返回定理或引理时，引用位置的高亮框完整显示。
- **分项译文**。定理和引理按分项交替显示原文与对应译文，避免上一项译文排到下一项之后。
- **批注与审阅**。统一工具栏、侧栏和定稿清痕的批注统计。审阅回复支持 Markdown 强调和数学公式。

## 使用文献库

在 Zotero 中允许本机应用通信，然后打开 PaperRead 添加来源。索引保存在本机，连接文献库不会复制整库 PDF。移除最近记录不会删除原文件。写回 Zotero 需要单独开启并授权，本版不自动上传本地 PDF 或新建条目。

## 如何升级

Windows 正式版可打开「设置 → 软件更新」检查更新。开启自动检查后，PaperThink 会下载需要替换的文件，并在升级后首次启动时显示本版更新说明。正在编辑论文时，先保存工作再重启。

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.5.0/PaperThink-Setup-1.5.0-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.5.0/PaperThink-Portable-1.5.0-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.5.0/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
