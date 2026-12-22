# V1.10.2 范文语义筛选与写作体验优化

## 新增功能

- **范文语义筛选**。智能词典检索原文后，点击「范文分析」，填写研究方向和原句或定义。优先查看用法一致的原句，也可按不同用法、领域不同和证据不足分别查看。每组最多五篇，预览下一组时保留已筛结果。
- **对比表达**。在同一批可读论文中比较两到三种表达的词频和命中篇数，点选写法可回看原文和页码。
- **收藏与复用**。把范文原句和分析存入个人表达库，在写作、帮我想和自动审改中按次选用。外部审稿也可按批注指定范例。
- **外部 AI 协作**。在模型设置中按工程授权本机 MCP 检索。精简的 PA 目录引导智能体按需查找并核对原文。

## 问题修复

- **定稿清痕**。合入后又写了意见的句子可查看和单独确认归档，正文保持不变。
- **标注计数**。已结束的批注退出标注列表、计数和导出，审阅历史仍保留在本机。

## 使用说明

词频统计在本机完成。语义筛选仅针对确认发送给词典模型的所选片段，模型判断请结合原文复核。外部 AI 检索默认关闭，授权后客户端可能将检索结果发送给模型。
[查看完整使用说明](https://github.com/GADCA/PaperThink/blob/v1.10.2/docs/USER_GUIDE.md)

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.10.2/PaperThink-Setup-1.10.2-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.10.2/PaperThink-Portable-1.10.2-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.10.2/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
