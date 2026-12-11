# V1.3.2 修复算法引用与批注错位

## 本版亮点

- **修复算法框中的公式和引用**。算法输入、循环条件和步骤中的行内公式能够正常渲染。公式与命题引用显示正确编号，点击可以跳到原处，再返回算法。
- **修复删除原句后的批注错位**。合入删句后，批注保留在列表中，并标明原文已删除。仍可查看原文、AI 审阅回复或撤回修改。
- **修复 AI 对话的发送与等待状态**。悬停时发送图标保持清晰可见。等待模型回答时持续计时，如果模型结束后没有正文，界面会提示并提供重试。
- **优化 Windows 安装界面**。使用更紧凑的上下布局，可选择安装目录、查看软件使用协议和隐私说明，勾选同意后开始安装。设置页也提供协议与隐私说明的入口。

## 如何升级

Windows 正式版可打开「设置 → 软件更新」检查更新。开启自动检查后，PaperThink 会下载需要替换的文件，并在升级后首次启动时显示本版更新说明。正在编辑论文时，先保存工作再重启。

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.3.2/PaperThink-Setup-1.3.2-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.3.2/PaperThink-Portable-1.3.2-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.3.2/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
