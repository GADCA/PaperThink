# PaperThink Round 2 — 用户反馈修复与功能新增（契约补充）

用户用真实论文工程 `<paper-root>`（elsarticle 模板，main.tex + figures/.pdf + .bib + git 历史）实测后提出以下问题/需求。第 1 轮代码基线在 `paperread-plugin/`；本轮所有改动必须保持既有测试通过并新增覆盖。

> 用户工程为只读参考：**禁止修改** `<paper-root>` 下任何文件（可以在临时目录复制测试）。

## 用户反馈清单（验收目标）

### A. 解析 / 渲染正确性（host parser + client docview）
1. **段落识别错误**：连续多个段落被合并成一个大段（根因已定位：`lib/host/latex/index.js` 的 `expandEntries()` 在无 `\input` 命中时只在 `cursor < text.length` 时 `out.push(...)`，导致空行 entry 丢失；`LineMap` 拼接时变成单 `\n`，`blankLineLengthAt` 永不命中）。修复后 `\n\n` 段落分隔必须正确切块；用户的 Introduction 应为 8 个段落 + 1 个 enumerate + 1 段结尾。
2. **论文题目/作者/摘要/关键词丢失**：`elsarticle` 模版使用
   `\begin{frontmatter} \title{...} \author[inst1]{...} \affiliation[inst1]{organization={...},city={...},country={...}} \begin{abstract}...\end{abstract} \begin{keyword} a \sep b \end{keyword} \end{frontmatter}`
   以及 `\journal{Automatica}`。当前 frontmatter 落到 `{t:'raw'}` 且 meta.title 为空，界面显示“未命名文档”。必须解析出 title/author 列表/affiliation 行/abstract（blocks）/keywords（Inline[]），并作为 `meta` 返回；`frontmatter` 不得再出现在 unsupported raw 中。
3. **算法环境（algorithm / algorithmic / algorithm2e）不支持**：用户论文有
   `\begin{algorithm}[!t] \caption{...}\label{alg:...} \begin{algorithmic}[1] ... \end{algorithmic}\end{algorithm}`，
   导致 `\ref{alg:directional_excitation}` 变成 `??`（当前唯一警告）。需要：
   - 按出现顺序编号 Algorithm 1,2,…（`\floatname{algorithm}{Algorithm}` 无关，编号固定为算法计数器）；
   - 解析 caption + label 进入 labels（kind:'algorithm'）；
   - 渲染 body（伪代码步骤）：新增 block 类型：
     ```
     { t:'algorithm', id, sectionId, file, line,
       numberText:string|null, captionRuns:Inline[], captionSentences:Sentence[], label:string|null,
       steps:[{ indent:number, keyword:string|null, runs:Inline[], sentences:Sentence[]? }] }
     ```
     `\State`→普通步骤；`\If/\For/\While/\Else/\EndIf...`→keyword 行，indent 按嵌套深度；`\Require/\Ensure`→keyword Input/Output 行；`\Comment` 作为行尾注释 run；`\(...\)/$...$` 公式保留为 math run。
4. **未解析引用兜底（用户建议用 PDF 交叉验证）**：实际用 LaTeX 的 `.aux` 更权威，优先实现：
   - 解析主文件同名 `.aux`（及 `\@input{...aux}` 子 aux）中的 `\newlabel{key}{{number}{page}...}` 与 `\bibcite{key}{{n}}`；
   - 若主 aux 不存在，扫描工程根目录 `*.aux`（有多个时合并）；
   - parser 内联解析时若 label 未定义，用 aux 映射兜底（resolved ref text=number，kind 可标 'aux'）；cite 未在 .bib 出现时用 aux/bbl 的 bibcite 兜底；
   - 若仍无法解析且工程存在 `main.pdf`，可记录 warning（不要求真正读 PDF 文本）。
5. **定理标题**：`定理 5.1 (Theorem)` 中重复的英文默认名不应显示；仅当 `\begin{theorem}[自定义标题]` 有自定义标题时显示括号标题（客户端修复，见 D）。
6. **PDF 图**：`\includegraphics{figures/xxx.pdf}` 当前显示破图。用户工程 pdf 旁有同名 `.png`；同时要求通用支持：
   - parser 对解析到的 `.pdf` 图片节点输出 `{k:'img', pdfRel:'figures/xxx.pdf', src:<原 pdf asset url>, alt, width}`（figure block 的 images 同理 `{src, pdfRel, alt, width}`）；
   - host 在 `loadDocument` 后做图片物化（见 B），替换为 PNG asset url；物化失败时保留 pdfHref 供客户端显示可点击卡片。

