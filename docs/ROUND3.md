# PaperThink Round 3 — 阅读体验/U I 精修契约

用户在实际使用第二轮版本后提出以下问题（含 5 张截图）。本轮目标：更浅的 diff 配色、去掉黄色与顶部章节变更条、目录内彩色增减计数、字号双档（正文/界面）、界面导航重做、选中高亮常驻、划词弹窗极简+单词词典、AI 对话字号跟随界面字号、对话公式完整显示无滚动条且垂直对齐、聊天数据不落盘。

> 用户真实工程 `<paper-root>` 只读；测试用临时副本。不要修改共享文件（rpc.js 仅 Lead 改）。

## A. 字号：双档设置
- 新增 prefs：
  - `readerFontSize`（正文/论文内容，默认 16，范围 12–24，已有）
  - `uiFontSize`（界面：顶部导航、左侧目录、右侧 AI 对话、按钮/标签/设置面板等全部 UI，默认 14，范围 12–18）
- 根容器同时暴露 CSS 变量 `--pr-font-size` 与 `--pr-ui-font-size`；正文（英文/中文/图题/表/算法）跟随 reader；UI 文本跟随 ui。
- 设置面板（84-settings）新增两项字号步进/滑杆：「正文字号」「界面字号」，即时生效并持久化；工具栏保留正文 A−/A+ 快捷控制。
- 右栏 AI 对话的字号必须跟随 `--pr-ui-font-size`（包括输入框/消息/按钮），随界面字号放大而放大；消息内公式用 em 相对字号。
- 迁移旧 prefs：缺失字段给默认值；clamp 到范围内。

## B. 顶部导航栏与整体 UI 重做（client-reader）
- 现工具栏信息密度过高、字号图标太小。重做：
  - 高度 46–52px，字号 13.5–14px（em 相对 `--pr-ui-font-size`），图标 16–18px，控件间距 10–14px；
  - 按功能分组并加分组分隔线/留白：① 项目/模式（切换工程、阅读/对比、聚焦小节、显示全文）② 阅读外观（正文字号 A−/A+、设置）③ 翻译（翻译全文/本节、中英对照/逐句对照/划词翻译开关）④ 审阅（标注 N、导出修改单）⑤ 对话开关；
  - 窄窗口下允许换行成两行而不是挤压；所有按钮 min-height 30–32px，去除过度密集的一行塞满；
  - 左侧目录文字、badge、筛选框、标注面板同样按 UI 字号缩放；目录行高适度加大，避免拥挤。
- badge 风格统一：小圆角、浅色底、易读；`译` badge 保留；diff 计数按 D 节规则。

## C. 左侧目录中的章节修改计数（替代顶部章节条）
- **删除**正文上方的「章节变更：1 Introduction ~1 +2 -0 | …」整条摘要（83-diff 当前 belowToolbar 的 per-section chips 全部移除）。
- 左侧目录每章节行内显示本轮的增减：新增句数 `+N` **绿色**，删除句数 `-N` **红色**（数据来自 diff doc 的 section.diff.add / section.diff.del；为 0 不显示）。修改句数不显示（用户只要加/减）。
- 例：`3.2 Control Architecture and Operating Conditions` 后面显示 `+4`（绿）`-1`（红）。
- 对比模式下目录顶部可保留一行极简总览（如「修改 X · 新增 Y · 删除 Z」），不要逐章 chip。

## D. diff 配色：更浅、去黄色
- 新增内容：**很浅的绿色底**（例如 rgba(46,160,67,0.10–0.13)），文字保持正常色（不要绿字）；
- 删除内容：**很浅的红色底**（例如 rgba(220,53,69,0.08–0.10)）+ 红色删除线文字；
- 修改句：**不再使用任何黄色/琥珀色标签或底色**（删除 `--pr-diff-mod-bg` 及其使用处；mod 句背景透明）。
- 保留三种状态语义：`ins` 绿底、`del` 浅红底红线、`mod` 句无底色（只靠词级绿/红表达）。
- 深浅色主题各一套，颜色必须淡到不影响阅读。

## E. 选中高亮常驻 + 划词弹窗极简 + 单词词典
1. **常驻高亮**：
   - 阅读区选中文本/句子后，把选中范围写入 `state.selection = { blockId, sectionId, sentenceKeys:[...], text, quote, sectionPath, line } | null`，并 `actions.setSelection(...)` / `actions.clearSelection()`；
   - 60-docview 对选中句子 span 加 `pr-selected` 类（跨 EN/ZH、段落/图注/列表项均生效），样式用**蓝色系**（如 rgba(37,99,235,.16) 底 + 2px 左/下边线或 outline），必须与 diff 的绿/红明显区分；
   - 选中高亮**不会**因为点击空白处、切换焦点到右侧输入框、滚动而消失；只有：新选择、Esc、点上下文 chip 的移除按钮、切换文档/模式时清除；
   - 聊天上下文 chip 与高亮是同一 selection（同一数据源），移除 chip 同时清除高亮。
