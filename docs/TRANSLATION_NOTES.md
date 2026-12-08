# PaperThink 翻译 / AI 对话层设计说明（translate.js / settings.js / chat.js）

本文记录 PaperThink 的 DeepSeek 翻译管线与 Round-2 右侧 AI 对话面板：提示词设计、术语表策略、缓存键、
失败策略、成本估算与已知限制。实现位于 `paperread-plugin/lib/host/translate.js`、
`paperread-plugin/lib/host/settings.js` 与 `paperread-plugin/lib/host/chat.js`，离线测试位于
`paperread-plugin/tools/test-translate.mjs` 与 `paperread-plugin/tools/test-chat.mjs`。
接口权威定义见 `docs/CONTRACT.md` §4 与 `docs/ROUND2.md` §F/§G1。

---

## 1. 模块职责

| 文件 | 职责 |
| --- | --- |
| `lib/host/settings.js` | 全局设置 `<DSH home>/paperread/settings.json` 的读写（原子写、损坏容忍）；API Key 解析（env → Windows 用户环境 → settings.json）与 60s 缓存；`maskedKeyInfo()` 只暴露 `{hasApiKey, keySource}`。 |
| `lib/host/translate.js` | 领域提示词与术语表、段落批处理任务、持久化翻译缓存、限流/超时/重试、JSON 提取与校验、划词翻译 LRU、Round-3 单词词典 `lookupWord()`、getSettings/saveSettings RPC 实现、`debugJobs()`。 |
| `lib/host/chat.js` | 右侧 AI 对话面板 host：模型发现与默认选择（10 min 缓存）、论文上下文提示词拼装、OpenAI 兼容流式 SSE 解析（`streamChat` async generator）、非流式 `chat()`、中文错误/超时/取消、测试注入点。 |

`rpc.js` 的 dispatch 直接调用本模块导出的
`translateStart / translatePoll / translateCancel / translateSelection / lookupWord / getSettings / saveSettings / debugJobs`，
以及 `chatConfig / chat / streamChat`（流式走 `POST /paperread/chat` NDJSON 路由，Lead 在 rpc.js 接通）。

### 1.1 RPC 返回形状（与客户端的约定）

- `translateStart({projectRoot, relPath, docHash, units, scopeLabel, paragraphTexts?})` → `{jobId, total, cached}`
  立即返回；`cached` 为本地缓存/免翻译单元数，不触发网络。
- `translatePoll({jobId, since})` → `{state, done, total, since, results:[{unitId, zh}], errors:[{unitId, message}]}`
  - `since` 是**已消费的 results 数组长度**；`results = job.results.slice(since)`，新的 `since = job.results.length`。
  - **不返回 `zhRuns`**（本任务范围内约定）：客户端按 §3 的占位符规则从 `zh` 重建 runs。
  - `done` 是已处理单元数（成功 + 缓存命中 + 失败），用于进度条；`state ∈ running|done|cancelled|error`。
- `translateCancel({jobId})` → `{ok:true}`，幂等；立即置 `cancelled` 并 abort 在途请求。
- `translateSelection({text, context?, docContext?})` → `{zh, cached}`；纯文本输出，200 条内存 LRU。
- `getSettings()` / `saveSettings({patch})` → `{model, apiBase, concurrency, glossary, defaultProject, chatModel, hasApiKey, keySource}`，**永不返回 key**。
- `debugJobs()` → 任务摘要数组（无 key、无原文/译文），供 `debugState()` 使用。
- `chatConfig()` → `{models:[{id,label}], defaultModel, hasApiKey, keySource}`（见 §10）。
- `chat({model?, messages, context?})` → `{content, model, usage}`；`streamChat(...)` 为 async generator，
  yield `{type:'delta', text}` 与最终 `{type:'done', model, usage}`，错误 throw（带 `CHAT_*` code）。

---

## 2. 设置与 API Key

### 2.1 settings.json

- 路径：`<DSH home>/paperread/settings.json`，`DSH home = process.env.DSH_HOME || os.homedir() + "/.dsh"`。
- 默认值：`{model:"deepseek-chat", apiBase:"https://api.deepseek.com", concurrency:3, glossary:"",
  defaultProject:"", chatModel:"deepseek-v4-pro"}`（`chatModel` 供右侧 AI 对话面板使用，Round 2 新增）。