### B. PDF 图转 PNG（新 host 模块 `lib/host/figures.js`，owner: diff-git-annotate）
- 本机已确认可用：`pdftoppm` / `pdftocairo`（TeXLive 2025，均在 PATH）。不要引入 npm 依赖。
- `resolveFigure(projectRoot, pdfRel)`：
  1. 同名 raster 兄弟文件（.png/.jpg/.jpeg/.webp/.svg，大小写不敏感）存在 → 直接返回该 rel（用户工程命中，高质量无需转换）；
  2. 否则缓存转换：`<root>/.paperthink/figures-cache/<sha1(rel|mtimeMs|size)>.png`，`pdftoppm -png -r 150 -f 1 -l 1 -singlefile <pdf> <out 无后缀>`（先 `pdftoppm`，再 `pdftocairo`，都失败用 `pdfimages` 兜底可选）；30s 超时、windowsHide；
  3. 失败返回 null。并发限制 1，进程内缓存 Map。
- `materializeDocumentImages(doc, projectRoot)`：遍历 rootBlocks + sections（含 children）+ theorem.blocks + list items.blocks + block items runs + captionRuns + table cells 中所有 `k:'img'` 节点；对含 `pdfRel` 的节点调用 resolveFigure，成功则 `src=projectAssetUrl(root, pngRel)`、`pdfHref=projectAssetUrl(root, pdfRel)`、`converted=true`；失败仅保留 `pdfHref`。返回同一 doc（就地修改即可，但要处理 doc 可能为 null/缺字段）。Lead 会在 rpc.loadDocument 中调用它。
- 测试 `tools/test-figures.mjs`：临时目录生成 1 页 PDF（用 `pdflatex` 生成最简文档，若不可用则复制 TeXLive 自带示例 pdf/或生成 fallback 断言），验证转换/缓存/兄弟 png 优先/坏 pdf 返回 null/路径安全；测试必须离线且清理临时目录。

### C. 引用与依赖（只读参考）
- 用户工程解析后警告应尽量为 0（至少 `alg:` 警告消失，aux 兜底后 `??` 不再出现）。
- 用户 `.paperthink/translation-cache.json` 已存在，**不要清除**；翻译缓存 key 不变时继续命中。

### D. 客户端界面（client-reader）
1. **公式编号必须在右侧**：根因已定位——`70-styles.js` 中 `.pr-eq-single{display:flex;align-items:center;gap:10px}` 没有覆盖 `.pr-eq{flex-direction:column}`，导致 single 公式编号掉到下方。改成绝对定位稳妥方案：`.pr-eq-row{position:relative;display:block;padding:0 4.5em 0 1.5em}`，`.pr-eq-body{text-align:center;overflow-x:auto}`，`.pr-eq-num{position:absolute;right:0;top:50%;transform:translateY(-50%)}`；`.pr-eq-single` 复用同样结构并显式 `flex-direction:row`（或也用 absolute）。多行 align 每行独立编号在右。
2. **定理/算法标题本地化**：定理、引理、定义、假设、推论、命题、注、证明、算法等 env 的中文名映射；`(\u82f1\u6587\u9ed8\u8ba4\u540d)` 不显示，只有自定义标题才显示。
3. **标题显示**：`meta.title` 有值时必须醒目显示（doc header），无 title 时回退 `main.tex` 文件名（不用“未命名文档”）；作者/单位/摘要/关键词展示（有则显示）。
4. **字体字号**：新增全局阅读字号设置（英文+中文统一缩放），工具栏 A− / A+ / 重置（或百分比），`--pr-font-size` CSS var 驱动正文/译文/图题/表格，持久化 prefs `readerFontSize`（12–24，默认 16）。KaTeX 用 `em` 自动跟随。
5. **目录聚焦阅读模式**：设置/工具栏开关「聚焦小节」；开启后点击左侧目录项，右侧只渲染该小节（含其子小节）内容；提供「显示全文」退出聚焦；prefs `focusMode` 持久化。目录高亮当前聚焦项。
6. **可拖拽布局 + 变宽**：
   - 目录与正文之间加拖拽分隔条（6px，hover 高亮），拖动改 `prefs.tocWidth`（220–520px，默认 300），持久化；窗口宽度变化时 clamp（正文最小 ~480px），双击分隔条恢复默认；
   - 正文阅读区放宽：去掉过大左右留白，内容 `max-width` 当前值调大并用百分比响应式；
   - 为右侧 AI 对话面板预留布局扩展点：`PR.features[*].rightPanel(fctx)`，App 在有 feature 返回非空节点时渲染右列（宽度 prefs `rightWidth` 默认 360，可拖拽，240–560，持久化；同时允许 feature 用 `PR.features[id].rightPanelWidth` 提供默认值）。右列与正文之间同样可拖拽；窄窗口下优先压缩正文。
