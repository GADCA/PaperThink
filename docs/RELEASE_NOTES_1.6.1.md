# V1.6.1 外部 AI 大纲协作与侧栏调宽

## 新增功能

- **外部 AI 大纲协作**。在写作大纲下方选择「外部 AI」，复制带工程路径的提示词，让 Codex 或 Antigravity 整理大纲、从正文起草或更新写作进度。
- **大纲自动刷新**。查看大纲时自动同步外部修改。如果有未保存的草稿，保留草稿并提示冲突。

## 问题修复

- **大纲宽度**。解除原有的 520 像素和窗口宽度 36% 限制。大纲与目录分别记忆宽度，双击分隔线恢复默认值。

## 使用说明

拖动左栏右边缘可放大大纲、导图、对照和源码视图。可用宽度随窗口大小和右侧面板状态调整。

在「设置 → 模型设置 → 外部 AI 协作」可为当前工程添加或移除 AGENTS.md 中的 PA 规则。添加后从该工程目录开启新的智能体会话，例如“按 PA 协作方式，更新写作进度”。如果智能体没有加载工程规则，请复制完整提示词。

外部智能体直接写入工程的 `.paperthink/outline.md`，请先保存手动编辑的内容。复制提示词或启用规则时会在本地生成协作指南。

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.6.1/PaperThink-Setup-1.6.1-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.6.1/PaperThink-Portable-1.6.1-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.6.1/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
