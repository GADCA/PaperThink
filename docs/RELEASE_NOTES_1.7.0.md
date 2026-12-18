# V1.7 智能词典与文献全文检索

## 新增功能

- **智能词典**。按 Ctrl+D 查询中英文专业词语。查看首选译法、简短用法和本地期刊论文中的出现次数，点开出处即可核对原文。
- **文献全文检索**。搜索重点参考、工程参考或全部文献。首次检索在本机建立逐页索引，点击结果可跳转到 PDF 对应页并高亮。

## 使用说明

在「设置 → 模型设置 → 智能词典」选择跟随翻译或问答模型，设置专业方向。词条、方向和自定义术语表会发送至所选模型服务。仅使用「全文检索」时无需模型。

中译英查英文译法，英译中查英文原词。默认按题录筛选期刊文章，取消「仅期刊」可查预印本和本地 PDF。统计按 DOI 或相同文件去重，每篇取首份可读附件，包含参考文献。每篇最多展示前 12 处，计数包含全部命中。字面命中需结合原文判断含义和搭配。

本地索引依赖 PDF 文本层，不含 OCR。扫描件、特殊排版、断词和公式可能导致漏检或高亮偏差。可在「全文检索」中清除索引。

## Windows x64 下载

- [安装版 EXE](https://github.com/GADCA/PaperThink/releases/download/v1.7.0/PaperThink-Setup-1.7.0-x64.exe)
- [免安装版 ZIP](https://github.com/GADCA/PaperThink/releases/download/v1.7.0/PaperThink-Portable-1.7.0-x64.zip)
- [SHA-256 校验值](https://github.com/GADCA/PaperThink/releases/download/v1.7.0/SHA256SUMS.txt)

Windows 安装包和免安装版没有 Authenticode 发布者签名，首次运行时系统可能提示「未知发布者」。软件内增量更新会校验发布清单签名和文件的 SHA-256。