- 写入：同目录临时文件 + `rename` 原子替换（Windows rename 失败时退回原地写，随后清理临时文件）。
- 读取：缺文件 / JSON 损坏 / 字段非法都**回退默认值**，绝不抛错；非法字段单独归一化（concurrency 夹取 1..8）。
- `saveSettings` 校验：model / chatModel 1..80 字符且形如 `deepseek-chat` / `deepseek-v4-pro`；apiBase 必须是 http(s) URL；
  concurrency 必须 1..8 整数；glossary ≤ 20000 字符；apiKey 不含空白。错误码 `BAD_SETTINGS`，消息为中文。
- `apiKey` 可写入该文件作为兜底来源（UI 设置框可选），但 `getSettings()` 只回 `hasApiKey/keySource`。

### 2.2 API Key 解析顺序（`resolveApiKeyInfo()`）

1. `process.env.DEEPSEEK_API_KEY` → `source: "env"`；
2. Windows 用户环境：`reg query HKCU\Environment /v DEEPSEEK_API_KEY`
   （`execFile('reg', [...], {windowsHide:true, encoding:'buffer'})`，UTF-8/UTF-8 BOM/UTF-16LE 输出都能解码）→ `source: "windows-user-env"`；
   **DSH 宿主进程不会继承用户后设的环境变量，实际运行必须走这条**；
3. `settings.json` 的 `apiKey` → `source: "settings"`；
4. 都没有 → `{key:null, source:"none"}`。

解析结果（含否定结果）缓存 **60 秒**，避免设置对话框轮询时反复 `reg` 子进程；`saveSettings` 写入文件后清空缓存。
`keySource` 取值：`env | windows-user-env | settings | none`。

> 安全：key 只在本模块内传给 Authorization 头；日志、错误消息、RPC 返回值均不含 key。
> 测试（`tools/test-translate.mjs`）通过 `settings.__setRegistryProbe()` 注入，不会真的查询注册表。

---

## 3. 翻译提示词设计

### 3.1 段落批处理（全文/本节翻译）

系统提示词（`SYSTEM_PROMPT`）由四部分组成：

1. **角色**：控制科学与工程领域学术翻译引擎，要求术语准确、书面、简洁，符合中文控制类期刊表述。
2. **术语表**：50 条英→中对照（见 §3.3），要求优先采用；未列术语使用控制领域标准译名。
3. **硬性规则**（核心）：
   - 逐句一一对应：每个输入句恰好一条译文，不合并、不拆分、不遗漏、不增加；
   - 占位符 `⟦M0⟧ ⟦R0⟧ ⟦C0⟧ ⟦I0⟧` **原样保留**（数量与位置对应，不翻译/不改写/不增删/不加空格）；
   - LaTeX 命令、数学表达式、缩写与编号保持原样（`$...$`、`\cite{}`、`\ref{}`、`H∞`、`MPC`、`LMI`、`eq. (3)`、`[12]` 等）；
   - 只输出 JSON、无解释、无代码块；中文全角标点；术语全文一致。
4. **输出格式**：`{"sentences":[{"i":0,"zh":"..."},...]}`，`i` 从 0 连续编号。

用户消息格式：可选的「段落上下文（仅供理解，不要翻译）」+ 编号输入句子 `[0] ...` + 明确要求
「必须恰好 N 条」。`i` 的序号即批内顺序，客户端只需按 `unitId` 回填。

划词翻译使用独立的短提示词 `SELECTION_SYSTEM_PROMPT`：只返回译文本身，保留 LaTeX/占位符/缩写，
并点名常用术语；上下文最多 2000 字符、原文最多 4000 字符。

