# V1.12.3 「帮我想」与「帮我查」体验优化

## 新增功能

- **「帮我想」说清修改理由**。请 AI 用一两句话说明改动的位置、原因和对原意的影响。涉及假设或边界时，点明对象和取值范围。
- **「帮我查」集中展示意见**。点击即可复核。红色小方块标出可能改变原意的地方，黄色提示表达建议或待核实之处。没有修改建议时显示绿色结果。
- **整行选中，统一转交**。点击标题或说明即可选中，再点一次取消。底部可统一编辑，确认后只把选中的意见交给写作模型。

## 问题修复

- **公式与引用显示**。修复部分审阅回复和复核意见直接显示 LaTeX 源码的问题。本机比对可查看改动前后的公式和引用编号。
- **减少重复提示**。同一处改动的摘录只显示一次。查原文、段落分析和复核详情收进右上角的「…」。

## 使用说明

在 AI 改稿下方点「帮我查」，会将本条原文、改稿和适用规则发送给检查模型，可能产生费用。在「设置 → 模型设置 → 帮我查」可更换模型，或选择「先在本机检查」。复核结果默认仅自己可见。

[查看使用说明](https://github.com/GADCA/PaperThink/blob/v1.12.3/docs/USER_GUIDE.md)

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.12.3/PaperThink-Setup-1.12.3-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.12.3/PaperThink-Portable-1.12.3-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.12.3/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