2. **划词弹窗极简**（80-selection）：选中（非单词）后只显示：
   - 中文译文（句子/多句直接分段显示，无“第1句/第2句/整句译文/共N句/公式已按原文重建/领域术语优先”等标签与来源框）；
   - 底部仅保留「复制」按钮；点击外部/Esc/× 关闭（× 可极小保留）；公式在译文中照旧 KaTeX 渲染。
3. **单词词典模式**：选中为单个英文单词（`/^[A-Za-z][A-Za-z'’-]{1,40}$/`）时调用新 RPC `lookupWord({word, context?})`（host 端新增，见 F），弹窗展示词典式内容：
   - 单词 + 音标（IPA，若模型无法给出则 null）；
   - 词性 + 中文释义（1–3 条；控制/自动化领域的专业释义优先，可给领域用法说明）；
   - 仅「复制」按钮；不显示缓存命中/请求耗时等任何附加信息。
   - 查询失败时回退普通翻译（同样极简）。
   - 请求期间显示轻量 loading（小 spinner 或“查询中…”），不阻塞页面。

## F. Host：单词词典 RPC（translate owner）
- `lib/host/translate.js` 新增导出 `lookupWord({ word, context })`：
  - 输入校验：单词 1–64 字符、剔除首尾空白；无 key 抛 CHAT_NO_KEY 风格错误；
  - 用 DeepSeek（优先 `deepseek-flash` 低延迟，失败回退 settings.chatModel）请求 JSON：`{phonetic, partOfSpeech, meanings:[{pos, zh}], domainNote}`；提示词要求：面向控制科学与工程论文阅读，给出 IPA 音标、词性、1–3 条中文释义，若该词在控制/自动化/数学中有常用专业含义则写入 domainNote；只输出 JSON；
  - 进程内 LRU 缓存（≤500，含 model 与 word），返回 `{word, phonetic, partOfSpeech, meanings, domainNote, cached}`；
  - 容错：JSON 解析失败/超时（15s）→ 抛清晰中文错误，客户端回退普通翻译。
- `lib/host/rpc.js`（Lead）新增 RPC method `lookupWord` 转发该函数。
- 测试 `tools/test-translate.mjs` 增补离线 mock 用例（正常 JSON/带代码块/缺字段/无 key/超时/缓存命中），不真实计费。

## G. AI 对话公式与字号（client-features）
- 公式**垂直对齐**：消息正文行高 ≥1.9；行内 `$...$` 渲染容器 `display:inline; vertical-align:baseline`；`.katex` 设 `vertical-align:baseline; font-size:1em; line-height:1.2`；避免外层 span 使用 inline-block/line-height 造成“公式比一行高很多”。
- **完整显示、无滚动条**：
  - 对话内公式容器不得出现横向/纵向滚动条（去掉 overflow:auto/scroll）；
  - 显示公式 `$$...$$` 超出栏宽时自动等比缩小（渲染后用 JS 测量宽度，对 `.katex-display` 容器设置 `style.zoom = min(1, clientWidth/scrollWidth)`；窗口/面板 resize 或字号变化时重新计算）；
  - 行内长公式允许正常换行/不裁切；公式字号跟随 UI 字号（em）。
- 对话消息字号统一跟随 `--pr-ui-font-size`（输入区、按钮、上下文 chip、空状态）。
- **不落盘**：对话与上下文仅保存在页面内存；禁止写入 localStorage/sessionStorage/项目 `.paperthink/`/全局设置（`chatModel` 选择可以保存设置，但**消息内容与历史绝不可保存**）；关闭面板、切换文档、刷新页面即清空；可加注释说明。

## H. 其他
- diff 的顶部摘要条删除后，`83-diff` 的 toolbar 只保留：原文件选择器、开始对比、两个查看模式开关（只显示改动段落 / 仅看改后内容）。
- 保持已有 R1/R2 功能不回归；全部 build/测试绿。
- 文件归属：
  - client-reader：30-state（prefs/selection actions）、40-layout（导航重做/两档字号入口/rightPanel）、50-toc（彩色 diff 计数/UI 字号）、60-docview（selection 高亮/pr-selected、去除 mod 黄底、公式右侧保持）、70-styles（浅绿/浅红/去黄、UI 字号变量、导航/目录/聊天基础样式、间距）、20-components（图标尺寸/FontSizeControl）、i18n.js（导航/字号/目录相关文案）
  - client-features：80-selection（极简弹窗+单词词典+selection 写入 state+常驻高亮触发）、83-diff（删除顶部 per-section 条，仅留两开关）、05-i18n-features（对话/划词/词典文案 + 聊天/弹窗 CSS：公式无滚动条、自动缩放、字号跟随 UI）、85-chat（不落盘、字号 em、公式缩放/对齐）、84-settings（新增两档字号设置项）、82-translation（如需配合 selection/zhRuns 不变）
  - translate：F 的 lookupWord + 测试
  - Lead：rpc.js 加 lookupWord、重载插件、集成验证、README