7. **中文译文占位符修复**：图/表 caption、列表项、heading 的译文必须把 ⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ 映射回公式/引用（用户截图：图注中文出现 ⟦M0⟧–⟦M1⟧）。`60-docview` 的 `zhRunsFor` 已有 runs 参数，问题在 client-features 的 82-translation 预先构造的 `unit.zhRuns`（caption 用错 runs）。客户端方案：**translation store 只存 zh 字符串（不再存 zhRuns）**；渲染统一走 `zhRunsFor`（60-docview）。82-translation 若需保留 zhRuns 字段，必须对 caption/list/theorem 用正确的 runs 构造，或直接删除该字段。
8. **算法块渲染**：新增 `t:'algorithm'` → 带“算法 N: caption”标题框，按 indent 渲染伪代码行，keyword 加粗（Input/Output/if/for/while 等），公式内联渲染；`\ref` 到算法号正常。
9. **PDF 图占位卡片**：图片节点若 `pdfHref` 且无 `src`/converted，渲染卡片：文件名 + 「打开 PDF」链接（`href=pdfHref` target=_blank）；转换成功正常 `<img>`。
10. 保持既有：中英对照、逐句悬停、划词、标注、diff、现有 i18n/主题 token/无 portal 约束。

### E. Diff 可视化（client-reader + client-features）
1. 颜色改语义化：**新增=浅绿底**（`--pr-diff-ins-bg`），**删除=红字+删除线/浅红底**（`--pr-diff-del-bg`），修改句的背景用中性浅黄（`--pr-diff-mod-bg`）；字色用主题 token，深浅色主题各一套。
2. 两种查看模式（互不替代）：
   - 现有「只显示改动」= 折叠未改动段落（保留）；
   - 新增「仅看改后内容」pref `hideDeleted`：**严格以最新版为主**——句子中的删除词不显示、被删除的句子不显示、删除句面板隐藏；修改句按改后文本展示，改动的词用浅绿底；新增词同浅绿。与「只显示改动」可叠加。
   - 工具栏加对应开关（83-diff），文案清晰区分：`只显示改动段落` / `仅看改后内容（隐藏删除）`。
3. 修改句可读性：ins 不再与 del 混排成一片；默认模式按 `del 旧词 + ins 新词` 顺序展示（已有），但要确保空格/标点自然、无重复；仅看改后内容模式只渲染新文本。

### F. 划词翻译公式渲染（client-features 80-selection + host translate）
- 用户截图：选中含 `$\underline{\varepsilon}_R$` 的文本，翻译结果出现 "ε R"/"ε B" 平文本。修复：
  - 选中时用文档模型：解析选择区域覆盖的 `[data-sid]` 句子（blockId+sentence.i），取 `sentence.text`（已含 ⟦M…⟧ 占位符）作为翻译源（每句一个 unit，1–3 句并行调用 translateSelection，context 用段落文本），结果中的占位符用 `PR.buildZhRuns(block, sentence, zh)` 还原为含 KaTeX 的 Inline runs 渲染；
  - 选择只覆盖句内部分时仍翻译整句并在弹窗标注“整句译文”；无法匹配模型时回退当前 DOM 文本方案；
  - host `translateSelection` prompt 增加“保留 ⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧ 占位符”规则（translate owner 改 translate.js）。
- 弹窗仍支持复制/标注选中；宽度自适应，长句可滚动。

