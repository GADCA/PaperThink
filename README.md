<div align="center">

<img src="icon.png" alt="PaperThink Logo" width="64" height="64" />

# PaperThink

**面向科研 LaTeX 论文的本地阅读、双语精读与 AI 协作润色工作台**

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Zero Dependencies](https://img.shields.io/badge/Runtime%20Dependencies-0-2f6feb)]()
[![Local First](https://img.shields.io/badge/Local--First-Privacy%20Safe-1f883d)]()

</div>

---

PaperThink 是一个**零第三方运行依赖、开箱即用**的本地 Web 应用。它直接解析你的 LaTeX 论文工程（支持多文件 `\input`、离线 KaTeX 公式、图表、算法块与参考文献编号），将**中英逐句对照阅读**、**单句/整段批注与 AI 协作审阅**、**安全一键合入 `.tex`**、**版本 Diff 对比**以及**写作时长统计**集成在同一个安静清爽的界面中。

当前源码版本为 **V1.7**。在 PaperRead 中整理文献、阅读 PDF 和记录笔记，在 PaperWrite 中用写作大纲和思维导图规划论文，结合正文目录与 AI 问答推进写作。按 Ctrl+D 打开智能词典，查询专业译法和本地词频，或切换至全文检索核对 PDF 原句。详见 [本版更新说明](docs/RELEASE_NOTES_1.7.0.md) 和 [版本更新记录](CHANGELOG.md)。正式安装包以 [GitHub Releases](https://github.com/GADCA/PaperThink/releases) 公布的版本为准。

## 核心特性

### 1. 原生 LaTeX 解析与离线排版
- **多文件工程支持**：自动递归定位 `main.tex` 及 `\input` / `\include` 子文件，完整解析 `article` / `elsarticle` / IEEE 等模板的标题、作者、单位、摘要、关键词、定理/引理与算法伪代码（`algorithm` / `algpseudocode`）。
- **离线公式与引用**：内置 KaTeX 离线渲染行内与行间公式；自动结合 `.bib`、`.bbl`、`thebibliography` 与 `.aux` 还原全文统一的参考文献 `[n]` 与交叉引用编号。
- **插图与目录导航**：支持 PNG / JPG / SVG / WebP 及 PDF 插图自动转存缓存；支持可拖拽三栏布局、浅色/深色主题、正文/界面双档字号与「聚焦小节」专注阅读模式。

### 中文论文与学位论文

支持以中文为主的 LaTeX 工程。中文标点用于单句批注定位，版本对比按汉字显示局部修改。AI 撰写和审改按每个片段的原始语言选择规则，因此中文正文与英文摘要可以分别审改。识别为中文论文时，自动翻译、划词翻译与译文对照会关闭，切回其他工程时沿用原来的翻译偏好。

PDF 排版预览调用本机 `latexmk`，可选择 pdfLaTeX、XeLaTeX 或 LuaLaTeX。自动模式会参考 TeX 编译声明和本地类文件。若模板有特别的编译要求，请先按模板安装宏包和字体，或在预览中手动选择所需引擎。对于复杂自定义宏，最终排版以 PDF 预览为准。

新工程建议以 UTF-8 保存 `.tex`、`.bib` 与模板文件。旧 GBK 工程可打开并保留原编码写回。改稿引入旧编码无法表示的字符时，应用会提示另存为 UTF-8。

### 2. 中英双语对照与即时划词
- **领域翻译**：模型结合论文标题、摘要、关键词和当前段落判断专业领域，按该领域通行术语翻译。「设置 → 阅读与翻译」可填写研究方向辅助消歧，留空也可使用。原句、领域线索、研究方向和术语表一致时可复用缓存。
- **逐句对齐联动**：段落级中英对照与逐句悬停高亮联动；支持失败句一键点击重试，译文按句本地缓存避免重复消耗 Token。
- **精准划词与词典**：选中短语或句子即时弹出上下文译文；选中单个英文词自动查词典（音标、词性、领域释义）；选中任意片段时底部低调显示实时词数与字符数。

### 3. 单句 / 整段批注与 AI 安全协作润色
- **非侵入式 AI 审阅协议**：在正文中右键任意句子做单句批注（或整段批注），一键复制审阅指令交给任意外部 AI 助手。AI 仅将建议写入 `.paperthink/annotations.json`（**绝不直接改写你的 `.tex` 源码**），PaperThink 自动热更新并用蓝色高亮框标出待审句子。
- **上下对照、微调与一键合入**：批注弹窗上方显示英文、下方显示中文，支持公式和引用、逐句悬停高亮、修改对比、手动微调 LaTeX，以及「认可并合入正文」。合入前保留备份，之后可从审阅窗撤销。
- **内容感知重定位**：结合源文件、正文内容及相邻句定位批注，支持一次合入涉及多句时逐句显示修改标记。原文被删除或有多处相同内容时，无法确认位置的批注会在列表里注明，仍可查看原始意见和审阅记录。
- **定稿清痕与永久复盘档案**。点击「定稿清痕」只归档已合入正文的绿色标记，保留待 AI 处理、待你审批、退回重改及有新意见的批注。全过程逐句修改记录（原文 → 每轮意见 → AI 回复 → 最终定稿）永久保留在 `.paperthink/history/review-cases.json`，便于完稿后统一复盘写作偏好。

### 4. 版本对比、论文对话与专注统计
- **版本 Diff**：与 Git 历史提交或项目内任意 `.tex` 对比，支持词级红删绿增、「只显示改动段落」与「仅看改后内容」。
- **右侧论文对话**：基于当前论文上下文与选中片段进行流式问答，支持公式自适应排版（对话仅存于内存，不落盘）。
- **前台专注统计**：从主页右上角的「统计」打开「今日 / 本月 / 全部」写作时长、24 小时时段分布曲线与 365 天使用活动热力图（仅在窗口可见且近期有操作时计时）。最近打开列表里的工程支持右击设置显示别名。

---

## 快速开始

首次打开 PaperThink，可以选择「开始导览」，用一份独立样板稿练习目录跳转、中英对照、批注审批和版本对比。样板译文和审阅建议可以离线体验。首页右上角的「帮助」可重播导览或打开使用说明。

### 环境要求
- **Node.js 18+**（无需 `npm install`，所有运行时与离线前端资源均已内置）
- 可选：`pdftoppm` / `pdftocairo`（用于自动将 PDF 插图转为 PNG 预览）

### 启动方式

**Windows 桌面程序（x64）**

从工程目录在 PowerShell 中运行 `.\tools\build-windows.ps1`，生成 `dist\windows\PaperThink.exe` 和配套文件。双击即可在 PaperThink 独立窗口中打开，需有 Microsoft Edge WebView2 Runtime。运行 `.\tools\install-windows.ps1` 可为当前用户安装，并把带内嵌图标的 `PaperThink.exe` 放到桌面。打包时自带 Node.js，启动时自动管理本地服务。

修改页面或 Node 后端后，运行 `.\tools\publish-windows-app.ps1` 可发布应用内容。程序下次启动时读取新版本，已经打开的窗口继续使用启动时的版本。改动 Windows 启动界面、窗口行为、DPI、程序图标或内置运行时后，才需要重建桌面程序。运行 `.\tools\install-windows.ps1 -AfterExit` 可等当前程序关闭后再更新。

**公开发布包与增量更新**

正式版发布后，可在 [GitHub Releases](https://github.com/GADCA/PaperThink/releases) 选择 Windows x64 下载：

- **免安装版 `PaperThink-Portable-<版本>-x64.zip`**。将 ZIP 完整解压到有写入权限的文件夹，打开根目录的 `PaperThink.exe`。
- **安装版 `PaperThink-Setup-<版本>-x64.exe`**。在 Windows 文件资源管理器中运行。可使用默认位置，或点「浏览」选择当前用户可写的文件夹。安装完成后会创建桌面及开始菜单入口。

两种发行包都包含 Node.js 和应用资源，桌面窗口使用系统的 Microsoft Edge WebView2 Runtime。免安装版沿用本机的 PaperThink 设置和工程数据。

Windows 发行版目前未做 Authenticode 发布者签名。首次运行安装程序或解压后的 `PaperThink.exe` 时，Windows 可能显示「未知发布者」或 SmartScreen 提示。可从官方发布页获取文件，并用同页的 `SHA256SUMS.txt` 核对下载内容。[Windows SmartScreen 官方说明](https://learn.microsoft.com/zh-cn/windows/apps/package-and-deploy/smartscreen-reputation)

正式发布使用 GitHub Releases。客户端先查询 Latest Release，再从对应的 `vMAJOR.MINOR.PATCH` 标签读取签名清单并下载所需文件。发布流程和上传边界见 [GitHub 发布说明](docs/GITHUB_RELEASE.md)。

在「设置 → 软件更新」可以查看当前版本和更新说明、设置自动检查并更新，或手动点「检查更新」。源码启动的浏览器版和本地构建的桌面版也能检查，有新版本时可打开发布页查看说明并下载。

使用 GitHub 正式发布的 Windows 免安装版或安装版时，PaperThink 会在后台检查并校验更新，按 SHA-256 复用本机已有文件。下载就绪后，空闲封面会自动重启。正在阅读或修改论文时，可从「设置 → 软件更新」选择「立即重启」，也可以下次打开时再应用。更新后首次启动会显示本版更新说明。

本地打包可运行 `.\tools\package-windows-release.ps1`，脚本从 `package.json` 读取版本号，同时生成安装 EXE 和免安装 ZIP。作为正式版分发时，按发布说明传入更新渠道与固定的更新签名密钥。

旧版升级后，PaperThink 会在首次打开工程时将旧数据目录整体迁移到 `.paperthink/`。批注、审阅历史、写作会话、备份和缓存随目录保留。全局设置和统计也会迁移到 `~/.paperthink/`，WebView2 用户配置继续使用已有配置。若同一位置已有两份数据，软件保留两份并提示。

**Windows 浏览器版**
直接双击根目录的 [`start-paperthink.bat`](start-paperthink.bat)，自动启动本地服务并在浏览器打开 `http://127.0.0.1:4318`。

从工程目录在 PowerShell 中运行 `.\tools\update-windows-shortcut.ps1`，可创建或刷新桌面上的 `PaperThink.lnk`。如果你通过 Edge 或 Chrome 将 PaperThink 安装为应用，请在本地服务运行时打开已安装的应用，让浏览器读取新版图标。

替换 `icon.png` 后，可以运行 `python tools/build-icons.py`（需 Pillow）重新生成网站和 Windows 图标。

**命令行启动（Windows / macOS / Linux）**
```bash
# 启动本地服务并自动打开浏览器
npm start
# 或直接运行
node server.js --open

# 常用参数
node server.js --port 8080 --open                 # 指定端口（默认 4318，冲突时自动顺延）
node server.js --project "/path/to/paper" --open  # 启动并直接打开指定论文工程
```

### 配置翻译与 AI 对话（可选）
纯阅读、批注与 Diff 无需配置任何 API Key。如需使用中英翻译与右侧对话，点击顶栏齿轮，进入 **设置 → 模型设置**，展开最上方的「模型配置」。
- 支持任意 **OpenAI 兼容接口**（默认地址 `https://api.deepseek.com`，默认模型 `deepseek-flash`）。
- API Key 可在设置中填写，输入框默认隐藏密钥。使用 DeepSeek 官方服务时，也可以设置环境变量 `DEEPSEEK_API_KEY`。
- 保存配置并识别到密钥后，可展开「问答与论文写作」「模型响应测试」「模型用量」和「用量账户」。配置状态仅表示已读取密钥，点击测试才会发送测试请求，可能产生费用。

---

## 写作大纲与 PA 协作

打开 PaperWrite 工程，在左侧「写作大纲 → 外部 AI」选择整理大纲、从正文起草或更新进度。点「复制大纲提示词」会在工程内创建 `.paperthink/AI_OUTLINE_GUIDE.md`，并把任务和绝对路径复制到剪贴板。只把提示词交给你信任的本地智能体。

要使用短指令，可以在「设置 → 模型设置 → 外部 AI 协作」查看并添加当前工程的 `AGENTS.md` 规则。请从该工程目录启动支持项目规则的智能体新会话。若从上级目录启动、规则未加载或智能体没有权限，请使用带路径的完整提示词并确认工作目录。可在原处移除 PA 规则，已有自定义规则和大纲保留。

- “按 PA 协作方式，从正文整理大纲，保留现有待办。”
- “按 PA 协作方式，更新写作进度，记录未解决的问题和下一步。”
- “按 PA 协作方式，审阅待处理批注。” 此任务沿用下方的批注审批流程。

外部智能体直接写入 `.paperthink/outline.md`，不会经过内置 AI 的采纳步骤。请先保存手动编辑的内容。打开大纲时会自动检查外部更新，遇到冲突请先复制保留草稿，再重新加载。内置「AI 整理」只接收已保存的大纲和目录节选，确认采纳后才写入。

## AI 协作审阅工作流

```text
1. 右键句子 / 点击段落记下修改想法
        ↓
2. 点顶栏「复制 AI 审阅指令」发给你的 AI 助手
   （AI 阅读 .paperthink/AI_REVIEW_GUIDE.md 并将方案写入 annotations.json）
        ↓
3. PaperThink 自动热更新，蓝框标出待审句子 → 悬停对比 Diff / 微调 / 一键合入正文
        ↓
4. 随时点「定稿清痕」查看将清理和保留的数量，确认后仅清除已合入的绿色标记。若需撤销合入，请在清痕前操作。
```

### 帮我想（体验官功能）

在「设置 → 模型设置」开启体验官模式，展开「帮我想」并单独开启，完成数据使用和独立判断两次确认，可独立选择模型。单句批注的垃圾桶旁会出现「帮我想」。选定支持高思考的模型后可将思考强度设为「高」。悬停在转圈按钮上可查看阶段与耗时，失败可重试。成功后直接填入意见，保留已有手写内容，可展开查看依据。关闭弹窗沿用批注的自动保存规则，生成本身不会提交改稿或合入正文。

- 工程档案按轮标记意见来源。原样生成和人工调整过的 AI 建议均保留在审阅记录中，排除在解锁计数、偏好统计、历史示例和写作风格提取之外。
- 「帮我想」会判断本句是否提供新信息。对确实多余的整句，可直接提出删除并解释原因，不会自动删改正文。历史案例区分提议删句、实际合入和撤回。术语和句式按当前稿件的具体研究方向判断，目前尚未接入论文全文库核验。

- 解锁需要 50 条有作者意见、AI 回复和明确决策的独立案例。重复工程副本按批注 ID 去重，一条多轮只算一次。本机读取当前工程、最近工程和使用统计可定位的历史档案，定稿清痕后的档案也有效。无法访问的工程不计入，可重新打开工程后再检查。
- 结合当前工程启用的写作规则、章节、作者历轮取舍和相关案例生成建议。默认跨工程只使用汇总统计，分享其他工程的案例片段需另行勾选。请求最多包含 4 个案例、6 条工程规则，输入总量限制为 1 万字符。本机按文件变化刷新分析缓存，服务端是否命中缓存取决于所选 API。
- 连续 15 条建议从填入、保存到收到对应 AI 回复均未改动，下次使用前会提醒。按工程、文档、批注和轮次匹配，内置写作、自动审改与外部工具写回的有效回复使用同一规则。仅生成、保存、发送或刷新均不计数。已检测到的中途编辑即使改回也视为修改。只改 .tex 而未写回批注的外部操作无法判定。

---

## 数据存储与隐私

安装或首次使用前可查看 [PaperThink 软件使用协议](docs/USER_AGREEMENT.md) 和 [隐私与数据说明](docs/PRIVACY_NOTICE.md)。同意记录仅保留在本机。使用脚本部署安装版时，请先阅读协议，再使用 `--quiet --accept-terms`。静默部署后的首次使用由实际用户确认。

所有个人配置、统计与论文数据均保存在本程序目录之外，**不会污染仓库代码**：

| 路径 | 用途 |
|---|---|
| `~/.paperthink/settings.json` | 全局设置与可选 API Key（本地私有） |
| `~/.paperthink/usage-stats.json` | 前台写作时长、24 小时分布与年度活动记录 |
| `<论文目录>/.paperthink/annotations.json` | 当前轮次批注与 AI 审阅回复 |
| `<论文目录>/.paperthink/history/review-cases.json` | 全过程逐句修改永久档案 |
| `<论文目录>/.paperthink/originals/` & `backups/` | 原始初稿（永不覆盖）与每次合入前快照 |
| `<论文目录>/.paperthink/translation-cache.json` | 论文句级翻译缓存 |

---

## 项目结构与开发命令

```text
PaperThink/
├── server.js             # 本地 HTTP 服务入口
├── start-paperthink.bat  # Windows 一键启动脚本
├── client.js             # 前端构建产物（由 tools/build-client.mjs 生成）
├── lib/host/             # Node ESM 后端（LaTeX 解析、Diff、Git、批注、翻译、统计、KaTeX）
├── src/client/           # 前端模块源码（无 JSX 编译依赖）
├── vendor/               # 离线内置 React 18 与 KaTeX 资源
├── locale/               # 中英文界面文案
├── fixtures/             # 示例论文测试夹具
└── tools/                # 构建、静态检查、Hook 审计与自动化测试脚本
```

```bash
npm run build        # 修改 src/client/*.js 后重新打包 client.js
npm run check        # 构建并校验全部源码语法
npm run test:unit    # 运行后端单元测试（LaTeX / Diff / Git / 批注 / 图表 / 翻译 / 对话）
npm run test:client  # 运行前端 Hook 静态审计 + React 18 真实渲染冒烟测试
```