Round 2（ROUND2 §F）划词源改为来自文档模型的 `sentence.text`，因此提示词增加两条显式硬规则：
① `⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧` 等占位符必须**原样保留**（数量与位置对应，不翻译/改写/增删/加空格）；
② `$...$`、`\(...\)`、`\underline{...}`、`\cite{}`、`\ref{}` 等 LaTeX 命令与公式内容整体保持原样。
客户端用 `PR.buildZhRuns(block, sentence, zh)` 把译文占位符还原成含 KaTeX 的 Inline runs。
响应解析保持宽容：引号、```json 围栏、`{"zh":...}` / `{"translation":...}` / `{"sentences":[{"zh":...}]}`
都会抽出纯译文，剩余异常直接报 `EMPTY_TRANSLATION`。

### 3.2 占位符对齐规则

`Sentence.text` 中的 `⟦M0⟧/⟦R0⟧/⟦C0⟧/⟦I0⟧` 是 math/ref/cite/img 的占位符（见 CONTRACT §3）。
译文校验阶段会比对源句与译句的占位符集合与计数；缺失或新增占位符视为格式失败，走一次纠正重试。
这样客户端可以按占位符在 `zh` 中的出现顺序重建 `zhRuns`，实现逐句悬停对齐。

### 3.3 术语表（50 条，代码常量 `GLOSSARY`）

模型预测控制、状态空间、Lyapunov、反步法、滑模、观测器、可达集、鲁棒控制、H∞、闭环、开环、
反馈线性化、采样数据、收敛性、稳定性、渐近、自适应控制、最优控制、非线性系统、线性矩阵不等式、
状态反馈、输出反馈、扰动抑制、不确定性、时滞、事件触发、输入-状态稳定性、不变集、终端集、
代价函数、约束、可行性、跟踪误差、轨迹跟踪、多智能体系统、一致性、切换系统、初始条件、稳态、
暂态响应、调节时间、超调、可控性、可观测性、Kalman 滤波、Riccati 方程、扩张状态观测器、
自抗扰控制、网络化控制系统、容错控制。

`settings.glossary` 非空时以「用户附加术语表（优先采用）」追加到系统提示词，用于论文项目自定义译名。

---

## 4. 缓存

### 4.1 持久化缓存（整篇/整节）

- 路径：`<projectRoot>/.paperthink/translation-cache.json`。
- 键：`sha256(`${PROMPT_VERSION}|${model}|${saltTag}|${text}`)`，64 位小写十六进制；`PROMPT_VERSION = "paperread-zh-v1"`
  （**Round 2 未改动**，用户已有翻译缓存继续命中）。`saltTag` = `sha256(settings.glossary)` 的前 16 位十六进制，
  未设置自定义术语表时为空串（键里保留一个空 salt 槽位）。
- 值：`{ zh, at }`；文件形状 `{v:1, promptVersion, updatedAt, entries:{hash:{zh, at}}}`。
- 行为：`translateStart` 先查缓存，命中的单元同步填入 results（并计入 `cached`），**不产生 API 请求**；
  每个段落请求成功后把新译文合并写回（写前重新读盘合并，避免同工程并发任务互相覆盖；原子替换）。
  缓存文件损坏/缺失时按空缓存处理并重写；条目超过 20000 时按 `at` 淘汰最旧。
- 提示词版本、模型名、自定义术语表都会参与键：升级提示词、切换模型或修改 glossary 后旧译文不再命中，
  而是自动重译（`chatModel` 属于对话面板，不影响翻译缓存）。

### 4.2 划词翻译内存 LRU

模块级 `Map`，上限 200 条，键为 `sha256("sel|model|context|text")`；命中时刷新为新近使用，超出上限淘汰最旧。
不落盘（重启 DSH 后失效），避免把零散选中文本写入磁盘。

---

## 5. 并发、超时、重试与取消

- **分批**：客户端传入 `units:[{unitId,text,paragraphText?}]`，host 按 `unitId` 最后一个 `:` 前的段落
  blockId 分组，一段内的句子合并为一次 API 请求（可用 `params.paragraphTexts: {blockId: text}` 或
  `unit.paragraphText` 提供上下文）。单请求上限 24 句 / 7000 字符，超长段落自动拆分。
- **并发**：每个任务最多 `settings.concurrency`（1..8，默认 3）个并行请求，共享同一任务队列。
- **超时**：每次 HTTP 请求 60s（划词 30s），通过 `AbortController` 中止；超时可重试。
- **重试**：429 / 5xx / 网络错误 / 超时 / 空内容最多重试 **3 次**，指数退避 + 抖动
  （基础 600ms，`600 * 2^attempt * [0.6, 1.4)`）；401/403/400/4xx 不重试。最终错误消息附带「已自动重试 3 次」。
- **取消**：`translateCancel` 立即置 `cancelled`、abort 在途请求；已完成的 results 保留，`done` 停在已处理数。
- **任务 GC**：模块内 `Map` 保存任务，空闲超过 **10 分钟**（`updatedAt`，poll/进度会刷新）在下次
  `translateStart`/定时器扫描时清理并 abort，防止内存泄漏。定时器 `unref()`，不阻塞进程退出。
- **错误消息**（中文，客户端可直接展示）：
  - 未配置 key：`未配置 DeepSeek API Key：请设置用户环境变量 DEEPSEEK_API_KEY 后重启 DSH，或在设置对话框中填写 API Key。`
  - 401/403：`DeepSeek API Key 无效或没有权限（HTTP 401），请检查 DEEPSEEK_API_KEY 设置。`
  - 429：`DeepSeek API 请求过于频繁（HTTP 429），请稍后重试。（已自动重试 3 次）`
  - 超时：`翻译请求超时（60 秒），请检查网络或稍后重试。`
  - 网络：`无法连接 DeepSeek API：<原因>`
  - 任务不存在/过期：`翻译任务不存在或已过期，请重新发起翻译。`（`JOB_NOT_FOUND`）

---

## 6. JSON 提取、校验与降级

模型输出按以下顺序解析（`extractJson`）：

1. 直接 `JSON.parse`；
2. 提取 ```json / ``` 围栏内容再解析；
3. 在任意前后缀文字中扫描第一个括号平衡的 `{...}` 或 `[...]`（正确处理字符串内的括号与转义引号）。

校验（`validateBatchPayload`）：

1. 句子数组长度必须等于本批输入句数（支持显式 `i` 的 0 基/1 基编号，也支持纯顺序数组）；
2. 每条 `zh` 非空；
3. 每条译文的占位符集合/计数与源句完全一致。

不通过时：

1. **纠正重试一次**：把上一次回复作为 assistant 消息，追加一条「必须恰好 N 条、只输出 JSON、
   保留占位符」的纠正指令；
2. 仍不通过则**启发式降级**：若模型把整段译成一段（或返回条数不符），按中文标点 `。！？；` 切分并
   按顺序对齐到本批句子；缺失的句子留空。降级结果**不写入缓存**，并对每个受影响单元写入
   `errors: [{unitId, message: "AI 返回格式异常，已按标点近似切分对齐…"}]`；
3. 完全无法解析（无 JSON 且无标点可切分）→ 记录「无法解析为逐句译文（已重试一次）」错误；
   若整批失败且无任何成功结果，任务 `state = "error"`，否则 `state = "done"`（部分成功）。

---

## 7. 成本估算

DeepSeek `deepseek-chat`（OpenAI 兼容接口，`POST {apiBase}/chat/completions`）按 token 计费：

- 每段落一次请求；系统提示词约 1.2k tokens（含 50 条术语表），用户消息约等于段落英文 token 数；
  输出为中文，约 `1.2–1.5 × 英文词数` 个汉字（通常远小于 8192 `max_tokens` 上限）。
- 一篇 6000 词的英文论文（≈8000 English tokens、300–400 句、约 80–120 段）估算：
  输入 ≈ `120 × (1200 + 100) ≈ 15.6 万 tokens`，输出 ≈ `1–1.5 万 tokens`；
  按公开价格（输入约 ¥2/百万 tokens、命中上下文缓存更低；输出约 ¥8/百万 tokens）估算，
  **整篇一次翻译成本约为人民币 ¥0.2–0.6**；重复翻译同一工程命中本地缓存为 0。
- 降低成本的措施：
  - 本地 `.paperthink/translation-cache.json` 永久复用，按 `promptVersion|model|salt|text` 粒度命中；
  - 纯占位符/无英文句子直接跳过，不发请求；
  - 系统提示词是稳定前缀，DeepSeek 的上下文缓存（context caching）可命中前缀，输入成本进一步下降；
  - 重试仅针对 429/5xx/网络/超时，格式错误最多多一次纠正请求；
  - 划词翻译有 200 条内存 LRU，重复查词 0 成本。
- **失败不扣预算**：未配置 key、任务取消、参数校验失败都不会发出请求。

---

## 8. 测试

```powershell
node paperread-plugin/tools/test-translate.mjs   # 翻译/设置/key/单词词典（50 项）
node paperread-plugin/tools/test-chat.mjs        # Round 2 AI 对话 host（24 项）
```

完全离线（mock `fetch`、注入 registry probe，对话测试不需要真实 key、不产生付费请求），覆盖：

- settings 默认值/原子保存/合并/损坏容忍/校验；DSH_HOME 覆盖；`chatModel` 默认值与独立 roundtrip；
- key 解析三级优先级、60s 缓存（含否定缓存与 TTL 注入）、masked 输出不含 key、reg.exe UTF-8/UTF-16 解码；
- JSON 提取边界（围栏、前后缀、嵌套括号、字符串内括号、转义引号、数组根、坏 JSON）；
- 提示词含 16 个必需术语 + 40+ 术语表 + 占位符/JSON 规则；划词提示词含占位符/LaTeX 原样保留规则；
- 任务生命周期：立即返回、按段分批（一段一请求）、轮询完成、持久化缓存写入、二次运行 0 请求；
- `since` 增量不重叠、并发上限、取消 abort、无 key 报错、全缓存无 key 完成、缓存损坏容忍、10 分钟 GC；
- 429 重试成功、5xx 恰好 3 次重试、401 不重试、数量不符纠正重试、过度合并启发式降级、乱文本不崩溃；
- 划词翻译缓存/引号 + JSON/围栏容错/无 key 报错/200 条 LRU 淘汰；glossary salt 修改后自动重译；
- **单词词典（Round 3）**：正常 JSON、```json 代码块、缺字段默认值、额外键/字符串释义容错、
  非法单词 `DICT_BAD_WORD`、无 key `CHAT_NO_KEY`、`model|word` 大小写不敏感缓存命中（第二次 0 请求）、
  context 进入提示词并截断、15s 超时 `DICT_TIMEOUT`、HTTP 401/500 与网络错误中文映射、坏输出
  `DICT_PARSE_FAILED`、模型不可用时回退 `settings.chatModel`、AbortSignal 取消、500 条 LRU 上限与淘汰；