### G. 右侧 AI 对话面板（新功能，client-features + host chat + client-reader 布局）
目标：像 Codex 侧栏一样，在 PaperThink 页面右侧与论文对话（默认最新模型），选中段落/句子可作为上下文自动加入。
1. **Host**（owner: translate 写 `lib/host/chat.js`；Lead 在 rpc.js 接路由）：
   - 模型发现：`GET https://api.deepseek.com/models`（用现有 key 解析），缓存；当前账号可用 `deepseek-flash`, `deepseek-v4-pro`；默认 `deepseek-v4-pro`（用户所说 V4.1 = 最新模型；若账号后续暴露 v4.1 自动优先匹配包含 `v4` 的最新项）。设置可改 `chatModel`（settings.js 增加字段 `chatModel` 默认 `deepseek-v4-pro`）。
   - `buildChatMessages({messages, context})`：system prompt = 控制科学与工程论文阅读助手；中文回答；公式用 $...$ LaTeX；结合论文上下文回答，不要编造不存在的公式编号；上下文块包含：论文标题、章节大纲、当前聚焦小节路径、选中片段（含所在章节/行号/块 ID）、用户消息（最近 ≤12 条历史，单条截断）。
   - 流式：`POST /paperread/chat`（JSON body 见下），响应 `Content-Type: application/x-ndjson`，逐行 `{"type":"delta","text":"..."}`，结束 `{"type":"done","model":...,"usage":{...}}`，错误 `{"type":"error","message":...}`；`stream:false` 时返回单个 JSON `{content, model, usage}`。请求体：
     ```
     { model?:string, stream?:boolean,
       messages:[{role:'user'|'assistant',content:string}],
       context:{ projectRoot, relPath, title?, outline?, sectionPath?:string[], sectionText?:string (截断 6000 字符),
                 selection?:string (截断 3000), selectionMeta?:{sectionPath?:string[], line?:number, blockIds?:string[]} } }
     ```
   - 超时/错误中文提示（无 key/HTTP 状态/取消 abort）。
   - 测试 `tools/test-chat.mjs`：mock fetch，验证 prompt 包含论文标题/选中片段、历史裁剪、流式增量回调、错误路径、模型列表解析与默认选择；不真实调用 API。
2. **Client**（client-features 新增 `85-chat.js` + 05-i18n-features 文案；client-reader 提供布局/工具栏扩展点）：
   - 右列对话面板（可折叠/可拖拽宽度、持久化），顶部模型下拉（从 host 获取模型列表，默认 v4-pro）、清空、关闭；
   - 消息列表（用户/助手气泡，助手消息 Markdown-lite + 行内 `$...$`/块级 `$$...$$` 公式：回答结束后调用新 RPC `renderMath` 批量把公式转成 KaTeX HTML 再渲染；流式期间先显示纯文本、结束后重渲染）；
   - 输入框（Enter 发送 / Shift+Enter 换行）、发送、停止（AbortController）、错误提示；
   - **选中上下文**：阅读区选中文本/段落时，聊天面板顶部出现「上下文：选中片段…」chip（显示摘要，可移除）；发送时自动附带 selection + sectionPath + line + blockIds；选中变化时更新；用户点击输入框不丢失上下文；
   - 默认携带当前聚焦小节（若开启聚焦模式）或视口所在小节；
   - 历史按文档（project+relPath）保存在内存，切换文档清空提示。
3. **Lead**: rpc.js 增加 `/paperread/chat` 路由（鉴权同 rpc）与 `renderMath` RPC（`{items:[{tex,display}]}` → `{items:[{html,ok}]}`，复用 lib/host/katex.js），loadDocument 调用 figures.materializeDocumentImages；settings 字段透传。

## 新增 RPC / 契约汇总
- `renderMath({items:[{tex, display?}]}) -> {items:[{html,ok,error?}]}`
- `POST /paperread/chat` 见 G1
- `loadDocument` 返回值 doc 中图片已物化（pdf→png 或 pdfHref）
- settings 新增：`chatModel`（默认 `deepseek-v4-pro`）
- doc block 新增：`t:'algorithm'`（字段见 A3）；Inline img 新增：`pdfRel?`, `pdfHref?`, `converted?`
- client prefs 新增：`readerFontSize`(16), `tocWidth`(300), `rightWidth`(360), `focusMode`(false), `hideDeleted`(false)；`focusSectionId` 为运行态

## 工作纪律
- 只改自己 owner 的文件；公共文件（`lib/host/rpc.js`、`package.json`、`index.js`、`tools/build-client.mjs`、`docs/CONTRACT.md`）由 Lead 改；需要改公共接口先发消息给 Lead。
- 用户工程只读；测试用临时复制目录，结束清理。
- 每项交付前跑自己的测试 + `node paperread-plugin/tools/syntax-check.mjs`，报告命令与输出尾行。
- 不调用 plugin_manager，不重启 DSH；Lead 负责 reload 与真机验证。
