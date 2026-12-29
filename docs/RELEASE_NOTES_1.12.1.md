# V1.12.1 证明折叠与双语阅读优化

## 新增功能

- **折叠证明**。在 PaperWrite 中点击 Proof. 或旁边的箭头，可单独收起这段证明的原文、译文和公式。定理和后续正文保留在原处，点击「展开证明」即可恢复。
- **自动定位**。查找命中证明内的句子，或从批注、公式引用跳到证明内部时，自动展开对应证明。

## 问题修复

- **证明标题与选区**。普通证明保留行内的 Proof. 和虚线边框。带标题的证明可显示公式和定理编号。跨过折叠区域划选时，选区不包含隐藏句子。

## 使用说明

证明默认展开。折叠仅影响当前阅读视图，TeX 源文件和编译后的 PDF 保持不变。

[查看使用说明](https://github.com/GADCA/PaperThink/blob/v1.12.1/docs/USER_GUIDE.md)

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.12.1/PaperThink-Setup-1.12.1-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.12.1/PaperThink-Portable-1.12.1-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.12.1/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