- getSettings/saveSettings 形状（含 `chatModel`）、自定义术语注入系统提示词、translateStart/Poll 参数校验；
- **chat.js**：`chatConfig` 无 key 形状、模型过滤/标签、默认模型选择（自定义 > 最新 v4.x > 首个）、
  10 min 缓存与失败缓存；`buildChatMessages` 上下文（标题/大纲/小节/选中片段/行号/块 ID）与截断、
  历史裁剪（≤12 条、单条 4000 字符、丢弃 system role）、model 覆盖、空消息报错；
  `streamChat` 在任意字节边界（含 CJK 多字节被切开）解析 SSE、增量拼接、`[DONE]`/无 `[DONE]` 的 done 帧、
  注释/坏行容忍、HTTP 401/`CHAT_API_ERROR`/无 key/abort 错误；`chat()` 非流式 content/model/usage 与 5xx/空内容。

**真实 API 冒烟**（2026-11-03 手动执行一次，已通过）：key 从 `windows-user-env` 解析（长度 35），
2 句 1 段请求约 1.1s 返回，占位符 `⟦M0⟧` 保留、术语正确（模型预测控制/闭环/渐近稳定/观测器/收敛），
二次运行 `cached:2` 且无网络请求。Round 2 用真实 key 调用 `chatConfig()` 验证 `GET /models`
（仅报告 models/defaultModel/hasApiKey/keySource，不打印 key、不发起对话补全），结果见 §10.8。

---

## 9. 已知限制

1. **无 `zhRuns` 重建**：按本任务约定 poll 只返回 `{unitId, zh}`，客户端负责按占位符重建 runs；若契约要求
   host 侧下发 `zhRuns`，需要 Lead 统一后另行实现。
2. **结果顺序 = 完成顺序**：任务按批次完成先后 push results（缓存命中先于网络结果），客户端必须按
   `unitId` 映射回文档，不能依赖数组顺序。
3. 划词翻译缓存为进程内内存，重启即失效；不写入工程目录。
4. API Key 的注册表读取仅实现 Windows；其他平台只支持 env / settings.json。
5. 翻译任务不实现流式输出（`stream:false`）；长任务通过 `translatePoll` 增量轮询体验已够用。
   （对话面板 `chat.js` 是流式的，见 §10。）
6. 批量降级（启发式切分）结果质量有限，会标记 error 且不写缓存，建议客户端提示用户对该段重新翻译。
7. `max_tokens` 按字符数估算（`1.8×chars+512`，夹取 1024..8192）；极端公式密集段落若被截断，
   会表现为 JSON 解析失败 → 纠正重试，最终降级并报错。
8. **对话面板不持久化**：聊天历史只保存在客户端内存（按 project+relPath 分桶），host 不落盘、不提供历史 RPC；
   切换文档即清空提示由客户端负责。
9. 对话上下文的 token 预算固定（历史 ≤12 条 × 4000 字符 + 上下文 ≈ 3000/6000/1500 字符），未做动态压缩；
   超长论文段落只取截断后的前 N 字符。
10. 模型发现是尽力而为：`GET /models` 失败时返回空列表（1 分钟内不重试），客户端回退用
    `settings.chatModel`；模型能力/价格差异未在 host 侧区分。
11. 对话不实现 function calling / 工具调用 / 联网；回答仅基于给定上下文与模型参数知识。

---

## 10. Round 2：右侧 AI 对话面板 host（chat.js）

### 10.1 模型发现与默认选择（`chatConfig()`）

- `GET {apiBase}/models`，`Authorization: Bearer <resolved key>`，15s 超时；响应兼容
  `{data:[{id,...}]}` / `{models:[...]}` / 纯数组，条目可为字符串或 `{id|name}`。
- 过滤：只保留 id 含 `deepseek` 且不含 `embed/embedding/rerank/whisper/tts/image` 的 chat 模型；
  label 自动美化（`deepseek-v4-pro` → `DeepSeek V4 Pro`），id 原样返回。
- 默认模型选择优先级：
  1. 用户在设置中自定义且可用的 `settings.chatModel`；
  2. 否则账号暴露的**最新 v4.x**（解析 `v<major>[.<minor>]`，`v4.1` > `v4-pro`；同版本 pro 优先）——
     即用户说的“V4.1 出现后自动优先”；
  3. 否则 `settings.chatModel`（默认 `deepseek-v4-pro`），再否则列表首个。
- 缓存：成功结果 10 分钟；失败结果缓存 60 秒避免反复打接口；`apiBase` 变化即失效。
- 无 key：**不发请求**，返回 `{models:[], defaultModel: settings.chatModel, hasApiKey:false, keySource:'none'}`。
- key 复用 `settings.resolveApiKeyInfo()`（env → Windows 用户环境 → settings.json，60s 缓存）；永不返回 key。

### 10.2 提示词与上下文（`buildChatMessages()`）

系统提示词固定为“PaperThink AI 阅读助手”：中文回答、公式用 `$...$/$$...$$`、只依据论文上下文、
引用编号必须与上下文一致不得编造、解释选中片段时紧扣片段、上下文缺失要明说、回答简洁有条理。

上下文块（追加在同一条 system 消息中）按可用性拼装，全部截断：

| 字段 | 来源 | 截断 |
| --- | --- | --- |
| 论文标题 | `context.title` | 300 字符 |
| 当前文档 | `context.relPath` | 300 字符 |
| 章节大纲 | `context.outline`（字符串或 `{level,number,title}[]`） | 1500 字符 |
| 当前聚焦小节 | `context.sectionPath`（数组或字符串） | 600 字符 |
| 小节内容节选 | `context.sectionText` | 6000 字符 |
| 选中片段 | `context.selection` | 3000 字符 |
| 选中位置 | `context.selectionMeta`：`sectionPath` / `line` / `blockIds`（≤20 个） | 各自截断 |

历史消息：只接受 `user` / `assistant` 两种 role（浏览器传来的 system/tool 一律丢弃），空内容丢弃，
每条截断 4000 字符，只保留最近 **12 条**；最后一条通常是本轮用户消息。模型名可用 `params.model` 覆盖，
非法模型名回退 `settings.chatModel`；空历史报 `CHAT_BAD_INPUT`。

### 10.3 流式协议桥接（`streamChat()`）

- Host 调 `POST {apiBase}/chat/completions`：`{model, messages, stream:true, temperature:0.3, max_tokens:2048}`。
- 解析 OpenAI 兼容 SSE：按行累积 `data:` 负载（多行 data 用 `\n` 连接），空行分派事件；
  忽略 `:` 注释/keep-alive 与 `event:/id:/retry:` 行；坏 JSON 行跳过；`[DONE]` 结束。
- async generator yield 给 rpc.js 的事件：
  - `{type:'delta', text}`：`choices[0].delta.content`（也兼容 `message.content` / 顶层 `content` 的代理实现）；
  - `{type:'done', model, usage}`：`[DONE]`（或流正常结束但没有 `[DONE]` 时兜底）发一次；usage 取任意 chunk
    上的 `usage` 字段，没有则 `null`；
  - 错误直接 throw（rpc.js 转成 `{type:'error', message, code}` NDJSON 帧）。
- SSE 解码用 `TextDecoder(..., {stream:true})`，天然支持 chunk 边界切开多字节 UTF-8（测试覆盖），
  也兼容 `response.body` 缺失时退回 `response.text()` 的实现。
- 超时：整次请求 180s（`AbortController`，可注入）；用户点“停止”/浏览器断开时 rpc.js abort → 抛
  `CHAT_ABORTED`（中文“对话已取消。”）。
- 非流式 `chat()`：`stream:false`，返回 `{content, model, usage}`，供非流式 RPC 与降级使用。

### 10.4 错误策略

| 情况 | code | 消息（中文） |
| --- | --- | --- |
| 无 API Key | `CHAT_NO_KEY` | 未配置 DeepSeek API Key：请设置用户环境变量 DEEPSEEK_API_KEY 后重启 DSH，或在设置对话框中填写 API Key。 |
| 401/403 | `CHAT_HTTP_401/403` | DeepSeek API Key 无效或没有权限（HTTP 401）… |
| 429 | `CHAT_HTTP_429` | DeepSeek 对话请求过于频繁（HTTP 429），请稍后重试。 |
| 5xx | `CHAT_HTTP_5xx` | DeepSeek 服务暂时不可用（HTTP 503），请稍后重试。 |
| 其他 4xx | `CHAT_HTTP_<status>` | DeepSeek API 拒绝了对话请求（HTTP 400）：<响应片段> |
| 超时 | `CHAT_TIMEOUT` | 对话请求超时（180 秒），请稍后重试。 |
| 取消 | `CHAT_ABORTED` | 对话已取消。 |
| 网络 | `CHAT_NETWORK` | 无法连接 DeepSeek API：<原因> |
| 流中错误帧 | `CHAT_API_ERROR` | DeepSeek 返回错误：<message> |
| 空回复 | `CHAT_EMPTY` | AI 返回了空内容，请重试。 |

### 10.5 成本与并发

- 对话按消息 token 计费（输入含约 200 字系统提示 + 上下文块 + 历史；输出 ≤ `max_tokens=2048`）。
  一次提问通常在几秒内完成、成本远低于整篇翻译；`temperature=0.3` 控制发挥空间。
- 未订阅式后台任务：只在该次 HTTP 请求内消耗；客户端停止/断开立即 abort，不会继续计费。
- 模型列表 `GET /models` 免费且 10 分钟缓存，不产生对话费用。

### 10.6 测试

`tools/test-chat.mjs`（24 项，全离线）：mock `fetch`/ReadableStream，验证模型发现与默认选择/缓存/失败容忍、
上下文与历史裁剪、SSE 跨字节边界增量、`[DONE]` 与无 `[DONE]`、HTTP/流内/无 key/abort 错误、非流式路径。
不调用真实 API、不需要真实 key。

### 10.7 与 rpc.js / 客户端的接口约定

- RPC：`chatConfig()` 无参数；`chat(params)` 参数 `{model?, messages:[{role,content}], context:{...}}` 返回
  `{content, model, usage}`；流式走 `POST /paperread/chat`（JSON body 同上，`stream` 默认 true），
  rpc.js 负责 NDJSON 帧与鉴权，host 不直接写 HTTP。
- 客户端 85-chat：模型下拉用 `chatConfig().models`（`defaultModel` 预选），消息列表保存纯文本，
  回答结束后调 `renderMath` 把 `$...$/$$...$$` 转 KaTeX；选中片段的 `selection`/`selectionMeta` 由阅读区传入。
  历史由客户端保存并随请求发送（host 无状态、不落盘）。

### 10.8 真实 key 验证（2026-11-03）

`node -e "import('./paperread-plugin/lib/host/chat.js').then(m=>m.chatConfig()).then(c=>console.log(JSON.stringify(c)))"`
实测（仅 GET /models，无付费补全，不打印 key）：`hasApiKey:true`、`keySource:"windows-user-env"`、
`models:["deepseek-flash","deepseek-v4-pro"]`、`defaultModel:"deepseek-v4-pro"`。

---

## 11. Round 3：单词词典 RPC（translate.js `lookupWord`）

### 11.1 用途与接口

阅读区划词弹窗在选中**单个英文单词**时（客户端判断 `/^[A-Za-z][A-Za-z'’-]{1,40}$/`）调用
`lookupWord({word, context?})`，展示词典式内容（音标/词性/中文释义/领域说明），不显示缓存命中、
耗时等附加信息；查询失败时客户端回退普通句子翻译。

```
lookupWord({ word:string, context?:string, signal?:AbortSignal }) ->
  { word, phonetic:string|null, partOfSpeech:string|null,
    meanings:[{pos:string, zh:string}], domainNote:string, cached:boolean }
```

- `word`：去掉首尾空白，长度 1–64，只允许英文字母/连字符/撇号（首字符必须是字母），
  否则抛 `DICT_BAD_WORD`（中文消息）。
- `context`：可选，选词所在句子，截断 500 字符后放入提示词用于消歧；**不参与缓存键**。
- `signal`：可选，abort 时抛 `DICT_CANCELLED`。
- 无可用 key → `CHAT_NO_KEY`（与 chat/translate 相同的引导消息）；整个函数绝不抛原始 fetch 错误。
- `rpc.js`（Lead）新增 `lookupWord` handler 转发；客户端不感知 host 结构。

### 11.2 提示词

系统提示词 `DICT_SYSTEM_PROMPT`：面向控制科学与工程 / 自动化 / 数学论文阅读的英汉词典，
只输出一个 JSON 对象：

```json
{"phonetic":"/IPA 音标/","partOfSpeech":"n. / v. / adj. …",
 "meanings":[{"pos":"n.","zh":"中文释义"}],"domainNote":"领域用法说明或空字符串"}
```

规则：IPA 无法确定输出 `null`；`partOfSpeech` 为最常见词性缩写；`meanings` 1–3 条中文释义
（专业含义优先、按常用度排序、每条 ≤20 字）；`domainNote` 仅在控制/自动化/数学/论文写作有固定
专业译法时给出 1 句说明（如 plant→被控对象、observer→观测器、backstepping→反步法），否则空串；
结合 context 消歧但不得翻译整句；不要 Markdown 代码块或任何解释文字。

### 11.3 模型选择、超时与容错

- **模型**：优先 `deepseek-flash`（低延迟）；若返回模型类错误（HTTP 400/404/422 或消息含 model），
  自动回退 `settings.chatModel`（默认 `deepseek-v4-pro`）重试一次。字典请求不做 429/5xx 重试
  （`maxRetries:0`，交互弹窗应快速失败），失败由客户端回退普通翻译。
- **超时**：单次请求 **15s**（`dictTimeoutMs`，测试可注入），超时映射 `DICT_TIMEOUT`。
- **请求**：`POST {apiBase}/chat/completions`，`stream:false`、`temperature:0.2`、`max_tokens:700`。
- **解析**：复用 `extractJson`（纯 JSON / ```json 围栏 / 前后缀文字 / 括号平衡），并容忍
  `entry|result|data` 包装、`ipa|pronunciation`、`pos|part_of_speech`、`meanings|definitions|senses`、
  `domainNote|domain_note|note`、字符串形式的释义；缺字段给默认值
  （`phonetic:null, partOfSpeech:null, meanings:[], domainNote:''`）；完全不是 JSON → `DICT_PARSE_FAILED`。

### 11.4 缓存

模块内 LRU `Map`，上限 **500** 条，键 `model|word.toLowerCase()`；命中时刷新最近使用并返回
`{..., cached:true}`（不做网络请求，即使 key 之后不可用）。缓存按产生结果的实际模型分 key，
查找时同时检查 `deepseek-flash` 与 `settings.chatModel` 两个键。`__resetForTests()` 会清空；
`__dictCacheSize()` 供测试断言上限。**context 不进缓存键**：同一单词不同句子的查询会复用首条结果
（词义歧义较小时可接受；需要更细粒度可后续把 context 哈希加进键）。

### 11.5 错误码（全部中文消息）

| 情况 | code |
| --- | --- |
| 空/非法单词 | `DICT_BAD_WORD` |
| 无 API Key | `CHAT_NO_KEY` |
| 15s 超时 | `DICT_TIMEOUT` |
| HTTP 401/403/429/5xx/其他 | `DICT_HTTP_<status>`（沿用中文 HTTP 文案） |
| 网络不可达 | `DICT_NETWORK` |
| 模型输出无法解析 | `DICT_PARSE_FAILED` |
| 客户端 abort | `DICT_CANCELLED` |
| 其他内部失败 | `DICT_FAILED` |

### 11.6 测试与限制

`test-translate.mjs` 新增 14 项离线用例（见 §8，共 50 项），mock fetch、不产生付费请求。
限制：词典依赖模型知识，IPA/释义可能有个别误差（客户端始终可回退句子翻译）；context 不参与
缓存键；不落盘（重启失效）；不查询本地词库/不联网词典；`deepseek-flash` 不可用时回退 chatModel，
两者都不可用时返回错误。
