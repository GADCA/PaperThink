/**
 * PaperThink — client-features i18n dictionary + shared feature runtime.
 *
 * This is the first file of the client-features group (05 sorts before 80..84). It only
 * *defines* shared state on PR — no timers, listeners or DOM access at load time (apart
 * from reading the feature-private prefs from localStorage).
 *
 * Extension contract followed here (frozen in src/client/40-layout.js):
 *   PR.features[id] = { id, order?, toolbar(fctx), toolbarRight(fctx), belowToolbar(fctx),
 *                       sidebarPanel(fctx), rightPanel(fctx), rightPanelWidth?, overlays(fctx),
 *                       init(app), hooks:{...} }
 *   fctx = { state, actions, t, api, PR, store, app }
 * PR.fx.state()/actions() also tolerate a bare store snapshot as first argument.
 *
 * Round 2 additions: diff accepted-view pref (hideDeleted), selection-context tracking for the
 * AI chat panel (PR.fx.lastSelection), and the i18n keys for 85-chat.js.
 * Round 3 additions: em-based UI sizing for every feature surface (follows client-reader's
 * --pr-ui-font-size), minimal selection popup + word-dictionary styles, chat math
 * baseline/no-scrollbar styling, settings font-stepper styles, and removal of all amber
 * decoration (diff colours stay owned by client-reader 70-styles).
 * Round 4 additions: VS Code Codex/Copilot-style AI chat panel — sticky header (新对话/关闭
 * icon buttons), compact empty state with suggestion pills, article-style markdown answers,
 * right-aligned user bubbles, time dividers, 已处理 N 秒 / 正在响应… status rows, and the
 * rounded composer (auto-grow textarea, model dropdown, circular send/stop button).
 *
 * Shared helpers exposed on PR (used by 80-selection/81-annotations/82-translation/
 * 83-diff/84-settings/85-chat):
 *   PR.tf(key, params)                     localized feature string
 *   PR.fx.state(fctx) / PR.fx.actions(fctx) normalized render context
 *   PR.fx.act / PR.fx.has / PR.fx.actAny   call App actions defensively (never throw)
 *   PR.fx.prefs / setPref / usePrefs       preference access + persistence fallback
 *   PR.fx.zhMapOf / annotationsOf / diffOf tolerant reads of App state slices
 *   PR.fx.model.*                          document model helpers (blocks / sections / text)
 *   PR.fx.dom.*                            find / scroll / highlight reader DOM nodes
 *   PR.fx.ui.*                             PR component primitives with plain-h() fallbacks
 *   PR.fx.Boundary / PR.fx.guard           per-slot error boundary (reports render-error)
 *   PR.fx.css                              feature CSS (rendered by 80-selection's overlay)
 *   PR.fx.registerFeature(id, spec)        fill PR.features
 */
(function () {
  'use strict';

  /* ================================================================
   * 1. Dictionaries (zh is the primary UI language, en is the fallback)
   * ================================================================ */

  var ZH = {
    // --- translation controller -------------------------------------------------
    'fx.translateFull': '翻译全文',
    'fx.translateSection': '翻译本节',
    'fx.translateReturnToReading': '切回阅读模式后可开始翻译。',
    'fx.cancelTranslate': '取消翻译',
    'fx.translateProgress': '翻译进度',
    'fx.translating': '翻译中…',
    'fx.translateDone': '翻译完成',
    'fx.translateIncomplete': '部分句子待重试',
    'fx.translateCancelled': '翻译已取消',
    'fx.translateFailed': '翻译失败',
    'fx.translateErrors': '{n} 句失败',
    'fx.translateRetryFailed': '点击重试翻译失败的 {n} 句',
    'fx.translateRetryingFailed': '正在重试 {n} 句失败翻译…',
    'fx.translateClickRetry': '点击重试翻译',
    'fx.cacheHits': '{n} 条命中缓存',
    'fx.cacheHitsShort': '缓存 {n}',
    'fx.showZh': '中英对照',
    'fx.showZhTip': '在英文段落下显示中文译文',
    'fx.sentenceHover': '逐句对照',
    'fx.sentenceHoverTip': '悬停英文句子时高亮对应中文（配合中英对照）',
    'fx.sentenceEnabled': '逐句对照已开启：悬停中/英句子会联动高亮',
    'fx.sentenceDisabled': '逐句对照已关闭：悬停不再联动高亮',
    'fx.selectionTranslate': '划词翻译',
    'fx.selectionTranslateTip': '选中正文英文句子，弹出中文翻译',
    'fx.autoTranslate': '自动翻译',
    'fx.autoTranslateTip': '打开论文后自动翻译全文（有缓存时很快）',
    'fx.chineseTranslationOff': '已识别为中文论文。当前论文的翻译功能已关闭。',
    'fx.chineseSentenceDisplay': '逐句显示',
    'fx.chineseSentenceDisplayTip': '将原文按句显示，便于定位和批注',
    'fx.manuscriptOriginal': '中文',
    'fx.manuscriptTarget': '批注原文（可选中文字向 AI 提问）',
    'fx.manuscriptRevised': '修改后正文（可选中文字向 AI 提问）',
    'fx.manuscriptCompare': '原文与改稿对比',
    'fx.noActiveSection': '当前没有可见章节',
    'fx.nothingToTranslate': '没有可翻译的句子',
    'fx.translateUnavailable': '翻译服务不可用',
    'fx.retranslate': '重新翻译',
    'fx.translateStarted': '已开始翻译：{scope}',
    'fx.scopeAll': '全文 {n} 句',
    'fx.scopeSection': '本节 {n} 句',
    'fx.unitsCount': '{n} 句',
    'fx.emptyZh': '（暂无译文）',
    'fx.translateNeedsDoc': '请先打开论文工程',
    'fx.translateNoKey': '请到设置的「模型设置 → 模型配置」中配置所选服务的 API Key。',
    'fx.translateModuleMissing': '翻译模块未就绪，请刷新页面后重试。',
    'fx.translateHttp': '翻译服务返回错误：{message}',
    'fx.translatePartial': '已完成 {done}/{total}，{failed} 句失败',
    'fx.translateJobIdle': '尚未开始翻译',
    'fx.translateCancelFailed': '取消失败：{message}',
    'fx.translateFailedRetryHint': '可稍后点击“翻译全文”重试，已完成的句子会从缓存直接命中。',
    'fx.zhOn': '译文',
    'fx.zhOff': '已隐藏译文',
    'fx.toggleOn': '开',
    'fx.toggleOff': '关',
    'fx.autoTranslateRan': '已自动开始翻译',
    // --- selection translate ---------------------------------------------------
    'fx.selectionTitle': '划词翻译',
    'fx.selectionLoading': '翻译中…',
    'fx.selectionFailed': '划词翻译失败：{message}',
    'fx.selectionTooShort': '请选择至少 2 个英文字符',
    'fx.selectionNotEnglish': '选中内容不是英文句子',
    'fx.selectionContext': '上下文',
    'fx.selectionAnnotate': '标注选中',
    'fx.selectionCached': '缓存命中',
    'fx.selectionHint': '选中英文句子即可查看中文翻译',
    'fx.selectionClose': '关闭',
    'fx.selectionOutside': '请在正文区域选择英文内容',
    'fx.selectionDomainHint': '控制科学与工程 · 术语优先',
    // --- annotations ------------------------------------------------------------
    'fx.annotationBadge': '标注 {n}',
    'fx.annotationNoActive': '没有进行中的标注。',
    'fx.annotationPanel': '标注',
    'fx.annotationPanelTitle': '标注列表',
    'fx.annotationEmpty': '还没有标注。选中正文段落，或使用段落右侧的标注按钮添加。',
    'fx.annotationEmptyHint': '选中英文句子后点击“标注选中”，或点击段落右侧的标注按钮。',
    'fx.annotationEditorTitle': '添加标注',
    'fx.annotationEditTitle': '编辑标注',
    'fx.annotationNote': '问题 / 想法',
    'fx.annotationNotePh': '记录你不理解或想修改的地方…',
    'fx.annotationClearNote': '清空内容',
    'fx.annotationClearNoteTip': '清空当前「问题 / 想法」',
    'fx.annotationPaneEn': '英文',
    'fx.annotationPaneZh': '中文译文',
    'fx.annotationSuggestion': '修改建议',
    'fx.annotationSuggestionPh': '建议改写的英文表述（可选）…',
    'fx.annotationQuote': '选中原文',
    'fx.annotationSection': '章节',
    'fx.annotationLine': '行号',
    'fx.annotationSave': '保存',
    'fx.annotationSaving': '保存中…',
    'fx.annotationSaved': '标注已保存',
    'fx.annotationDeleted': '标注已删除',
    'fx.annotationDelete': '删除',
    'fx.annotationCancel': '取消',
    'fx.annotationDeleteConfirm': '确定删除这条标注？此操作不可撤销。',
    'fx.annotationClose': '关闭',
    'fx.annotationJump': '跳转',
    'fx.annotationEdit': '编辑',
    'fx.annotationExport': '导出修改单',
    'fx.annotationExportTitle': '导出标注修改单',
    'fx.annotationExportFormat': '导出格式',
    'fx.annotationExportMd': 'Markdown（.md）',
    'fx.annotationExportTxt': '纯文本（.txt）',
    'fx.annotationExportDo': '导出',
    'fx.annotationExporting': '导出中…',
    'fx.annotationExportPath': '已导出到',
    'fx.annotationExportPreview': '内容预览',
    'fx.annotationExportCount': '共 {n} 条标注',
    'fx.annotationExportFailed': '导出失败：{message}',
    'fx.annotationCopyPath': '复制路径',
    'fx.annotationLoadFailed': '标注加载失败：{message}',
    'fx.annotationSaveFailed': '保存失败：{message}',
    'fx.annotationDeleteFailed': '删除失败：{message}',
    'fx.annotationMissingBlock': '未能定位到选中文字所在段落',
    'fx.annotationNoProject': '请先打开论文工程',
    'fx.annotationNoQuote': '请填写原文引用',
    'fx.annotationNoteRequired': '请填写“问题 / 想法”，或至少填写“修改建议”',
    'fx.annotationPanelCount': '{n} 条',
    'fx.annotationGroupUntitled': '未归入章节',
    'fx.annotationJumpMissing': '找不到对应段落（论文可能已修改）',
    'fx.annotationUnlocated': '原文已变动，未定位',
    'fx.annotationUnlocatedHelp': '此批注保留原引用和审阅记录。可在当前正文中对目标句重新添加批注。',
    'fx.annotationTargetDeleted': '批注原文已删除',
    'fx.annotationTargetDeletedHelp': '合入时已删除这条批注的原文。可查看原文与审阅回复，或撤回此条修改。',
    'fx.annotationSavedToast': '标注已保存',
    'fx.annotationAutoSavedToast': '已自动保存修改的标注',
    'fx.annotationHint': '标注保存在工程的 .paperthink/annotations.json',
    'fx.annotationBilingualLabel': '原文与中英对照（可直接划词翻译 / 选中给 AI 提问）',
    'fx.annotationNoZhYet': '该段暂未翻译',
    'fx.annotationTranslateBlock': '翻译此段',
    'fx.annotationTranslatingBlock': '翻译中…',
    'fx.annotationEditQuoteToggle': '自定义引用摘录',
    'fx.annotationOpenChat': 'AI 对话',
    'fx.annotationOpenChatTip': '打开右侧 AI 对话，可直接结合本段或划选内容提问',
    'fx.annotationStash': '收起暂存',
    'fx.annotationStashTip': '点击空白处或此按钮可将标注收起到侧边栏，方便翻阅正文其他位置',
    'fx.annotationStashedToast': '已收起到侧边栏，点击侧边「暂存标注」或段落标记可随时恢复',
    'fx.annotationStashTabLabel': '暂存标注',
    'fx.annotationStashTabTip': '点击重新展开已收起的标注草稿',
    'fx.annotationStashJumpTip': '定位到该暂存标注所在段落',
    'fx.annotationInDocStashed': '此处有已收起的标注草稿 · 点击展开',
    'fx.annotationStashConflictTitle': '最多只能收起 1 处暂存标注',
    'fx.annotationStashConflictMsg': '当前已有 1 条暂存标注（{loc}），无法同时收起第二处。请选择如何处理原暂存：',
    'fx.annotationStashSaveOldAndStash': '保存原暂存并收起当前',
    'fx.annotationStashDiscardOldAndStash': '覆盖原暂存',
    'fx.annotationStashKeepEditing': '继续编辑当前',
    'fx.annotationUnsavedBadge': '未保存',
    'fx.annotationCloseAutoSaveTip': '关闭（如有修改将自动保存）',
    'fx.annotationSentenceTitle': '单句批注',
    'fx.annotationEquationTitle': '公式批注',
    'fx.annotationEquationEditTitle': '编辑公式批注',
    'fx.annotationEquationOriginal': '原公式',
    'fx.annotationEquationProposed': '修改后公式',
    'fx.annotationSentenceEditTitle': '编辑单句批注',
    'fx.annotationSentenceBadge': '单句',
    'fx.annotationSentenceLabel': '目标单句（可划词翻译 / 给 AI 提问）',
    'fx.annotationShowParagraphCtx': '查看所属整段上下文',
    'fx.annotationHideParagraphCtx': '收起整段上下文',
    'fx.ctxSentenceAnnotate': '单句批注',
    'fx.ctxSentenceEditAnnotate': '编辑此句批注',
    'fx.ctxParagraphAnnotate': '整段批注',
    'fx.ctxSelectionAnnotate': '批注选中内容',
    'fx.ctxAskAiSentence': '用 AI 讨论此句',
    'fx.ctxCopySentence': '复制此句',
    'fx.ctxCopySelection': '复制选中内容',
    // --- AI review reply + approval + live sync ---------------------------------
    'fx.aiCopyPrompt': '复制 AI 审阅指令',
    'fx.aiPromptShort': '复制审稿提示词',
    'fx.aiCopyPromptTip': '复制给外部 AI 的指令。点右侧箭头可为待审批注选择范例。',
    'fx.aiPromptCopied': '已复制给 AI 的审阅指令（外部 AI 修改后软件会自动同步）',
    'fx.aiPendingBadge': '待审 {n}',
    'fx.aiJumpLatestReview': '定位最新待审批的批注',
    'fx.aiNoPendingReview': '当前没有待审批的批注。',
    'fx.aiCoveredByMerge': '已随关联修改合入',
    'fx.aiCoveredByMergeHint': '已批准的关联修改移除了这句，原批注和审阅回复仍保留。',
    'fx.aiCloseUnlocatedReview': '结束这条批注',
    'fx.aiRevertFeedbackHint': '有新的修改意见时，撤销合并会恢复原文并将这条批注送回 AI 重改。',
    'fx.aiRevertRequestRevision': '撤销合并并要求重改',
    'fx.aiRevertedWithRevision': '已撤销合并，修改意见已送回 AI 重改。',
    'fx.aiStatusOpen': '待 AI 回复',
    'fx.aiStatusFollowUp': '待重改（第 {n} 轮）',
    'fx.aiStatusRepliedMod': '待审批 · 建议修改',
    'fx.aiStatusRepliedDec': '待审批 · 建议保留',
    'fx.aiStatusApplied': '✓ 已合入正文',
    'fx.aiStatusRejected': '已处理',
    'fx.aiViewModified': '修改后',
    'fx.aiViewPreviousDraft': '上一轮改稿',
    'fx.aiPreviousDraftHeader': '上一轮改稿（本轮重改的起点）',
    'fx.aiPreviousDraftDeleted': '上一轮建议删除这段内容。',
    'fx.aiViewDiff': '修改对比',
    'fx.aiViewOriginal': '显示原文',
    'fx.aiModifiedHeader': '修改后正文（可划词翻译 / 给 AI 提问）',
    'fx.aiDiffHeader': '修改对比（红删 / 绿增）',
    'fx.aiOriginalHeader': '原始正文（可划词翻译 / 给 AI 提问）',
    'fx.aiTranslatingProposed': '正在生成修改后译文…',
    'fx.aiFollowUpHint': '填写新的修改意见并保存，将送回 AI 重改。留空可继续审核当前修改。',
    'fx.aiRestorePrevious': '恢复上一版 AI 修改',
    'fx.aiRestorePreviousHint': '恢复后可继续审核和合并上一版修改。',
    'fx.aiRevisionCancelled': '已取消重改，上一版 AI 修改已恢复。',
    'fx.aiHoverApproveBtn': '点击审批',
    'fx.aiHoverViewBtn': '查看回复',
    'fx.aiHoverAppliedBtn': '查看 / 撤回',
    'fx.aiHoverFollowUpBtn': '待重改 · 编辑',
    'fx.aiCardTitle': 'AI 审阅回复',
    'fx.aiDecisionModified': 'AI 建议修改',
    'fx.aiDecisionDeclined': 'AI 建议保留原文',
    'fx.aiDecisionClarify': 'AI 需要确认',
    'fx.aiDiffLabel': 'LaTeX 修改对比（红删 / 绿增）',
    'fx.aiEditProposal': '微调修改稿',
    'fx.aiApproveBtn': '✓ 认可并合入正文',
    'fx.aiApproving': '合入中…',
    'fx.aiRejectReopenBtn': '退回重改',
    'fx.aiSourceConflict': '提案需重审',
    'fx.aiSourceConflictHint': '这份建议引用的原文无法在当前源文件中安全定位。可以保留批注和历史，按当前原文重新审阅。',
    'fx.aiEquationScopeHint': '建议应只包含一条完整公式或一组对齐公式。可保留批注和历史，重新审阅这条公式。',
    'fx.aiSourceUnlocated': '无法确认批注对应当前正文中的哪一处。请在当前正文确认目标句段，再发起审阅。',
    'fx.aiSourceRetry': '按当前原文重新审阅',
    'fx.aiSourceRetryQueued': '已保留批注和上一轮建议，等待 AI 按当前原文重审。',
    'fx.aiSourceKeep': '保留当前正文',
    'fx.aiSourceKeptToast': '已保留当前正文，并结束这条审阅。',
    'fx.aiRejectCloseBtn': '不采纳',
    'fx.aiAcceptDeclineBtn': '同意保留原文',
    'fx.aiRevertBtn': '↩ 撤回此条修改',
    'fx.aiReverting': '撤回中…',
    'fx.aiAppliedToast': '已审批并合入正文（原稿已自动备份至 .paperthink/originals/）',
    'fx.aiRevertedToast': '已撤回该条修改，正文已恢复并刷新',
    'fx.aiRejectedToast': '已标记为不采纳',
    'fx.aiReopenedToast': '已退回为待 AI 回复状态',
    'fx.aiApplyFailed': '合入正文失败：{message}',
    'fx.aiRevertFailed': '撤回修改失败：{message}',
    'fx.aiLiveNewReplies': '检测到 AI 已回复 {n} 条批注，可点击查看并打勾审批',
    'fx.aiLiveTexReloaded': '检测到论文源文件变动，已自动刷新正文',
    'fx.aiInDocRepliedMod': '✦ AI 已回复（建议修改）· 点击查看并 ✓ 审批',
    'fx.aiInDocRepliedDec': '✦ AI 已回复（建议保留原文）· 点击查看理由',
    'fx.aiInDocApplied': '✓ 已审批合入正文 · 点击查看或撤回',
    'fx.aiBackupNotice': '修改前原稿已永久留底：{path}',
    'fx.aiReviewViewBtn': '查看 / 审批',
    'fx.aiQuickApproveBtn': '✓ 采纳合入',
    'fx.aiHistoryLabel': '上一轮 AI 回复',
    'fx.finalizeBtn': '定稿清痕',
    'fx.finalizeBtnTip': '清除已合入的绿色标记，正文保持不变。合入后新增的意见默认保留。',
    'fx.finalizeProtectedTitle': '已合入 {n} 条，仍有新意见或草稿',
    'fx.finalizeProtectedDesc': '点句子继续处理。若决定保留当前正文，可勾选下方意见一起归档。',
    'fx.finalizeIncludeFeedback': '保留正文，连同这条新意见一起归档',
    'fx.finalizeStashed': '有未保存的草稿，请点上方句子继续处理。',
    'fx.finalizeTitle': '定稿清痕',
    'fx.finalizeBlockedTitle': '暂无可清理的绿色标记',
    'fx.finalizeBlockedDesc': '当前没有已合入的修改。待处理的批注会保留。',
    'fx.finalizeStatReplied': '待你审批',
    'fx.finalizeStatOpen': '待 AI 处理',
    'fx.finalizeStatFollowup': '已退回，待 AI 重改',
    'fx.finalizeStatDraft': '合入后有新意见或草稿',
    'fx.finalizeGoReview': '查看批注',
    'fx.finalizeReadyTitle': '清除 {n} 条已合入正文的绿色标记',
    'fx.finalizeReadyDesc': '正文保持不变。批注和审阅记录将归档至 .paperthink/archive/，归档后无法再从批注窗口撤销合入。',
    'fx.finalizeRetained': '保留 {n} 条批注',
    'fx.finalizeConfirmBtn': '确认清除绿色标记',
    'fx.finalizeWorking': '正在归档…',
    'fx.finalizeDoneToast': '已归档 {n} 条合入记录并清除绿色标记',
    'fx.finalizeCleanToast': '暂无可清理的绿色标记',
    'fx.finalizeFailed': '定稿清痕失败：{message}',
    'fx.manualEditBtn': '✎ 微调修改稿',
    'fx.manualEditClose': '收起微调',
    'fx.manualEditLoading': '正在读取 .tex 原文…',
    'fx.manualSentenceUnavailable': '无法唯一定位这句话的 LaTeX 原文。请刷新论文后重新选择，或收起微调后重试。',
    'fx.manualEditPlaceholder': '直接修改这句/这段的 LaTeX 正文…',
    'fx.manualEditHint': '直接修改 .tex 原文并合入正文（自动留底原稿，支持随时撤回）',
    'fx.manualEditApplyBtn': '✓ 应用微调并合入正文',
    'fx.manualEditResetBtn': '还原',
    'fx.manualEditHeader': '手动微调后预览（可划词翻译）',
    'fx.manualEditAppliedToast': '已将手动微调合入正文（原稿已留底，支持撤回）',
    // --- diff -------------------------------------------------------------------
    'fx.diffSource': '原始版本',
    'fx.diffCompareHead': '与 HEAD 比较',
    'fx.diffCommits': 'Git 历史提交',
    'fx.diffProjectFiles': '项目内 tex 文件',
    'fx.diffStart': '开始对比',
    'fx.diffBuilding': '对比中…',
    'fx.diffFailed': '对比失败：{message}',
    'fx.diffNotRepo': '当前项目不是 Git 仓库，请改选“项目内 tex 文件”作为原始版本。',
    'fx.diffSummary': '修改 {mod} 句 · 新增 {add} 句 · 删除 {del} 句',
    'fx.diffMod': '修改',
    'fx.diffAdd': '新增',
    'fx.diffDel': '删除',
    'fx.diffSections': '章节变更',
    'fx.diffDeleted': '删除的句子',
    'fx.diffDeletedCount': '{n} 句',
    'fx.diffOnlyChanges': '只显示改动段落',
    'fx.diffOnlyChangesTip': '折叠没有改动的段落，只看有变化的段落',
    'fx.diffHideDeleted': '仅看改后内容（隐藏删除）',
    'fx.diffHideDeletedTip': '隐藏删除的句子和删除词，修改句只显示改后文本（可与“只显示改动段落”叠加）',
    'fx.diffOriginalLabel': '原文件',
    'fx.diffNewLabel': '新文件（当前 main.tex）',
    'fx.diffSourceLabel': '对比基准',
    'fx.diffBranch': '分支',
    'fx.diffDirty': '工作区有未提交修改',
    'fx.diffNoCommits': '没有可用的历史提交',
    'fx.diffSelectSource': '请选择原始版本',
    'fx.diffNoChange': '与原始版本没有差异',
    'fx.diffCollapse': '折叠',
    'fx.diffExpand': '展开',
    'fx.diffJump': '定位',
    'fx.diffLoadingCommits': '正在读取 Git 历史…',
    'fx.diffLogFailed': '读取 Git 历史失败：{message}',
    'fx.diffOldFileHint': '原文件 = 所选历史版本，新文件 = 当前 main.tex（只对比论文正文文件）',
    'fx.diffHeadShort': 'HEAD（最近提交）',
    'fx.diffDirtyWarn': '工作区有未提交修改，对比结果可能包含未保存内容',
    'fx.diffSectionChip': '{title}  ~{mod} +{add} -{del}',
    'fx.diffNotBuilt': '选择原始版本后点击“开始对比”',
    'fx.diffChipJump': '点击定位到该章节',
    'fx.diffSectionRoot': '正文前',
    'fx.diffDeletedEmpty': '没有删除的句子',
    'fx.diffOldContentOnly': '只在旧版本中存在的句子',
    // --- settings ---------------------------------------------------------------
    'fx.settings': '设置',
    'fx.settingsTitle': 'PaperThink 设置',
    'updates.title': '软件更新',
    'updates.version': '当前版本 {version}',
    'updates.auto': '自动检查更新',
    'updates.autoDownload': '自动检查并更新',
    'updates.review': '查看本版更新说明',
    'updates.features': '新增功能',
    'updates.fixes': '问题修复',
    'updates.improvements': '体验优化',
    'updates.notesMissing': '暂时无法读取本版更新说明。',
    'updates.autoDetail': '后台下载更新，返回首页后在空闲时重启。',
    'updates.check': '检查更新',
    'updates.download': '下载更新',
    'updates.idle': '可手动检查是否有新版本。',
    'updates.unsupported': '当前无法读取更新状态。',
    'updates.unconfigured': '此安装包尚未配置正式更新源。',
    'updates.unpublished': 'GitHub 暂无可下载的正式版本。',
    'updates.manualInstall': '发现新版本后，可前往 GitHub 下载。',
    'updates.viewRelease': '查看版本说明和下载',
    'updates.checking': '正在检查更新…',
    'updates.current': '当前已是最新版本。',
    'updates.available': '发现新版本 {version}',
    'updates.notice': 'PaperThink {version} 已可用，可在「设置 → 软件更新」查看发布页。',
    'updates.downloading': '正在下载更新…',
    'updates.verifying': '正在校验更新…',
    'updates.transfer': '需下载 {bytes}',
    'updates.speed': '下载速度',
    'updates.ready': '版本 {version} 已准备就绪，可重启应用并更新。',
    'updates.restart': '立即重启',
    'updates.restarting': '正在重启并应用更新…',
    'updates.restartUnavailable': '请关闭并重新打开 PaperThink 以应用更新。',
    'updates.installed': '更新完成',
    'updates.whatsNew': '本版更新',
    'updates.welcome': '开始体验',
    'updates.checkFailed': '检查更新失败',
    'fx.account':'账户与同步',
    'updates.proxy': 'GitHub 代理',
    'updates.route.system': '跟随系统',
    'updates.route.direct': '直接连接',
    'updates.route.manual': '本机 HTTP 代理',
    'updates.port': '代理端口',
    'updates.invalidPort': '请输入 1 至 65535 之间的端口号。',
    'updates.reason.proxy': '请检查系统代理设置或本机 HTTP 端口。',
    'updates.reason.timeout': '连接超时，请在「账户与同步」检查 GitHub 代理。',
    'updates.reason.connection': '连接中断，请检查网络和 GitHub 代理。',
    'updates.reason.restricted': '更新服务暂时限制访问，请稍后再试。',
    'updates.reason.disk': '请检查安装目录的写入权限和磁盘空间。',
    'updates.reason.tls': '无法验证服务器证书，请检查网络和系统时间。',
    'updates.reason.http': '更新服务暂时不可用，请稍后重试。',
    'updates.reason.validation': '更新文件未通过校验，已保留当前版本。',
    'updates.error': '更新未完成，可以重试。',
    'fx.settingsAppearance': '外观与排版',
    'fx.settingsTheme': '界面模式',
    'fx.settingsTheme.light': '浅色',
    'fx.settingsTheme.dark': '深色',
    'fx.settingsTheme.comfort': '护眼',
    'fx.settingsCoverSkin': '封面皮肤',
    'fx.settingsCoverSkin.ornate': '华丽',
    'fx.settingsCoverSkin.classic': '简约',
    'fx.settingsCoverSkin.minimal': '极简',
    'fx.settingsMaterial': '窗口材质',
    'fx.settingsWindow': '设置窗口',
    'fx.settingsAnnotationDialog': '批注与引用预览弹窗',
    'fx.settingsAnnotationSolid': '纯色背景',
    'fx.settingsAnnotationGlass': '液态玻璃',
    'fx.settingsAnnotationDialogHelp': '纯色背景跟随当前主题。批注与引用预览的玻璃效果仅在华丽皮肤下生效。',
    'fx.settingsPreviewMode': '体验官模式',
    'fx.settingsPreviewMode.description': '提前试用新功能。功能尚在测试，可随时关闭。',
    'fx.settingsPreviewMode.warning': '部分新功能可能出现异常或行为变化。确认后将立即开启体验官模式。',
    'fx.settingsPreviewMode.enable': '确认开启',
    'fx.auto.title': "自动审改",
    'fx.auto.settingIntro': "选择写作与独立审阅模型。Jev 负责终审，通过后将修改建议回填到批注，等你确认。",
    'fx.auto.intro': "选好批注，交代一次任务。系统会写作、审阅并返修，Jev 终审通过后回填修改建议。",
    'fx.auto.judgeMissing': "请在「模型设置 → 模型配置」中配置 DMXAPI 中国站令牌，以启用 Jev 终审。",
    'fx.auto.repairPolicy': "同一处最多返修两次。仍有问题时，标出原句并等待你的意见。",
    'fx.auto.guidance': "需要你指导的原句",
    'fx.auto.guidance.repeat': "候选重复，已暂停",
    'fx.auto.guidance.repairLimit': "已返修 {n} 次，仍有问题",
    'fx.auto.guidance.roundLimit': "已达到本轮任务上限",
    'fx.auto.guidance.clarify': "需要补充依据或确认条件",
    'fx.auto.guidance.judgeHold': "Jev 终审待作者核对",
    'fx.auto.locate': "定位原句",
    'fx.auto.locateAnnotation': "定位批注",
    'fx.auto.guide': "补充批注意见",
    'fx.auto.verdict.approve': "通过",
    'fx.auto.verdict.revise': "返修",
    'fx.auto.verdict.author': "待作者判断",
    'fx.auto.confidence': "判定置信度 {value}",
    'fx.auto.criterion.technical': "技术内容",
    'fx.auto.criterion.instructions': "作者要求",
    'fx.auto.criterion.style': "文风",
    'fx.auto.criterion.quantifiers': "量词与作用域",
    'fx.auto.criterion.thresholds': "阈值及结论强度",
    'fx.auto.criterion.timing': "时刻与区间",
    'fx.auto.criterion.boundary': "边界情形",
    'fx.auto.audit.pass': "通过",
    'fx.auto.audit.revise': "需修订",
    'fx.auto.audit.insufficient': "待补依据",
    'fx.auto.audit.not_applicable': "不适用",
    'fx.auto.sourceExcerpt': "原文片段",
    'fx.auto.candidateExcerpt': "候选稿片段",
    'fx.auto.writingRules': "项目写作规则",
    'fx.auto.writingRulesHelp': "保存作者确认的规则。下次审改时，写作、审阅和终审会按适用范围使用。",
    'fx.auto.learnRule': "提炼为项目规则",
    'fx.auto.ruleExample': "例如，定理涉及正的信息阈值时，保留矩阵不等式或明确定义的阈值条件。",
    'fx.auto.ruleScope': "适用范围",
    'fx.auto.ruleScope.project': "全部正文",
    'fx.auto.ruleScope.theorem': "定理与引理",
    'fx.auto.ruleScope.proof': "证明",
    'fx.auto.ruleScope.assumption': "假设",
    'fx.auto.ruleScope.abstract': "摘要",
    'fx.auto.ruleScope.introduction': "引言",
    'fx.auto.ruleScope.simulation': "仿真与实验",
    'fx.auto.ruleScope.remark': "备注",
    'fx.auto.saveRule': "保存规则",
    'fx.auto.cancelRuleEdit': "结束编辑",
    'fx.auto.editRule': "编辑",
    'fx.auto.pauseRule': "暂停使用",
    'fx.auto.resumeRule': "恢复使用",
    'fx.auto.rulePaused': "已暂停",
    'fx.auto.removeRule': "移除",
    'fx.auto.scope': "审改范围",
    'fx.auto.choose': "选择批注（最多 8 条）",
    'fx.auto.needNotes': "先在正文添加批注，标明需要自动审改的句子或段落。",
    'fx.auto.selected': "已选 {n} 条批注",
    'fx.auto.selectRecent': "选前 8 条",
    'fx.auto.clear': "清空选择",
    'fx.auto.task': "这次要完成什么？",
    'fx.auto.placeholder': "例如：把假设的表述统一得更准确，保留公式与引用。",
    'fx.auto.start': "开始审改",
    'fx.auto.stop': "停止",
    'fx.auto.new': "新任务",
    'fx.auto.history': "任务记录",
    'fx.auto.models': "审改模型",
    'fx.auto.maxRounds': "最多审改轮次",
    'fx.auto.preserveMath': "保护公式、引用和标签",
    'fx.auto.protectHelp': "若任务本身需要改公式或引用，可关闭保护。候选修改仍需检查和人工合入。",
    'fx.auto.defaults': "自动分配",
    'fx.auto.sameModel': "当前有角色共用同一模型，审阅仍使用独立请求。可在这里分配不同模型。",
    'fx.auto.previewOnly': "开启体验官模式后，可以配置和使用自动审改。",
    'fx.auto.settingsSaved': "审改设置即时保存，从下一次任务开始使用。",
    'fx.auto.style': "正在加载内置写作规范和作者返修经验",
    'fx.auto.styleReport': "文风依据与审查",
    'fx.auto.styleBundled': "PaperThink 内置规范",
    'fx.auto.styleProfile': "学术写作规范",
    'fx.auto.profile.auto': "按内容识别",
    'fx.auto.profile.academic': "通用学术英文",
    'fx.auto.profile.control': "控制领域 · IEEE TAC / Automatica",
    'fx.auto.styleFeedback': "复用的作者反馈",
    'fx.auto.styleExamples': "期刊写法依据与改写示例",
    'fx.auto.stylePage': "第 {n} 页",
    'fx.auto.stylePass': "文风通过",
    'fx.auto.styleRevise': "文风待修",
    'fx.auto.styleInsufficient': "依据不足",
    'fx.auto.modelSettings': "配置模型与轮次",
    'fx.auto.modelMissing': "请先在模型设置中配置 API，再为自动审改分配模型。",
    'fx.auto.invalidModels': "部分所选模型已不在当前连接的列表中，请更新设置。",
    'fx.auto.writer': "写作",
    'fx.auto.reviewer': "独立审阅",
    'fx.auto.judge': "终审模型",
    'fx.auto.reading': "正在读取批注和工程材料",
    'fx.auto.writing': "正在生成候选修改",
    'fx.auto.checking': "正在检查 LaTeX 和修改范围",
    'fx.auto.repairing': "正在按问题清单修复",
    'fx.auto.reviewing': "正在独立审阅候选修改",
    'fx.auto.verifying': "正在复查修复并检查回归",
    'fx.auto.judging': "Jev 正在终审",
    'fx.auto.publishing': "正在回填正文批注",
    'fx.auto.retrying': " · 正在重新请求有效回复",
    'fx.auto.round': "第 {n} / {max} 轮",
    'fx.auto.calls': "{n} 次模型调用",
    'fx.auto.usage': "输入 {input} / 输出 {output} tokens",
    'fx.auto.elapsed': "用时 {time}",
    'fx.auto.waiting': "任务继续在本机运行，可以收起面板后再回来查看。",
    'fx.auto.otherBusy': "本工程另一个任务正在运行。",
    'fx.auto.running': "审改进行中",
    'fx.auto.ready': "已通过自动审改，等待你审批",
    'fx.auto.author': "需要你作出判断",
    'fx.auto.limit': "已达到轮次上限",
    'fx.auto.stalled': "候选修改重复，已停止",
    'fx.auto.cancelled': "已停止",
    'fx.auto.timeout': "已达到任务时间上限",
    'fx.auto.interrupted': "任务中断",
    'fx.auto.failed': "任务失败",
    'fx.auto.conflict': "工程有变动，建议未回填",
    'fx.auto.approval': "通过的修改已回填到对应批注。打开蓝色审批框，确认后合入源文件。",
    'fx.auto.unpublished': "本次候选已保存在工程记录中，可以查看后调整任务并重新运行。",
    'fx.auto.issues': "审阅问题 · {open} 待解决 / {fixed} 已验证",
    'fx.auto.fixed': "已复审关闭",
    'fx.auto.open': "待解决",
    'fx.auto.evidence': "复核依据",
    'fx.auto.criterion': "核验条件",
    'fx.auto.rounds': "各轮记录",
    'fx.auto.candidate': "候选修改",
    'fx.auto.noChange': "建议保留原文",
    'fx.auto.clarify': "需要确认",
    'fx.auto.retry': "用此任务再运行",
    'fx.auto.submitted': "查看正文审批",
    'fx.settingsPalette': '护眼配色',
    'fx.settingsPalette.ink': '暖墨',
    'fx.settingsPalette.pine': '松绿',
    'fx.settingsPalette.dusk': '暮蓝',
    'fx.settingsWarmth': '暖色强度',
    'fx.settingsKeys': '快捷键',
    'fx.settingsPlugins': '插件',
    'fx.settingsLibrary': 'PaperRead',
    'fx.settingsModels': '模型设置',
    'fx.settingsConnection': '模型配置',
    'fx.settingsModel': '模型',
    'fx.settingsModelNote': '模型名',
    'fx.settingsModelHint': '模型名',
    'fx.settingsApiBase': 'API 地址',
    'fx.settingsApiBaseNote': 'OpenAI 兼容接口地址',
    'fx.settingsApiBaseHint': 'OpenAI 兼容接口地址',
    'fx.settingsConcurrency': '并发数',
    'fx.settingsConcurrencyNote': '同时请求的段落批次数，1–8',
    'fx.settingsConcurrencyHint': '同时请求的段落批次数，1–8',
    'fx.settingsGlossary': '术语表',
    'fx.settingsGlossaryNote': '附加到翻译提示词，不改动论文文件',
    'fx.settingsGlossaryPh': '每行“英文=中文”，例如：model predictive control=模型预测控制',
    'fx.settingsGlossaryHint': '附加到翻译提示词，不改动论文文件',
    'fx.settingsApiKey': 'API Key',
    'fx.settingsProvider': '服务预设',
    'fx.settingsProviderCustom': '自定义地址',
    'fx.settingsModelTestTitle': '模型响应测试',
    'fx.settingsModelTestHint': '用示例句检查回复和写作格式，可能消耗少量 API 额度。',
    'fx.settingsModelTestOne': '测试当前模型',
    'fx.settingsModelTestAll': '测试对话列表',
    'fx.settingsModelTestKey': '请先为当前连接填写 API Key。',
    'fx.settingsModelTestCatalog': '未能获取模型列表。可以输入完整模型 ID 后测试当前模型。',
    'fx.settingsModelTestAccess': '令牌无效或没有模型权限',
    'fx.settingsModelTestLimit': '达到频率或额度限制',
    'fx.settingsModelTestTimeout': '请求超时',
    'fx.settingsModelTestTruncated': '回复达到输出上限',
    'fx.settingsModelTestRunning': '正在测试 {done} / {total}',
    'fx.settingsModelTestStarting': '正在读取连接和模型列表…',
    'fx.settingsModelTestWaiting': '等待结果…',
    'fx.settingsModelTestPassed': '响应正常 · 写作格式通过',
    'fx.settingsModelTestFormat': '收到响应 · 写作格式未通过',
    'fx.settingsModelTestFailed': '请求失败',
    'fx.settingsModelTestTime': '响应耗时',
    'fx.settingsDmxCn': 'DMXAPI · 国内站',
    'fx.settingsDmxCom': 'DMXAPI · 国际站',
    'fx.settingsDmxModelNote': '从 DMXAPI 模型广场复制令牌有权限的完整模型 ID，选择支持 Chat Completions 的模型。',
    'fx.settingsDmxModelRequired': '请填写 DMXAPI 模型 ID。可从模型广场复制完整名称。',
    'fx.settingsDmxCnKey': '填写 DMXAPI 国内站令牌。也可使用启动环境中的 DMXAPI_API_KEY。',
    'fx.settingsDmxKey': '填写与当前站点配套的 DMXAPI 令牌。使用环境变量时，需要同时设置匹配的 DMXAPI_BASE_URL 和 DMXAPI_API_KEY。',
    'fx.settingsDmxKeyPlaceholder': '输入所选站点的 DMXAPI 令牌',
    'fx.settingsKeyPending': '待保存',
    'fx.settingsApiKeyNote': '留空自动读取环境变量 DEEPSEEK_API_KEY',
    'fx.settingsApiKeyPh': '输入 API Key',
    'fx.settingsApiKeyStoredPh': '输入新 Key 以替换',
    'fx.settingsApiKeyClear': '清除',
    'fx.settingsApiKeyShow': '显示 API Key',
    'fx.settingsApiKeyHide': '隐藏 API Key',
    'fx.settingsKeyPresent': '已配置',
    'fx.settingsKeyMissing': '未配置',
    'fx.settingsKeySource': '来源：{source}',
    'fx.settingsKeySourceEnv': '环境变量',
    'fx.settingsKeySourceSettings': '手动填写',
    'fx.settingsKeyEnvHint': '留空时自动读取环境变量 DEEPSEEK_API_KEY。',
    'fx.settingsKeyNeverShown': '',
    'fx.settingsRefreshHint': '',
    'fx.settingsSave': '保存',
    'fx.settingsSaving': '保存中…',
    'fx.settingsSaved': '设置已保存',
    'fx.settingsSaveFailed': '保存失败：{message}',
    'fx.settingsLoadFailed': '读取设置失败：{message}',
    'fx.settingsClose': '关闭',
    'fx.settingsLegal': '协议与隐私',
    'fx.settingsTerms': '软件使用协议',
    'fx.settingsPrivacy': '隐私与数据说明',
    'fx.settingsSaveHint': '配置保存于 ~/.paperthink/settings.json',
    'fx.settingsReadingSwitches': '阅读与翻译',
    'fx.settingsResearchField': '研究方向',
    'fx.settingsResearchFieldHelp': '可留空，翻译会根据论文内容自动判断领域。填写后可辅助专业术语消歧。',
    'fx.settingsResearchFieldPlaceholder': '例如：非线性控制、系统辨识',
    'fx.settingsNeedModule': '设置模块未就绪，请刷新页面后重试。',
    // --- shared -----------------------------------------------------------------
    'fx.loading': '加载中…',
    'fx.processing': '处理中…',
    'fx.failed': '失败',
    'fx.retry': '重试',
    'fx.close': '关闭',
    'fx.jump': '跳转',
    'fx.copy': '复制',
    'fx.copied': '已复制',
    'fx.copyPath': '复制路径',
    'fx.copiedPath': '已复制路径',
    'fx.copyFailed': '复制失败，请手动选择复制',
    'fx.unknown': '未知',
    'fx.none': '无',
    'fx.jobCancel': '取消',
    'fx.jobRunning': '运行中',
    'fx.notAvailable': '暂不可用',
    'fx.needProject': '请先打开论文工程',
    'fx.needDoc': '请先打开论文正文',
    'fx.refreshHint': '若界面未更新，请刷新页面。',
    'fx.optional': '可选',
    'fx.itemCount': '{n} 条',
    // --- ROUND2: selection translation from the document model ------------------
    'fx.selectionWhole': '整句译文',
    'fx.selectionWholeTip': '选中内容在句子中间，已翻译整句并保留公式',
    'fx.selectionMulti': '共 {n} 句译文',
    'fx.selectionModel': '公式已按原文重建',
    'fx.selectionFallback': '未匹配到文档句子，使用纯文本翻译',
    'fx.selectionSentenceN': '第 {n} 句',
    'fx.selectionEmptyMapped': '没有可翻译的句子',
    'fx.selectionTruncated': '选择过长，只翻译前 {n} 句',
    'fx.wordCountEn': '已选 {words} 词 · {chars} 字符',
    'fx.wordCountZh': '已选 {zh} 字 · {chars} 字符',
    'fx.wordCountMix': '已选 {total} 词/字（{words} 词 + {zh} 字）',
    'fx.wordCountChars': '已选 {chars} 字符',
    // --- usage stats & activity heatmap -----------------------------------------
    'fx.statsTitle': '统计',
    'fx.statsLoading': '正在读取本机统计…',
    'fx.statsLoadError': '暂时无法读取本机统计。',
    'fx.statsTabToday': '今日',
    'fx.statsTabWeek': '近 7 天',
    'fx.statsTabMonth': '近 30 天',
    'fx.statsTabAll': '全部',
    'fx.statsTodayLabel': '今日读写总时长',
    'fx.statsWeekLabel': '最近 7 天读写总时长',
    'fx.statsMonthLabel': '最近 30 天读写总时长',
    'fx.statsAllLabel': '累计读写总时长',
    'fx.statsRuleTip': '仅统计前台活跃的 PDF 阅读和工程写作时间，旧记录归入写作。最小化或切到后台时暂停计时。\n部分旧记录只保存了时长，缺少具体时段。这部分计入总时长，因此分时段累计可能低于总时长。',
    'fx.statsRuleTitle': '计时规则',
    'fx.statsHour': '小时',
    'fx.statsMin': '分钟',
    'fx.statsSec': '秒',
    'fx.statsSubToday': '已合入修改 {patches} 条 · 新增批注 {notes} 条',
    'fx.statsSubPeriod': '活跃 {days} 天 · 已合入修改 {patches} 条 · 新增批注 {notes} 条',
    'fx.statsActivityTitle': '使用活动',
    'fx.statsActivitySummary': '最近一年 · 活跃 {active} 天 · 当前连续 {cur} 天 · 最长连续 {max} 天',
    'fx.statsToolbarBtn': '今日 {time}',
    'fx.statsToolbarEmpty': '统计',
    'fx.statsToolbarTip': '查看今日与近一年论文写作/润色统计',
    'fx.statsNoActivity': '无记录',
    'fx.statsProjectTotal': '本篇论文累计 · {time}',
    'fx.statsProjectBreakdown': '今天 {today} · 近 7 天 {week}',
    'fx.statsProjectUnavailable': '暂时无法读取这篇论文的计时记录',
    'fx.statsProjectLoading': '正在读取计时记录',
    'fx.statsMonthSuffix': '月',
    'fx.statsHourlyTitle': '24 小时时段分布',
    'fx.statsHourlyTotalTitle': '24 小时时段累计',
    'fx.statsHourlyPeak': '高峰 {range} · {time}',
    'fx.statsHourlyEmpty': '暂无时段记录',
    'fx.statsPopDuration': '总时长',
    'fx.statsPopHourlyDuration': '时段时长',
    'fx.statsPopHourlyTotal': '时段累计',
    'fx.statsDateFmt': '{y}年{m}月{d}日',
    // --- ROUND2: diff "hide deleted" view ---------------------------------------
    'fx.diffAccepted': '改后视图',
    'fx.diffDeletedHiddenHint': '“仅看改后内容”模式已隐藏删除内容',
    // --- ROUND2: right-side AI chat panel ---------------------------------------
    'fx.chat': '对话',
    'fx.chatTitle': '论文对话',
    'fx.chatSubtitle': '基于论文上下文回答',
    'fx.chatOpen': '打开 AI 对话',
    'fx.chatClose': '关闭对话',
    'fx.chatOpenHint': '展开右侧栏，就当前论文向 AI 提问。',
    'fx.chatCloseHint': '收起右侧 AI 对话栏，继续阅读正文。',
    'fx.chatClear': '清空对话',
    'fx.chatClearConfirm': '清空当前文档的对话记录？',
    'fx.chatClearConfirmShort': '确认清空？',
    'fx.chatSend': '发送',
    'fx.chatStop': '停止',
    'fx.chatInputPh': '就论文内容提问…（Enter 发送，Shift+Enter 换行）',
    'fx.chatModel': '模型',
    'fx.chatModelLoading': '读取模型列表…',
    'fx.chatThinking': '思考中…',
    'fx.chatStreaming': '生成中…',
    'fx.chatWaiting': '等待响应…',
    'fx.chatEmpty': '向 AI 提问论文中的问题；在正文中选中片段会自动作为上下文。',
    'fx.chatEmptyExample': '例如：解释选中的这段 / 这个公式的含义 / 本节方法的局限。',
    'fx.chatError': '对话失败：{message}',
    'fx.chatErrorNoKey': '请到设置的「模型设置 → 模型配置」中配置所选服务的 API Key。',
    'fx.chatErrorHttp': '对话服务返回错误：{message}',
    'fx.chatErrorNetwork': '网络错误，请检查连接后重试。',
    'fx.chatEmptyReply': '模型结束了响应，但未返回正文。可以重试或切换模型。',
    'fx.chatResponseTimeout': '等待模型响应超时。请重试。',
    'fx.chatRetry': '重试',
    'fx.chatStopped': '已停止生成',
    'fx.chatCleared': '对话已清空',
    'fx.chatHistoryPerDoc': '对话按文档保存',
    'fx.chatHistorySwitched': '已切换到该文档的对话记录',
    'fx.chatContext': '上下文',
    'fx.chatContextSelection': '选中片段',
    'fx.chatContextSection': '当前小节',
    'fx.chatContextPaper': '论文',
    'fx.chatContextRemove': '移除',
    'fx.chatContextLine': '第 {n} 行',
    'fx.chatContextNone': '未选中正文内容',
    'fx.chatContextHint': '在正文中选择文字可加入上下文',
    'fx.chatContextRemoved': '已移除选中上下文',
    'fx.chatSectionChip': '小节：{text}',
    'fx.chatSelectionChip': '上下文：{text}',
    'fx.chatContextChipTitle': '发送时自动附带当前选中片段与小节',
    'fx.chatExpandContext': '展开上下文',
    'fx.chatCollapseContext': '收起上下文',
    'fx.chatModelSaveFailed': '保存模型设置失败：{message}',
    'fx.chatYou': '我',
    'fx.chatAI': 'AI',
    'fx.chatCopy': '复制',
    'fx.chatCopied': '已复制',
    'fx.chatNeedProject': '请先打开论文工程',
    'fx.chatKeyMissingBanner': '未配置 API Key，无法对话',
    'fx.chatNoModels': '没有可用模型',
    'fx.chatSelectModel': '选择模型',
    'fx.chatScrollBottom': '回到底部',
    'fx.chatAssistantError': '生成失败',
    'fx.chatUsageTokens': '{n} tokens',
    // --- ROUND3: minimal selection popup / word dictionary ---------------------
    'fx.dictLoading': '查询中…',
    // --- ROUND3: settings font-size steppers -----------------------------------
    'fx.settingsFonts': '字号',
    'fx.settingsReaderMargins': '正文留白',
    'fx.settingsMarginLeft': '左侧',
    'fx.settingsMarginRight': '右侧',
    'fx.settingsResetMargins': '恢复默认',
    'fx.settingsMarginsHelp': '窗口较窄时会按比例收紧留白，给正文留出空间。',
    'fx.settingsReaderFont': '正文字号',
    'fx.settingsUiFont': '界面字号',
    'fx.settingsReaderFontHint': '论文正文、译文、图表题注的字号（12–24 px），即时生效',
    'fx.settingsUiFontHint': '工具栏、目录、标注与对话等界面文字字号（12–18 px）',
    'fx.fontPx': '{n} px',
    'fx.fontDecrease': '减小',
    'fx.fontIncrease': '增大',
    'fx.fontReset': '恢复默认',
    // --- ROUND3: chat privacy (memory only) ------------------------------------
    'fx.chatNoPersist': '对话仅保存在内存中，关闭面板或切换文档即清空',
    'fx.chatProvider.deepseek': 'DeepSeek',
    'fx.chatProvider.openai': 'OpenAI · GPT',
    'fx.chatProvider.anthropic': 'Anthropic · Claude',
    'fx.chatProvider.gemini': 'Google · Gemini',
    'fx.chatProvider.other': '其他可用模型',
    'fx.chatProvider.current': '当前模型',
    'fx.chatEffort': '思考强度',
    'fx.chatModelReasoning': '{model} 的思考强度',
    'fx.chatEffort.auto': 'Auto',
    'fx.chatEffort.none': 'Off',
    'fx.chatEffort.low': 'Low',
    'fx.chatEffort.medium': 'Medium',
    'fx.chatEffort.high': 'High',
    'fx.chatEffort.xhigh': 'Extra High',
    'fx.chatEffort.max': 'Max',
    'fx.chatClearedOnSwitch': '已切换文档，对话已清空',
    // --- ROUND4: VS Code Codex/Copilot-style chat panel ------------------------
    'fx.chatNew': '新对话',
    'fx.chatTodayAt': '今天 {time}',
    'fx.chatProcessed': '已处理 {n} 秒',
    'fx.chatResponding': '正在响应…',
    'fx.chatStillWaiting': '模型还没开始回复，仍在等待…',
    'fx.chatElapsed': '已用时 {n} 秒',
    'fx.chatEmptySubtitle': '在正文中选中片段会自动作为上下文',
    'fx.chatMode': '对话模式',
    'fx.chatMode.chat': '问答',
    'fx.chatMode.writing': '论文写作',
    'fx.chatModelBack': '‹ 返回模型列表',
    'fx.writingTitle': '从正文批注开始审阅',
    'fx.writingIntro': '先在正文右键添加单句批注，或用段落旁的批注按钮。可在下方补充本轮的整体要求。',
    'fx.writingWorkspace': '论文写作工作区',
    'fx.writingWorkspaceLocal': '按当前论文的批注和补充要求生成修改建议。',
    'fx.writingWorkflow': '读批注 → 回填建议 → 正文审批',
    'fx.writingPracticeLocal': '练习记录随样板工程保存，无需连接模型。',
    'fx.writingPracticeTitle': '用样板练习改稿',
    'fx.writingPracticeIntro': '读取「Discussion」中的样板批注。建议回填后，在正文蓝框中查看并合入。',
    'fx.writingPracticeRequest': '请把样板「Discussion」最后一句里的“两种影响”写具体。',
    'fx.writingPracticeAction': '生成示例建议',
    'fx.writingPracticeResponse': '样板建议',
    'fx.writingInput': '补充这轮批注的统一要求，例如保留公式和引用…',
    'fx.writingHistory': '历史对话',
    'fx.writingHistoryEmpty': '这个工程还没有写作对话。',
    'fx.writingConnecting': '正在连接写作服务',
    'fx.writingReading': '正在读取批注与对应源码',
    'fx.writingReadingContext': '正在读取模型请求的补充材料',
    'fx.writingGenerating': '正在等待模型生成审阅建议',
    'fx.writingCheckingFormat': '正在重新请求符合审阅格式的建议',
    'fx.writingPreparing': '正在核对修改范围并回填批注',
    'fx.writingReceiving': '正在接收模型返回的结果',
    'fx.writingElapsed': '已等待 {time}',
    'fx.writingWorkingCount': '本轮处理 {n} 条批注',
    'fx.writingConnectionQuiet': '暂时没有收到写作服务的状态，仍在等待更新。',
    'fx.writingModelWaiting': '本机写作服务连接正常，模型仍未返回结果。',
    'fx.writingRequestActive': '本机写作服务连接正常，本轮仍在处理。',
    'fx.writingLongWait': '本轮仍在进行，你可以继续等待或点击停止。',
    'fx.writingInterrupted': '写作请求提前结束，可以重试。',
    'fx.writingLegacy': '旧写作草稿 · {files} 个文件，{changes} 处改动',
    'fx.writingBefore': '原文',
    'fx.writingAfter': '建议写入',
    'fx.writingRemoved': '删除以上原文',
    'fx.writingLegacyNote': '这份草稿来自旧流程。要继续修改，请在正文留下批注并重新发起审阅。',
    'fx.writingQueue': '{n} 条批注待 AI 处理',
    'fx.writingRunNotes': '审阅待处理批注',
    'fx.writingDefaultRequest': '请按正文中待处理的批注逐条审阅并回填建议。',
    'fx.writingSubmitted': '本轮已回填 {n} 条建议',
    'fx.writingRemaining': '还有 {n} 条未回填，可检查批注后再次发起。',
    'fx.writingAtLine': '第 {n} 行',
    'fx.writingGoReview': '定位待审批注',
    'fx.writingApplied': '已写入论文 · 原文已备份',
    'fx.chatSuggestion1': '解释选中的片段',
    'fx.chatSuggestion2': '这个公式的含义',
    'fx.chatSuggestion3': '本节方法的局限',
    'fx.chatContextChip': '上下文：选中片段 · {text}',
  };

  var EN = {
    // --- translation controller -------------------------------------------------
    'fx.translateFull': 'Translate all',
    'fx.translateSection': 'Translate section',
    'fx.translateReturnToReading': 'Switch to reading mode to start translation.',
    'fx.cancelTranslate': 'Cancel translation',
    'fx.translateProgress': 'Translation progress',
    'fx.translating': 'Translating…',
    'fx.translateDone': 'Translation finished',
    'fx.translateIncomplete': 'Some sentences need a retry',
    'fx.translateCancelled': 'Translation cancelled',
    'fx.translateFailed': 'Translation failed',
    'fx.translateErrors': '{n} sentence(s) failed',
    'fx.translateRetryFailed': 'Click to retry {n} failed sentence(s)',
    'fx.translateRetryingFailed': 'Retrying {n} failed sentence(s)…',
    'fx.translateClickRetry': 'Click to retry translation',
    'fx.cacheHits': '{n} cache hit(s)',
    'fx.cacheHitsShort': 'Cached {n}',
    'fx.showZh': 'Bilingual',
    'fx.showZhTip': 'Show Chinese translation under each English paragraph',
    'fx.sentenceHover': 'Sentence align',
    'fx.sentenceHoverTip': 'Hover an English sentence to highlight its Chinese counterpart',
    'fx.sentenceEnabled': 'Sentence align on: hovering a sentence highlights its counterpart',
    'fx.sentenceDisabled': 'Sentence align off: hover highlighting disabled',
    'fx.selectionTranslate': 'Selection translate',
    'fx.selectionTranslateTip': 'Select an English sentence to see a Chinese translation',
    'fx.autoTranslate': 'Auto translate',
    'fx.autoTranslateTip': 'Start translating the whole paper when a project opens (fast when cached)',
    'fx.chineseTranslationOff': 'Translation is off for this Chinese manuscript.',
    'fx.chineseSentenceDisplay': 'Sentence display',
    'fx.chineseSentenceDisplayTip': 'Display the original by sentence for navigation and annotations',
    'fx.manuscriptOriginal': 'Chinese text',
    'fx.manuscriptTarget': 'Original passage (select text to ask AI)',
    'fx.manuscriptRevised': 'Revised passage (select text to ask AI)',
    'fx.manuscriptCompare': 'Original and revised text',
    'fx.noActiveSection': 'No visible section',
    'fx.nothingToTranslate': 'No sentences to translate',
    'fx.translateUnavailable': 'Translation service unavailable',
    'fx.retranslate': 'Translate again',
    'fx.translateStarted': 'Translation started: {scope}',
    'fx.scopeAll': 'whole paper, {n} sentences',
    'fx.scopeSection': 'this section, {n} sentences',
    'fx.unitsCount': '{n} sentences',
    'fx.emptyZh': '(no translation yet)',
    'fx.translateNeedsDoc': 'Open a paper project first',
    'fx.translateNoKey': 'Set the API key for the selected service under Settings → Model settings.',
    'fx.translateModuleMissing': 'Translation module is not ready. Refresh the page and retry.',
    'fx.translateHttp': 'Translation service error: {message}',
    'fx.translatePartial': '{done}/{total} done, {failed} failed',
    'fx.translateJobIdle': 'Translation not started',
    'fx.translateCancelFailed': 'Cancel failed: {message}',
    'fx.translateFailedRetryHint': 'Click “Translate all” later to retry; finished sentences are served from cache.',
    'fx.zhOn': 'Translation',
    'fx.zhOff': 'Translation hidden',
    'fx.toggleOn': 'on',
    'fx.toggleOff': 'off',
    'fx.autoTranslateRan': 'Translation started automatically',
    // --- selection translate ---------------------------------------------------
    'fx.selectionTitle': 'Selection translation',
    'fx.selectionLoading': 'Translating…',
    'fx.selectionFailed': 'Selection translation failed: {message}',
    'fx.selectionTooShort': 'Select at least 2 English characters',
    'fx.selectionNotEnglish': 'Selection does not contain English text',
    'fx.selectionContext': 'Context',
    'fx.selectionAnnotate': 'Annotate selection',
    'fx.selectionCached': 'cached',
    'fx.selectionHint': 'Select an English sentence to translate it',
    'fx.selectionClose': 'Close',
    'fx.selectionOutside': 'Select English text inside the reading pane',
    'fx.selectionDomainHint': 'control science terminology',
    // --- annotations ------------------------------------------------------------
    'fx.annotationBadge': 'Notes {n}',
    'fx.annotationNoActive': 'No active annotations.',
    'fx.annotationPanel': 'Notes',
    'fx.annotationPanelTitle': 'Annotations',
    'fx.annotationEmpty': 'No annotations yet. Select a paragraph or use the gutter button to add one.',
    'fx.annotationEmptyHint': 'Select an English sentence and click “Annotate selection”, or use the paragraph gutter button.',
    'fx.annotationEditorTitle': 'Add annotation',
    'fx.annotationEditTitle': 'Edit annotation',
    'fx.annotationNote': 'Question / thought',
    'fx.annotationNotePh': 'What is unclear or should be changed?',
    'fx.annotationClearNote': 'Clear',
    'fx.annotationClearNoteTip': 'Clear the current "Question / thought" text',
    'fx.annotationPaneEn': 'English',
    'fx.annotationPaneZh': 'Chinese',
    'fx.annotationSuggestion': 'Suggested rewrite',
    'fx.annotationSuggestionPh': 'Suggested English wording (optional)…',
    'fx.annotationQuote': 'Quoted original',
    'fx.annotationSection': 'Section',
    'fx.annotationLine': 'Line',
    'fx.annotationSave': 'Save',
    'fx.annotationSaving': 'Saving…',
    'fx.annotationSaved': 'Annotation saved',
    'fx.annotationDeleted': 'Annotation deleted',
    'fx.annotationDelete': 'Delete',
    'fx.annotationCancel': 'Cancel',
    'fx.annotationDeleteConfirm': 'Delete this annotation? This cannot be undone.',
    'fx.annotationClose': 'Close',
    'fx.annotationJump': 'Go to',
    'fx.annotationEdit': 'Edit',
    'fx.annotationExport': 'Export review',
    'fx.annotationExportTitle': 'Export annotations',
    'fx.annotationExportFormat': 'Format',
    'fx.annotationExportMd': 'Markdown (.md)',
    'fx.annotationExportTxt': 'Plain text (.txt)',
    'fx.annotationExportDo': 'Export',
    'fx.annotationExporting': 'Exporting…',
    'fx.annotationExportPath': 'Saved to',
    'fx.annotationExportPreview': 'Preview',
    'fx.annotationExportCount': '{n} annotation(s)',
    'fx.annotationExportFailed': 'Export failed: {message}',
    'fx.annotationCopyPath': 'Copy path',
    'fx.annotationLoadFailed': 'Could not load annotations: {message}',
    'fx.annotationSaveFailed': 'Save failed: {message}',
    'fx.annotationDeleteFailed': 'Delete failed: {message}',
    'fx.annotationMissingBlock': 'Could not locate the paragraph of the selected text',
    'fx.annotationNoProject': 'Open a paper project first',
    'fx.annotationNoQuote': 'Quote text is required',
    'fx.annotationNoteRequired': 'Fill in the question/thought, or at least the suggested rewrite',
    'fx.annotationPanelCount': '{n}',
    'fx.annotationGroupUntitled': 'No section',
    'fx.annotationJumpMissing': 'Paragraph not found (the paper may have changed)',
    'fx.annotationUnlocated': 'Source location unavailable',
    'fx.annotationUnlocatedHelp': 'This note retains the original quotation and review. You can annotate the current sentence in the document.',
    'fx.annotationTargetDeleted': 'Annotated text deleted',
    'fx.annotationTargetDeletedHelp': 'The merge removed the annotated text. You can review the original text and response or revert the change.',
    'fx.annotationSavedToast': 'Annotation saved',
    'fx.annotationAutoSavedToast': 'Changes auto-saved',
    'fx.annotationHint': 'Annotations are stored in .paperthink/annotations.json',
    'fx.annotationBilingualLabel': 'Original & bilingual comparison (select words to translate or ask AI)',
    'fx.annotationNoZhYet': 'Not translated yet',
    'fx.annotationTranslateBlock': 'Translate paragraph',
    'fx.annotationTranslatingBlock': 'Translating…',
    'fx.annotationEditQuoteToggle': 'Edit quote excerpt',
    'fx.annotationOpenChat': 'AI Chat',
    'fx.annotationOpenChatTip': 'Open the right-side AI chat panel alongside this editor',
    'fx.annotationStash': 'Stash to side',
    'fx.annotationStashTip': 'Click outside or here to dock this draft to the side while reading elsewhere',
    'fx.annotationStashedToast': 'Stashed to side tab. Click the tab or paragraph badge to resume.',
    'fx.annotationStashTabLabel': 'Stashed Note',
    'fx.annotationStashTabTip': 'Click to reopen the stashed annotation draft',
    'fx.annotationStashJumpTip': 'Scroll to the stashed paragraph',
    'fx.annotationInDocStashed': 'Stashed annotation draft here · Click to expand',
    'fx.annotationStashConflictTitle': 'Only 1 stashed annotation allowed',
    'fx.annotationStashConflictMsg': 'You already have a stashed draft ({loc}). Choose how to handle it:',
    'fx.annotationStashSaveOldAndStash': 'Save old & stash current',
    'fx.annotationStashDiscardOldAndStash': 'Replace old stash',
    'fx.annotationStashKeepEditing': 'Keep editing',
    'fx.annotationUnsavedBadge': 'Unsaved',
    'fx.annotationCloseAutoSaveTip': 'Close (auto-saves changes)',
    'fx.annotationSentenceTitle': 'Sentence annotation',
    'fx.annotationEquationTitle': 'Equation annotation',
    'fx.annotationEquationEditTitle': 'Edit equation annotation',
    'fx.annotationEquationOriginal': 'Original equation',
    'fx.annotationEquationProposed': 'Revised equation',
    'fx.annotationSentenceEditTitle': 'Edit sentence annotation',
    'fx.annotationSentenceBadge': 'Sentence',
    'fx.annotationSentenceLabel': 'Target sentence (select words to translate or ask AI)',
    'fx.annotationShowParagraphCtx': 'Show full paragraph context',
    'fx.annotationHideParagraphCtx': 'Hide paragraph context',
    'fx.ctxSentenceAnnotate': 'Annotate this sentence',
    'fx.ctxSentenceEditAnnotate': 'Edit sentence annotation',
    'fx.ctxParagraphAnnotate': 'Annotate whole paragraph',
    'fx.ctxSelectionAnnotate': 'Annotate selection',
    'fx.ctxAskAiSentence': 'Ask AI about this sentence',
    'fx.ctxCopySentence': 'Copy sentence',
    'fx.ctxCopySelection': 'Copy selection',
    // --- AI review reply + approval + live sync ---------------------------------
    'fx.aiCopyPrompt': 'Copy AI prompt',
    'fx.aiPromptShort': 'Copy review prompt',
    'fx.aiCopyPromptTip': 'Copy a prompt for your external AI tool. Use the arrow to select examples for individual annotations.',
    'fx.aiPromptCopied': 'AI review prompt copied (PaperThink auto-syncs when AI replies)',
    'fx.aiPendingBadge': '{n} to review',
    'fx.aiJumpLatestReview': 'Find the latest review',
    'fx.aiNoPendingReview': 'There are no pending reviews.',
    'fx.aiCoveredByMerge': 'Resolved by a related merge',
    'fx.aiCoveredByMergeHint': 'An approved edit removed this sentence. The original note and review are kept.',
    'fx.aiCloseUnlocatedReview': 'Mark as handled',
    'fx.aiRevertFeedbackHint': 'Reverting with new feedback restores the original text and sends the note back for revision.',
    'fx.aiRevertRequestRevision': 'Revert and request revision',
    'fx.aiRevertedWithRevision': 'Merge reverted. Feedback is ready for the next AI revision.',
    'fx.aiStatusOpen': 'Awaiting AI',
    'fx.aiStatusFollowUp': 'Revise (Round {n})',
    'fx.aiStatusRepliedMod': 'AI proposed edit',
    'fx.aiStatusRepliedDec': 'AI kept original',
    'fx.aiStatusApplied': '✓ Applied',
    'fx.aiStatusRejected': 'Resolved',
    'fx.aiViewModified': 'Revised',
    'fx.aiViewPreviousDraft': 'Previous draft',
    'fx.aiPreviousDraftHeader': 'Previous draft (starting point for this revision)',
    'fx.aiPreviousDraftDeleted': 'The previous draft proposed deleting this passage.',
    'fx.aiViewDiff': 'Diff',
    'fx.aiViewOriginal': 'Original',
    'fx.aiModifiedHeader': 'Revised text (select words to translate or ask AI)',
    'fx.aiDiffHeader': 'Revision diff (red removed / green added)',
    'fx.aiOriginalHeader': 'Original text (select words to translate or ask AI)',
    'fx.aiTranslatingProposed': 'Translating revised text…',
    'fx.aiFollowUpHint': 'Save new feedback to request another AI revision. Leave it blank to keep reviewing the current proposal.',
    'fx.aiRestorePrevious': 'Restore previous AI revision',
    'fx.aiRestorePreviousHint': 'Restore the previous proposal to review and merge it.',
    'fx.aiRevisionCancelled': 'Revision request canceled. Previous AI proposal restored.',
    'fx.aiHoverApproveBtn': 'Review & Approve',
    'fx.aiHoverViewBtn': 'View reply',
    'fx.aiHoverAppliedBtn': 'View / Revert',
    'fx.aiHoverFollowUpBtn': 'Follow-up · Edit',
    'fx.aiCardTitle': 'AI Review Reply',
    'fx.aiDecisionModified': 'Proposed edit',
    'fx.aiDecisionDeclined': 'Kept original',
    'fx.aiDecisionClarify': 'Needs clarification',
    'fx.aiDiffLabel': 'LaTeX diff (red removed / green added)',
    'fx.aiEditProposal': 'Tweak proposed LaTeX',
    'fx.aiApproveBtn': '✓ Approve & apply to manuscript',
    'fx.aiApproving': 'Applying…',
    'fx.aiRejectReopenBtn': 'Ask AI to revise',
    'fx.aiSourceConflict': 'Review needs refreshing',
    'fx.aiSourceConflictHint': 'The source quoted by this proposal cannot be safely located in the current file. You can request a new review and keep your note and review history.',
    'fx.aiEquationScopeHint': 'The proposal must contain one complete displayed equation or aligned group. Request a new review to keep your note and review history.',
    'fx.aiSourceUnlocated': 'The current passage for this note could not be confirmed. Find the intended sentence or paragraph in the current draft before requesting another review.',
    'fx.aiSourceRetry': 'Review against current source',
    'fx.aiSourceRetryQueued': 'Your note and prior proposal were kept. The note is ready for another AI review.',
    'fx.aiSourceKeep': 'Keep current manuscript',
    'fx.aiSourceKeptToast': 'The current text was kept and this review was closed.',
    'fx.aiRejectCloseBtn': 'Dismiss',
    'fx.aiAcceptDeclineBtn': 'Acknowledge reply',
    'fx.aiRevertBtn': '↩ Revert change',
    'fx.aiReverting': 'Reverting…',
    'fx.aiAppliedToast': 'Approved and applied (original backed up under .paperthink/originals/)',
    'fx.aiRevertedToast': 'Reverted change and reloaded manuscript',
    'fx.aiRejectedToast': 'Proposal dismissed',
    'fx.aiReopenedToast': 'Reopened for another AI reply',
    'fx.aiApplyFailed': 'Apply failed: {message}',
    'fx.aiRevertFailed': 'Revert failed: {message}',
    'fx.aiLiveNewReplies': 'AI replied to {n} annotation(s) — click to review & approve',
    'fx.aiLiveTexReloaded': 'Source file updated on disk — document reloaded',
    'fx.aiInDocRepliedMod': '✦ AI replied (proposed edit) · Click to review & approve',
    'fx.aiInDocRepliedDec': '✦ AI replied (kept original) · Click to read explanation',
    'fx.aiInDocApplied': '✓ Approved & applied · Click to view or revert',
    'fx.aiBackupNotice': 'Original backup preserved at: {path}',
    'fx.aiReviewViewBtn': 'Review',
    'fx.aiQuickApproveBtn': '✓ Approve',
    'fx.aiHistoryLabel': 'Previous AI reply',
    'fx.finalizeBtn': 'Finalize & Clean',
    'fx.finalizeProtectedTitle': '{n} merged edits have new feedback or drafts',
    'fx.finalizeProtectedDesc': 'Open a sentence to continue, or select saved feedback to archive it with the edit.',
    'fx.finalizeIncludeFeedback': 'Keep the text and archive this new feedback with the edit',
    'fx.finalizeStashed': 'Unsaved draft. Open the sentence above to review it.',
    'fx.finalizeBtnTip': 'Clear green marks without changing the manuscript. New feedback stays by default.',
    'fx.finalizeTitle': 'Finalize & Clean',
    'fx.finalizeBlockedTitle': 'No green marks to clear',
    'fx.finalizeBlockedDesc': 'No edits have been merged yet. Pending annotations stay in the list.',
    'fx.finalizeStatReplied': 'Waiting for your approval',
    'fx.finalizeStatOpen': 'Waiting for AI',
    'fx.finalizeStatFollowup': 'Sent back for revision',
    'fx.finalizeStatDraft': 'Merged edits with new feedback or unsaved changes',
    'fx.finalizeGoReview': 'View annotations',
    'fx.finalizeReadyTitle': 'Clear {n} green marks for merged edits',
    'fx.finalizeReadyDesc': 'The manuscript stays unchanged. Reviews are saved in .paperthink/archive/ and can no longer be undone from the annotation window.',
    'fx.finalizeRetained': 'Keep {n} annotations',
    'fx.finalizeConfirmBtn': 'Clear green marks',
    'fx.finalizeWorking': 'Archiving…',
    'fx.finalizeDoneToast': 'Archived {n} merged reviews and cleared their green marks',
    'fx.finalizeCleanToast': 'No green marks to clear',
    'fx.finalizeFailed': 'Finalize failed: {message}',
    'fx.manualEditBtn': '✎ Tweak text',
    'fx.manualEditClose': 'Close tweak',
    'fx.manualEditLoading': 'Loading source LaTeX…',
    'fx.manualSentenceUnavailable': 'Could not uniquely locate this sentence in the LaTeX source. Reload the paper and select it again, or close and reopen the editor to retry.',
    'fx.manualEditPlaceholder': 'Edit the LaTeX source directly…',
    'fx.manualEditHint': 'Edit raw .tex directly & apply (original backed up; revertible anytime)',
    'fx.manualEditApplyBtn': '✓ Apply tweak to .tex',
    'fx.manualEditResetBtn': 'Reset',
    'fx.manualEditHeader': 'Manual edit preview (select words to translate)',
    'fx.manualEditAppliedToast': 'Manual tweak applied to .tex (original preserved)',
    // --- diff -------------------------------------------------------------------
    'fx.diffSource': 'Original version',
    'fx.diffCompareHead': 'Compare with HEAD',
    'fx.diffCommits': 'Git commits',
    'fx.diffProjectFiles': 'Project .tex files',
    'fx.diffStart': 'Compare',
    'fx.diffBuilding': 'Comparing…',
    'fx.diffFailed': 'Compare failed: {message}',
    'fx.diffNotRepo': 'This project is not a Git repository. Choose a project .tex file as the original instead.',
    'fx.diffSummary': '{mod} modified · {add} added · {del} deleted sentences',
    'fx.diffMod': 'Modified',
    'fx.diffAdd': 'Added',
    'fx.diffDel': 'Deleted',
    'fx.diffSections': 'Sections',
    'fx.diffDeleted': 'Deleted sentences',
    'fx.diffDeletedCount': '{n}',
    'fx.diffOnlyChanges': 'Only changed paragraphs',
    'fx.diffOnlyChangesTip': 'Collapse unchanged paragraphs and show only changed ones',
    'fx.diffHideDeleted': 'Accepted view (hide deletions)',
    'fx.diffHideDeletedTip': 'Drop deleted words/sentences and show modified sentences as the accepted text (stacks with “only changed paragraphs”)',
    'fx.diffOriginalLabel': 'Original',
    'fx.diffNewLabel': 'New (current main.tex)',
    'fx.diffSourceLabel': 'Baseline',
    'fx.diffBranch': 'Branch',
    'fx.diffDirty': 'Working tree has uncommitted changes',
    'fx.diffNoCommits': 'No commits available',
    'fx.diffSelectSource': 'Choose an original version',
    'fx.diffNoChange': 'No differences against the original',
    'fx.diffCollapse': 'Collapse',
    'fx.diffExpand': 'Expand',
    'fx.diffJump': 'Jump',
    'fx.diffLoadingCommits': 'Reading Git history…',
    'fx.diffLogFailed': 'Could not read Git history: {message}',
    'fx.diffOldFileHint': 'Original = selected commit, New = current main.tex (paper body files only)',
    'fx.diffHeadShort': 'HEAD (latest commit)',
    'fx.diffDirtyWarn': 'Uncommitted changes detected; the diff may include unsaved content',
    'fx.diffSectionChip': '{title}  ~{mod} +{add} -{del}',
    'fx.diffNotBuilt': 'Pick an original version and click “Compare”',
    'fx.diffChipJump': 'Jump to this section',
    'fx.diffSectionRoot': 'Front matter',
    'fx.diffDeletedEmpty': 'No deleted sentences',
    'fx.diffOldContentOnly': 'Sentences that only exist in the original',
    // --- settings ---------------------------------------------------------------
    'fx.settings': 'Settings',
    'fx.settingsTitle': 'PaperThink settings',
    'updates.title': 'Software updates',
    'updates.version': 'Current version {version}',
    'updates.auto': 'Check for updates automatically',
    'updates.autoDownload': 'Check and update automatically',
    'updates.review': 'View release notes',
    'updates.features': 'New features',
    'updates.fixes': 'Fixes',
    'updates.improvements': 'Improvements',
    'updates.notesMissing': 'Release notes are unavailable.',
    'updates.autoDetail': 'Downloads in the background and restarts when idle on the home screen.',
    'updates.check': 'Check for updates',
    'updates.download': 'Download update',
    'updates.idle': 'Check for a new version.',
    'updates.unsupported': 'Update status is currently unavailable.',
    'updates.unconfigured': 'This installer does not include a public update feed.',
    'updates.unpublished': 'There is no downloadable stable release on GitHub yet.',
    'updates.manualInstall': 'Get new versions from the GitHub release page.',
    'updates.viewRelease': 'View release notes and downloads',
    'updates.checking': 'Checking for updates…',
    'updates.current': 'PaperThink is up to date.',
    'updates.available': 'Version {version} is available',
    'updates.notice': 'PaperThink {version} is available in Settings → Software updates.',
    'updates.downloading': 'Downloading update…',
    'updates.verifying': 'Verifying update…',
    'updates.transfer': 'Download size: {bytes}',
    'updates.speed': 'Download speed',
    'updates.ready': 'Version {version} is ready. Restart PaperThink to update.',
    'updates.restart': 'Restart now',
    'updates.restarting': 'Restarting to apply the update…',
    'updates.restartUnavailable': 'Close and reopen PaperThink to apply the update.',
    'updates.installed': 'Update complete',
    'updates.whatsNew': 'What’s new',
    'updates.welcome': 'Get started',
    'updates.checkFailed': 'Could not check for updates',
    'fx.account':'Account & sync',
    'updates.proxy': 'GitHub proxy',
    'updates.route.system': 'System',
    'updates.route.direct': 'Direct',
    'updates.route.manual': 'Local HTTP proxy',
    'updates.port': 'Proxy port',
    'updates.invalidPort': 'Enter a port between 1 and 65535.',
    'updates.reason.proxy': 'Check the system proxy or local HTTP port.',
    'updates.reason.timeout': 'Connection timed out. Check your network or check GitHub proxy in Account & sync.',
    'updates.reason.connection': 'Connection failed. Check your network and GitHub proxy.',
    'updates.reason.restricted': 'Access is temporarily restricted. Try again later.',
    'updates.reason.disk': 'Check disk space and write access to the installation folder.',
    'updates.reason.tls': 'Could not verify the server certificate. Check the network and system time.',
    'updates.reason.http': 'The update service is unavailable. Try again later.',
    'updates.reason.validation': 'Update verification failed. The current version was kept.',
    'updates.error': 'The update could not be completed. You can retry.',
    'fx.settingsAppearance': 'Appearance & layout',
    'fx.settingsTheme': 'Color mode',
    'fx.settingsTheme.light': 'Light',
    'fx.settingsTheme.dark': 'Dark',
    'fx.settingsTheme.comfort': 'Eye comfort',
    'fx.settingsCoverSkin': 'Cover skin',
    'fx.settingsCoverSkin.ornate': 'Ornate',
    'fx.settingsCoverSkin.classic': 'Classic',
    'fx.settingsCoverSkin.minimal': 'Minimal',
    'fx.settingsMaterial': 'Window backgrounds',
    'fx.settingsWindow': 'Settings window',
    'fx.settingsAnnotationDialog': 'Annotation and reference popups',
    'fx.settingsAnnotationSolid': 'Solid',
    'fx.settingsAnnotationGlass': 'Liquid glass',
    'fx.settingsAnnotationDialogHelp': 'Solid backgrounds follow the theme. Glass for annotations and references requires the Ornate skin.',
    'fx.settingsPreviewMode': 'Early access',
    'fx.settingsPreviewMode.description': 'Try new features as they become available. They may be unstable, and you can turn off early access here at any time.',
    'fx.settingsPreviewMode.warning': 'Some features may behave unexpectedly or change. Early access starts as soon as you confirm.',
    'fx.settingsPreviewMode.enable': 'Enable early access',
    'fx.auto.title': "Auto revision",
    'fx.auto.settingIntro': "Choose models for writing and independent review. Jev performs the final check before approved suggestions are sent to your annotations for confirmation.",
    'fx.auto.intro': "Select annotations and give one assignment. The workflow drafts, reviews, and revises, then sends suggestions to your annotations after Jev approves them.",
    'fx.auto.judgeMissing': "Add a DMXAPI China token in Model settings to enable the final Jev review.",
    'fx.auto.repairPolicy': "Each passage gets up to two repairs. Any unresolved passage is marked for your guidance.",
    'fx.auto.guidance': "Passages that need your guidance",
    'fx.auto.guidance.repeat': "Stopped after a repeated candidate",
    'fx.auto.guidance.repairLimit': "Still unresolved after {n} repairs",
    'fx.auto.guidance.roundLimit': "Task round limit reached",
    'fx.auto.guidance.clarify': "More evidence or author clarification needed",
    'fx.auto.guidance.judgeHold': "Jev requested author input",
    'fx.auto.locate': "Find passage",
    'fx.auto.locateAnnotation': "Find annotation",
    'fx.auto.guide': "Add annotation guidance",
    'fx.auto.verdict.approve': "Approved",
    'fx.auto.verdict.revise': "Revise",
    'fx.auto.verdict.author': "Author input needed",
    'fx.auto.confidence': "Decision confidence {value}",
    'fx.auto.criterion.technical': "Technical content",
    'fx.auto.criterion.instructions': "Author requirements",
    'fx.auto.criterion.style': "Style",
    'fx.auto.criterion.quantifiers': "Quantifiers and scope",
    'fx.auto.criterion.thresholds': "Thresholds and claim strength",
    'fx.auto.criterion.timing': "Times and intervals",
    'fx.auto.criterion.boundary': "Boundary cases",
    'fx.auto.audit.pass': "Passed",
    'fx.auto.audit.revise': "Needs revision",
    'fx.auto.audit.insufficient': "Evidence needed",
    'fx.auto.audit.not_applicable': "Not applicable",
    'fx.auto.sourceExcerpt': "Source excerpt",
    'fx.auto.candidateExcerpt': "Draft excerpt",
    'fx.auto.writingRules': "Project writing rules",
    'fx.auto.writingRulesHelp': "Save author-approved rules. The writer, reviewer, and final judge apply them by scope in future runs.",
    'fx.auto.learnRule': "Save as a project rule",
    'fx.auto.ruleExample': "For example, retain the matrix inequality or the defined threshold when a theorem requires a positive information threshold.",
    'fx.auto.ruleScope': "Scope",
    'fx.auto.ruleScope.project': "Whole manuscript",
    'fx.auto.ruleScope.theorem': "Theorems and lemmas",
    'fx.auto.ruleScope.proof': "Proofs",
    'fx.auto.ruleScope.assumption': "Assumptions",
    'fx.auto.ruleScope.abstract': "Abstract",
    'fx.auto.ruleScope.introduction': "Introduction",
    'fx.auto.ruleScope.simulation': "Simulations and experiments",
    'fx.auto.ruleScope.remark': "Remarks",
    'fx.auto.saveRule': "Save rule",
    'fx.auto.cancelRuleEdit': "Cancel editing",
    'fx.auto.editRule': "Edit",
    'fx.auto.pauseRule': "Pause",
    'fx.auto.resumeRule': "Resume",
    'fx.auto.rulePaused': "Paused",
    'fx.auto.removeRule': "Remove",
    'fx.auto.scope': "Revision scope",
    'fx.auto.choose': "Choose annotations (up to 8)",
    'fx.auto.needNotes': "Add annotations to the sentences or passages you want revised.",
    'fx.auto.selected': "{n} annotations selected",
    'fx.auto.selectRecent': "Select first 8",
    'fx.auto.clear': "Clear selection",
    'fx.auto.task': "What should this run accomplish?",
    'fx.auto.placeholder': "For example, clarify the assumptions and preserve equations and references.",
    'fx.auto.start': "Start revision",
    'fx.auto.stop': "Stop",
    'fx.auto.new': "New task",
    'fx.auto.history': "Run history",
    'fx.auto.models': "Revision models",
    'fx.auto.maxRounds': "Maximum rounds",
    'fx.auto.preserveMath': "Preserve equations, references, and labels",
    'fx.auto.protectHelp': "Turn this off for tasks that explicitly revise equations or references. Candidates still go through checks and author approval.",
    'fx.auto.defaults': "Assign automatically",
    'fx.auto.sameModel': "Some roles share a model. Review still runs independently. Assign distinct models here to use different models.",
    'fx.auto.previewOnly': "Enable early access to configure and use auto revision.",
    'fx.auto.settingsSaved': "Revision settings are saved immediately and apply to the next run.",
    'fx.auto.style': "Loading the bundled writing standard and author feedback",
    'fx.auto.styleReport': "Writing style evidence and checks",
    'fx.auto.styleBundled': "PaperThink writing standard",
    'fx.auto.styleProfile': "Academic writing standard",
    'fx.auto.profile.auto': "Detect from the text",
    'fx.auto.profile.academic': "General academic English",
    'fx.auto.profile.control': "Control · IEEE TAC / Automatica",
    'fx.auto.styleFeedback': "Author feedback reused",
    'fx.auto.styleExamples': "Publication references and adapted examples",
    'fx.auto.stylePage': "Page {n}",
    'fx.auto.stylePass': "Style passed",
    'fx.auto.styleRevise': "Style needs revision",
    'fx.auto.styleInsufficient': "Insufficient evidence",
    'fx.auto.modelSettings': "Configure models and rounds",
    'fx.auto.modelMissing': "Configure an API connection before assigning models to auto revision.",
    'fx.auto.invalidModels': "Some selected models are no longer in the current connection catalog. Update your settings.",
    'fx.auto.writer': "Writer",
    'fx.auto.reviewer': "Reviewer",
    'fx.auto.judge': "Final judge",
    'fx.auto.reading': "Reading annotations and project materials",
    'fx.auto.writing': "Drafting candidate edits",
    'fx.auto.checking': "Checking LaTeX and edit scope",
    'fx.auto.repairing': "Repairing issues",
    'fx.auto.reviewing': "Independently reviewing the candidate",
    'fx.auto.verifying': "Verifying fixes and checking for regressions",
    'fx.auto.judging': "Jev is performing the final review",
    'fx.auto.publishing': "Returning suggestions to annotations",
    'fx.auto.retrying': " · Retrying for a valid response",
    'fx.auto.round': "Round {n} of {max}",
    'fx.auto.calls': "{n} model calls",
    'fx.auto.usage': "{input} input / {output} output tokens",
    'fx.auto.elapsed': "Elapsed {time}",
    'fx.auto.waiting': "This task keeps running locally. You can close this panel and return later.",
    'fx.auto.otherBusy': "Another run is active in this project.",
    'fx.auto.running': "Revision in progress",
    'fx.auto.ready': "Verified and ready for your review",
    'fx.auto.author': "Author decision needed",
    'fx.auto.limit': "Round limit reached",
    'fx.auto.stalled': "Stopped after a repeated candidate",
    'fx.auto.cancelled': "Stopped",
    'fx.auto.timeout': "Time limit reached",
    'fx.auto.interrupted': "Run interrupted",
    'fx.auto.failed': "Run failed",
    'fx.auto.conflict': "Project changed before suggestions could be returned",
    'fx.auto.approval': "Verified edits are in the corresponding annotations. Open a blue review box and approve to update the source.",
    'fx.auto.unpublished': "The candidate is saved in the project history. Review it, then adjust and rerun the task.",
    'fx.auto.issues': "Review issues · {open} open / {fixed} verified",
    'fx.auto.fixed': "Verified closed",
    'fx.auto.open': "Open",
    'fx.auto.evidence': "Verification evidence",
    'fx.auto.criterion': "Verification criterion",
    'fx.auto.rounds': "Round history",
    'fx.auto.candidate': "Candidate edits",
    'fx.auto.noChange': "Keep the original",
    'fx.auto.clarify': "Needs clarification",
    'fx.auto.retry': "Run this task again",
    'fx.auto.submitted': "Review in manuscript",
    'fx.settingsPalette': 'Comfort palette',
    'fx.settingsPalette.ink': 'Warm ink',
    'fx.settingsPalette.pine': 'Pine',
    'fx.settingsPalette.dusk': 'Dusk',
    'fx.settingsWarmth': 'Warmth',
    'fx.settingsKeys': 'Shortcuts',
    'fx.settingsPlugins': 'Plugins',
    'fx.settingsLibrary': 'PaperRead',
    'fx.settingsModels': 'Model settings',
    'fx.settingsConnection': 'Configuration',
    'fx.settingsModel': 'Model',
    'fx.settingsModelNote': 'model name',
    'fx.settingsModelHint': 'model name',
    'fx.settingsApiBase': 'API base',
    'fx.settingsApiBaseNote': 'OpenAI-compatible endpoint',
    'fx.settingsApiBaseHint': 'OpenAI-compatible endpoint',
    'fx.settingsConcurrency': 'Concurrency',
    'fx.settingsConcurrencyNote': 'parallel paragraph batches, 1–8',
    'fx.settingsConcurrencyHint': 'parallel paragraph batches, 1–8',
    'fx.settingsGlossary': 'Glossary',
    'fx.settingsGlossaryNote': 'appended to translation prompts only',
    'fx.settingsGlossaryPh': 'One “english=中文” per line, e.g. model predictive control=模型预测控制',
    'fx.settingsGlossaryHint': 'appended to translation prompts only',
    'fx.settingsApiKey': 'API Key',
    'fx.settingsProvider': 'Service preset',
    'fx.settingsProviderCustom': 'Custom URL',
    'fx.settingsModelTestTitle': 'Model response test',
    'fx.settingsModelTestHint': 'Check response and writing format with a sample sentence. Testing uses this connection and may consume API credits.',
    'fx.settingsModelTestOne': 'Test current model',
    'fx.settingsModelTestAll': 'Test chat models',
    'fx.settingsModelTestKey': 'Enter an API key for this connection first.',
    'fx.settingsModelTestCatalog': 'Could not load the model list. Enter the exact model ID to test it directly.',
    'fx.settingsModelTestAccess': 'Key invalid or model access denied',
    'fx.settingsModelTestLimit': 'Rate or usage limit',
    'fx.settingsModelTestTimeout': 'Request timed out',
    'fx.settingsModelTestTruncated': 'Output limit reached',
    'fx.settingsModelTestRunning': 'Testing {done} / {total}',
    'fx.settingsModelTestStarting': 'Loading the connection and model list…',
    'fx.settingsModelTestWaiting': 'Waiting for result…',
    'fx.settingsModelTestPassed': 'Response received · Writing format passed',
    'fx.settingsModelTestFormat': 'Response received · Writing format failed',
    'fx.settingsModelTestFailed': 'Request failed',
    'fx.settingsModelTestTime': 'Response time',
    'fx.settingsDmxCn': 'DMXAPI · China',
    'fx.settingsDmxCom': 'DMXAPI · International',
    'fx.settingsDmxModelNote': 'Copy the exact model ID allowed by your DMXAPI token. Use a model that supports Chat Completions.',
    'fx.settingsDmxModelRequired': 'Enter the full DMXAPI model ID from its model catalog.',
    'fx.settingsDmxCnKey': 'Enter your DMXAPI China token, or use DMXAPI_API_KEY in the launch environment.',
    'fx.settingsDmxKey': 'Use a DMXAPI token issued for this site. To use environment variables, set both DMXAPI_BASE_URL and DMXAPI_API_KEY.',
    'fx.settingsDmxKeyPlaceholder': 'Enter the DMXAPI token for this site',
    'fx.settingsKeyPending': 'Unsaved',
    'fx.settingsApiKeyNote': 'leave blank to read DEEPSEEK_API_KEY env var',
    'fx.settingsApiKeyPh': 'Enter API key',
    'fx.settingsApiKeyStoredPh': 'Enter a new key to replace it',
    'fx.settingsApiKeyClear': 'Clear',
    'fx.settingsApiKeyShow': 'Show API Key',
    'fx.settingsApiKeyHide': 'Hide API Key',
    'fx.settingsKeyPresent': 'Configured',
    'fx.settingsKeyMissing': 'Missing',
    'fx.settingsKeySource': 'Source: {source}',
    'fx.settingsKeySourceEnv': 'Env var',
    'fx.settingsKeySourceSettings': 'Manual',
    'fx.settingsKeyEnvHint': 'Leave blank to use DEEPSEEK_API_KEY from environment.',
    'fx.settingsKeyNeverShown': '',
    'fx.settingsRefreshHint': '',
    'fx.settingsSave': 'Save',
    'fx.settingsSaving': 'Saving…',
    'fx.settingsSaved': 'Settings saved',
    'fx.settingsSaveFailed': 'Save failed: {message}',
    'fx.settingsLoadFailed': 'Could not load settings: {message}',
    'fx.settingsClose': 'Close',
    'fx.settingsLegal': 'Terms and privacy',
    'fx.settingsTerms': 'Software Terms',
    'fx.settingsPrivacy': 'Privacy and Data Notice',
    'fx.settingsSaveHint': 'Stored at ~/.paperthink/settings.json',
    'fx.settingsReadingSwitches': 'Reading & translation',
    'fx.settingsResearchField': 'Research field',
    'fx.settingsResearchFieldHelp': 'Optional. Translation infers the discipline from the paper and uses this preference to resolve ambiguous terms.',
    'fx.settingsResearchFieldPlaceholder': 'e.g. nonlinear control, system identification',
    'fx.settingsNeedModule': 'Settings module is not ready. Refresh the page and retry.',
    // --- shared -----------------------------------------------------------------
    'fx.loading': 'Loading…',
    'fx.processing': 'Working…',
    'fx.failed': 'Failed',
    'fx.retry': 'Retry',
    'fx.close': 'Close',
    'fx.jump': 'Jump',
    'fx.copy': 'Copy',
    'fx.copied': 'Copied',
    'fx.copyPath': 'Copy path',
    'fx.copiedPath': 'Path copied',
    'fx.copyFailed': 'Copy failed, select the text manually',
    'fx.unknown': 'unknown',
    'fx.none': 'none',
    'fx.jobCancel': 'Cancel',
    'fx.jobRunning': 'running',
    'fx.notAvailable': 'not available',
    'fx.needProject': 'Open a paper project first',
    'fx.needDoc': 'Open the paper document first',
    'fx.refreshHint': 'Refresh the page if the UI did not update.',
    'fx.optional': 'optional',
    'fx.itemCount': '{n} item(s)',
    // --- ROUND2: selection translation from the document model ------------------
    'fx.selectionWhole': 'Whole-sentence translation',
    'fx.selectionWholeTip': 'The selection was partial; the whole sentence was translated with formulas preserved',
    'fx.selectionMulti': '{n} sentences',
    'fx.selectionModel': 'Formulas rebuilt from the source',
    'fx.selectionFallback': 'No matching document sentence; fell back to plain-text translation',
    'fx.selectionSentenceN': 'Sentence {n}',
    'fx.selectionEmptyMapped': 'No sentence to translate',
    'fx.selectionTruncated': 'Selection too long; only the first {n} sentences were translated',
    'fx.wordCountEn': '{words} words · {chars} chars',
    'fx.wordCountZh': '{zh} chars ({chars} total)',
    'fx.wordCountMix': '{total} words/chars ({words} EN + {zh} CJK)',
    'fx.wordCountChars': '{chars} chars',
    // --- usage stats & activity heatmap -----------------------------------------
    'fx.statsTitle': 'Statistics',
    'fx.statsLoading': 'Reading local statistics…',
    'fx.statsLoadError': 'Local statistics could not be read.',
    'fx.statsTabToday': 'Today',
    'fx.statsTabWeek': 'Last 7 days',
    'fx.statsTabMonth': 'Last 30 days',
    'fx.statsTabAll': 'All',
    'fx.statsTodayLabel': 'Paper time today',
    'fx.statsWeekLabel': 'Paper time in the last 7 days',
    'fx.statsMonthLabel': 'Paper time in the last 30 days',
    'fx.statsAllLabel': 'Total paper time',
    'fx.statsRuleTip': 'Active PDF and project time counts as reading and writing respectively. Earlier records count as writing. Tracking pauses when the app is minimized or in the background.\nSome older records contain durations without specific hours. Those durations count toward the total, so the sum of the hourly chart may be lower.',
    'fx.statsRuleTitle': 'How time is counted',
    'fx.statsHour': 'h',
    'fx.statsMin': 'min',
    'fx.statsSec': 's',
    'fx.statsSubToday': '{patches} merged · {notes} annotations',
    'fx.statsSubPeriod': '{days} active days · {patches} merged · {notes} annotations',
    'fx.statsActivityTitle': 'Activity',
    'fx.statsActivitySummary': 'Past year · {active} active days · {cur}-day streak · Best {max} days',
    'fx.statsToolbarBtn': 'Today {time}',
    'fx.statsToolbarEmpty': 'Stats',
    'fx.statsToolbarTip': 'View today & past-year writing/review statistics',
    'fx.statsNoActivity': 'No activity',
    'fx.statsProjectTotal': 'Total paper time · {time}',
    'fx.statsProjectBreakdown': 'Today: {today} · Last 7 days: {week}',
    'fx.statsProjectUnavailable': 'Paper time is temporarily unavailable',
    'fx.statsProjectLoading': 'Loading paper time',
    'fx.statsMonthSuffix': '',
    'fx.statsHourlyTitle': '24-hour distribution',
    'fx.statsHourlyTotalTitle': '24-hour slot totals',
    'fx.statsHourlyPeak': 'Peak {range} · {time}',
    'fx.statsHourlyEmpty': 'No hourly data yet',
    'fx.statsPopDuration': 'Total time',
    'fx.statsPopHourlyDuration': 'Slot time',
    'fx.statsPopHourlyTotal': 'Slot total',
    'fx.statsDateFmt': '{y}-{m}-{d}',
    // --- ROUND2: diff "hide deleted" view ---------------------------------------
    'fx.diffAccepted': 'Accepted view',
    'fx.diffDeletedHiddenHint': 'Deletions are hidden in the “accepted view”',
    // --- ROUND2: right-side AI chat panel ---------------------------------------
    'fx.chat': 'Chat',
    'fx.chatTitle': 'Paper chat',
    'fx.chatSubtitle': 'Answers grounded in the paper context',
    'fx.chatOpen': 'Open AI chat',
    'fx.chatClose': 'Close chat',
    'fx.chatOpenHint': 'Open the right sidebar to ask AI about this paper.',
    'fx.chatCloseHint': 'Collapse the AI sidebar to continue reading.',
    'fx.chatClear': 'Clear chat',
    'fx.chatClearConfirm': 'Clear the conversation for this document?',
    'fx.chatClearConfirmShort': 'Confirm?',
    'fx.chatSend': 'Send',
    'fx.chatStop': 'Stop',
    'fx.chatInputPh': 'Ask about the paper… (Enter to send, Shift+Enter for a new line)',
    'fx.chatModel': 'Model',
    'fx.chatModelLoading': 'Loading models…',
    'fx.chatThinking': 'Thinking…',
    'fx.chatStreaming': 'Generating…',
    'fx.chatWaiting': 'Waiting for the response…',
    'fx.chatEmpty': 'Ask questions about the paper; selecting text in the reader adds it as context automatically.',
    'fx.chatEmptyExample': 'Try: explain the selected passage / what this formula means / limitations of this section’s method.',
    'fx.chatError': 'Chat failed: {message}',
    'fx.chatErrorNoKey': 'Set the API key for the selected service under Settings → Model settings.',
    'fx.chatErrorHttp': 'Chat service error: {message}',
    'fx.chatErrorNetwork': 'Network error. Check your connection and retry.',
    'fx.chatEmptyReply': 'The model ended the response without returning an answer. Retry or choose a different model.',
    'fx.chatResponseTimeout': 'Timed out waiting for the model. Please retry.',
    'fx.chatRetry': 'Retry',
    'fx.chatStopped': 'Generation stopped',
    'fx.chatCleared': 'Conversation cleared',
    'fx.chatHistoryPerDoc': 'Conversations are kept per document',
    'fx.chatHistorySwitched': 'Switched to this document’s conversation history',
    'fx.chatContext': 'Context',
    'fx.chatContextSelection': 'Selection',
    'fx.chatContextSection': 'Current section',
    'fx.chatContextPaper': 'Paper',
    'fx.chatContextRemove': 'Remove',
    'fx.chatContextLine': 'line {n}',
    'fx.chatContextNone': 'No text selected',
    'fx.chatContextHint': 'Select text in the reader to add it to the context',
    'fx.chatContextRemoved': 'Selection context removed',
    'fx.chatSectionChip': 'Section: {text}',
    'fx.chatSelectionChip': 'Context: {text}',
    'fx.chatContextChipTitle': 'The current selection and section are sent with every message',
    'fx.chatExpandContext': 'Show context',
    'fx.chatCollapseContext': 'Hide context',
    'fx.chatModelSaveFailed': 'Could not save the model setting: {message}',
    'fx.chatYou': 'You',
    'fx.chatAI': 'AI',
    'fx.chatCopy': 'Copy',
    'fx.chatCopied': 'Copied',
    'fx.chatNeedProject': 'Open a paper project first',
    'fx.chatKeyMissingBanner': 'API key missing — chat is unavailable',
    'fx.chatNoModels': 'No models available',
    'fx.chatSelectModel': 'Select model',
    'fx.chatScrollBottom': 'Back to bottom',
    'fx.chatAssistantError': 'Generation failed',
    'fx.chatUsageTokens': '{n} tokens',
    // --- ROUND3: minimal selection popup / word dictionary ---------------------
    'fx.dictLoading': 'Looking up…',
    // --- ROUND3: settings font-size steppers -----------------------------------
    'fx.settingsFonts': 'Font size',
    'fx.settingsReaderMargins': 'Reading margins',
    'fx.settingsMarginLeft': 'Left',
    'fx.settingsMarginRight': 'Right',
    'fx.settingsResetMargins': 'Restore defaults',
    'fx.settingsMarginsHelp': 'Margins shrink proportionally in narrow windows to leave space for the text.',
    'fx.settingsReaderFont': 'Reader text size',
    'fx.settingsUiFont': 'Interface text size',
    'fx.settingsReaderFontHint': 'Paper body, translations, captions (12–24 px) — applies immediately',
    'fx.settingsUiFontHint': 'Toolbar, outline, annotations and chat UI text (12–18 px)',
    'fx.fontPx': '{n} px',
    'fx.fontDecrease': 'Decrease',
    'fx.fontIncrease': 'Increase',
    'fx.fontReset': 'Reset',
    // --- ROUND3: chat privacy (memory only) ------------------------------------
    'fx.chatNoPersist': 'Conversation is kept in memory only; closing the panel or switching documents clears it',
    'fx.chatProvider.deepseek': 'DeepSeek',
    'fx.chatProvider.openai': 'OpenAI · GPT',
    'fx.chatProvider.anthropic': 'Anthropic · Claude',
    'fx.chatProvider.gemini': 'Google · Gemini',
    'fx.chatProvider.other': 'Other available models',
    'fx.chatProvider.current': 'Current model',
    'fx.chatEffort': 'Reasoning effort',
    'fx.chatModelReasoning': 'Reasoning effort for {model}',
    'fx.chatEffort.auto': 'Auto',
    'fx.chatEffort.none': 'Off',
    'fx.chatEffort.low': 'Low',
    'fx.chatEffort.medium': 'Medium',
    'fx.chatEffort.high': 'High',
    'fx.chatEffort.xhigh': 'Extra High',
    'fx.chatEffort.max': 'Max',
    'fx.chatClearedOnSwitch': 'Document changed — conversation cleared',
    // --- ROUND4: VS Code Codex/Copilot-style chat panel ------------------------
    'fx.chatNew': 'New chat',
    'fx.chatTodayAt': 'Today {time}',
    'fx.chatProcessed': 'Processed in {n}s',
    'fx.chatResponding': 'Responding…',
    'fx.chatStillWaiting': 'Still waiting for the model to respond…',
    'fx.chatElapsed': 'Elapsed {n}s',
    'fx.chatEmptySubtitle': 'Select text in the paper to add it as context automatically',
    'fx.chatMode': 'Chat mode',
    'fx.chatMode.chat': 'Ask',
    'fx.chatMode.writing': 'Write',
    'fx.chatModelBack': '‹ Back to models',
    'fx.writingTitle': 'Start with annotations',
    'fx.writingIntro': 'Add a sentence or paragraph annotation in the paper. Use the composer for instructions that apply to the whole round.',
    'fx.writingWorkspace': 'Paper writing workspace',
    'fx.writingWorkspaceLocal': 'Prepare replies to the current paper’s annotations and your additional instructions.',
    'fx.writingWorkflow': 'Read notes → Submit replies → Review in paper',
    'fx.writingPracticeLocal': 'Practice history stays in the sample project. No model connection is needed.',
    'fx.writingPracticeTitle': 'Practice editing a sample paper',
    'fx.writingPracticeIntro': 'Run the sample note in Discussion. Open the blue review mark in the paper to approve and merge the change.',
    'fx.writingPracticeRequest': 'Please name the two effects in the last sentence of Discussion.',
    'fx.writingPracticeAction': 'Generate a sample suggestion',
    'fx.writingPracticeResponse': 'Sample suggestion',
    'fx.writingInput': 'Add shared instructions for this round, such as preserving equations and citations…',
    'fx.writingHistory': 'Writing history',
    'fx.writingHistoryEmpty': 'This project has no writing conversations yet.',
    'fx.writingConnecting': 'Connecting to the writing service',
    'fx.writingReading': 'Reading annotations and source',
    'fx.writingReadingContext': 'Reading additional material requested by the model',
    'fx.writingGenerating': 'Waiting for the model to draft review suggestions',
    'fx.writingCheckingFormat': 'Requesting a new reply in the review format',
    'fx.writingPreparing': 'Checking anchors and submitting replies',
    'fx.writingReceiving': 'Receiving the model response',
    'fx.writingElapsed': 'Elapsed {time}',
    'fx.writingWorkingCount': 'Reviewing {n} annotations',
    'fx.writingConnectionQuiet': 'No recent status from the writing service. Still waiting for an update.',
    'fx.writingModelWaiting': 'The local writing service is connected. Waiting for the model to respond.',
    'fx.writingRequestActive': 'The local writing service is connected and the request is still in progress.',
    'fx.writingLongWait': 'The request is still open. You can keep waiting or click Stop.',
    'fx.writingInterrupted': 'The writing request ended early. You can retry.',
    'fx.writingLegacy': 'Earlier writing draft · {files} files, {changes} changes',
    'fx.writingBefore': 'Before',
    'fx.writingAfter': 'Proposed source',
    'fx.writingRemoved': 'Remove the source above',
    'fx.writingLegacyNote': 'This draft is from the earlier workflow. Add an annotation in the paper to submit it for review.',
    'fx.writingQueue': '{n} notes awaiting AI review',
    'fx.writingRunNotes': 'Review pending notes',
    'fx.writingDefaultRequest': 'Review the pending annotations in the paper and submit a reply for each.',
    'fx.writingSubmitted': '{n} replies submitted this round',
    'fx.writingRemaining': '{n} notes still need a reply. Check their annotations before trying again.',
    'fx.writingAtLine': 'line {n}',
    'fx.writingGoReview': 'Locate pending review',
    'fx.writingApplied': 'Written · Original source backed up',
    'fx.chatSuggestion1': 'Explain the selected passage',
    'fx.chatSuggestion2': 'What does this formula mean?',
    'fx.chatSuggestion3': 'Limitations of this section’s method',
    'fx.chatContextChip': 'Context: selection · {text}',
  };

  function ensureDict() {
    if (!PR.dict) PR.dict = { zh: {}, en: {} };
    if (!PR.dict.zh) PR.dict.zh = {};
    if (!PR.dict.en) PR.dict.en = {};
    return PR.dict;
  }

  /**
   * Merge the feature dictionary into PR.dict. i18n.js may load after this file
   * (filename order puts i18n.js last) or may replace PR.dict wholesale, so this is
   * idempotent and re-runs whenever the marker is gone.
   */
  function mergeFeatureDict() {
    var dict = ensureDict();
    if (dict.__fxFeatureDictMerged) return;
    Object.assign(dict.zh, ZH);
    Object.assign(dict.en, EN);
    dict.__fxFeatureDictMerged = true;
  }

  PR.__featureDict = { zh: ZH, en: EN };
  mergeFeatureDict();

  /** Localized feature label with {param} interpolation. */
  PR.tf = function (key, params) {
    mergeFeatureDict();
    var label;
    try {
      label = typeof PR.t === 'function' ? PR.t(key) : key;
    } catch (error) {
      label = key;
    }
    if (label == null || label === '') label = key;
    label = String(label);
    if (params) {
      label = label.replace(/\{(\w+)\}/g, function (match, name) {
        return params[name] != null ? String(params[name]) : match;
      });
    }
    return label;
  };

  /* ================================================================
   * 2. Feature runtime namespace
   * ================================================================ */

  var fx = (PR.fx = PR.fx || {});
  fx.version = 1;

  fx.cls = function () {
    var out = [];
    for (var i = 0; i < arguments.length; i++) {
      var value = arguments[i];
      if (value) out.push(String(value));
    }
    return out.join(' ');
  };

  /* ---------- render context normalization ---------- */

  /** App state snapshot; accepts fctx = {state, actions} or the snapshot itself. */
  fx.state = function (fctx) {
    if (!fctx) return {};
    if (fctx.state && typeof fctx.state === 'object') return fctx.state;
    return fctx;
  };

  /** Actions object of the App store (may be empty when the App has no actions). */
  fx.actions = function (fctx) {
    if (fctx && fctx.actions && typeof fctx.actions === 'object') return fctx.actions;
    var state = fx.state(fctx);
    if (state && state.actions && typeof state.actions === 'object') return state.actions;
    return {};
  };

  fx.has = function (fctx, name) {
    try {
      return typeof fx.actions(fctx)[name] === 'function';
    } catch (error) {
      return false;
    }
  };

  fx.act = function (fctx, name) {
    var actions = fx.actions(fctx);
    var fn = actions[name];
    if (typeof fn !== 'function') return undefined;
    var args = Array.prototype.slice.call(arguments, 2);
    try {
      return fn.apply(actions, args);
    } catch (error) {
      return undefined;
    }
  };

  /** First existing action among `names`; returns true when one was invoked. */
  fx.actAny = function (fctx, names, args) {
    for (var i = 0; i < names.length; i++) {
      if (fx.has(fctx, names[i])) {
        fx.act.apply(fx, [fctx, names[i]].concat(args || []));
        return true;
      }
    }
    return false;
  };

  /* ---------- state slice readers ---------- */

  fx.doc = function (fctx) {
    if (fctx && fctx.doc) return fctx.doc;
    var state = fx.state(fctx);
    return state.doc || state.document || null;
  };

  fx.project = function (fctx) {
    if (fctx && fctx.project) return fctx.project;
    return fx.state(fctx).project || null;
  };

  fx.projectRoot = function (fctx) {
    var project = fx.project(fctx);
    return (project && project.root) || '';
  };

  fx.relPath = function (fctx) {
    var state = fx.state(fctx);
    var doc = fx.doc(fctx);
    var project = fx.project(fctx);
    return state.relPath || (doc && doc.relPath) || (project && project.mainRelPath) || '';
  };

  fx.mode = function (fctx) {
    var state = fx.state(fctx);
    return (fctx && fctx.mode) || state.mode || 'read';
  };

  fx.activeSectionId = function (fctx) {
    var state = fx.state(fctx);
    if (state.activeSectionId) return state.activeSectionId;
    if (typeof state.activeSection === 'string' && state.activeSection) return state.activeSection;
    if (state.selection && state.selection.sectionId) return state.selection.sectionId;
    if (state.activeSection && state.activeSection.id) return state.activeSection.id;
    return null;
  };

  fx.errorText = function (error) {
    if (!error) return '';
    var message = error.message || error.msg || String(error);
    return String(message);
  };

  /* ---------- prefs ---------- */

  /**
   * Preferences. Keys owned by client-reader (persisted by its loadPrefs):
   * showZh, showSentences, onlyChanges, tocCollapsed, gutter, serif.
   * Feature-private keys below are persisted separately by this module in
   * localStorage 'paperread.featurePrefs' because client-reader's loader only
   * restores its own DEFAULT_PREFS keys.
   */
  fx.prefDefaults = {
    showZh: false,
    showSentences: true,
    selectionTranslate: true,
    onlyChanges: false,
    autoTranslate: true,
    /* ROUND2 (client-reader persists them): diff accepted view + chat column */
    hideDeleted: false,
    chatOpen: false,
    /** compatibility alias for the earlier task description */
    sentenceHover: true,
  };
  fx.FEATURE_PREF_KEYS = ['selectionTranslate', 'autoTranslate', 'chatOpen'];
  fx.FEATURE_PREFS_STORE = 'paperread.featurePrefs';
  fx._prefOverrides = {};

  (function loadPrivatePrefs() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      var raw = window.localStorage.getItem(fx.FEATURE_PREFS_STORE);
      if (!raw) return;
      var stored = JSON.parse(raw);
      if (!stored || typeof stored !== 'object') return;
      for (var i = 0; i < fx.FEATURE_PREF_KEYS.length; i++) {
        var key = fx.FEATURE_PREF_KEYS[i];
        if (stored[key] !== undefined) fx._prefOverrides[key] = !!stored[key];
      }
    } catch (error) {
      /* storage unavailable: defaults apply */
    }
  })();

  function savePrivatePrefs() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      var payload = {};
      for (var i = 0; i < fx.FEATURE_PREF_KEYS.length; i++) {
        var key = fx.FEATURE_PREF_KEYS[i];
        payload[key] = fx._prefOverrides[key] !== undefined ? !!fx._prefOverrides[key] : !!fx.prefDefaults[key];
      }
      window.localStorage.setItem(fx.FEATURE_PREFS_STORE, JSON.stringify(payload));
    } catch (error) {
      /* persistence is best effort */
    }
  }

  fx.isPrivatePref = function (key) {
    return fx.FEATURE_PREF_KEYS.indexOf(key) >= 0;
  };

  fx.prefs = function (fctx) {
    var state = fx.state(fctx);
    var prefs = state.prefs || (fctx && fctx.prefs) || {};
    /* App state is authoritative; the local overrides are only a fallback for keys the App
     * does not manage (or when actions.* is unavailable). This order prevents a stale local
     * override from masking a newer store pref (e.g. chatOpen/uiFontSize). */
    var merged = Object.assign({}, fx.prefDefaults, fx._prefOverrides);
    for (var key in prefs) {
      if (Object.prototype.hasOwnProperty.call(prefs, key) && prefs[key] !== undefined) merged[key] = prefs[key];
    }
    return merged;
  };

  /** Persist a preference through the App store; falls back to a window event. */
  fx.setPref = function (fctx, key, value) {
    var privateKey = fx.isPrivatePref(key);
    var acted = fx.actAny(fctx, ['setPref', 'setPreference', 'updatePref', 'patchPrefs'], [key, value]);
    if (acted) {
      /* App state is authoritative for every key it manages (30-state persists unknown
       * feature prefs too), so drop any stale local override. */
      delete fx._prefOverrides[key];
    } else {
      fx._prefOverrides[key] = value;
      if (privateKey) savePrivatePrefs();
      try {
        window.dispatchEvent(new CustomEvent('paperread:set-pref', { detail: { key: key, value: value } }));
      } catch (error) {
        /* older browsers: ignore */
      }
    }
    fx.emit('prefs', { key: key, value: value });
    return true;
  };

  /* ---------- translation / annotations / diff state slices ---------- */

  fx.translationCache = {};

  fx.cacheGet = function (docHash) {
    if (!docHash) return null;
    return fx.translationCache[docHash] || null;
  };

  fx.cachePut = function (docHash, map) {
    if (!docHash || !map) return null;
    fx.translationCache[docHash] = map;
    return map;
  };

  /**
   * Chinese map (unitId -> zh). Tolerates:
   *   - plain map { unitId: zh }
   *   - { map: {..} }
   *   - { [docHash]: {..} } keyed by the current doc hash
   */
  fx.zhMapOf = function (fctx) {
    var state = fx.state(fctx);
    var translation = state.translation || null;
    var doc = fx.doc(fctx);
    var hash = doc && doc.hash;
    var map = {};
    if (translation && typeof translation === 'object') {
      if (translation.units && typeof translation.units === 'object') {
        map = translation.units;
      } else if (translation.map && typeof translation.map === 'object') {
        map = translation.map;
      } else if (hash && translation[hash] && typeof translation[hash] === 'object') {
        map = translation[hash];
      } else {
        map = translation;
      }
    }
    var cached = fx.cacheGet(hash);
    if (cached) {
      // local cache fills gaps only, App state always wins
      for (var key in cached) {
        if (Object.prototype.hasOwnProperty.call(cached, key) && map[key] == null) map[key] = cached[key];
      }
    }
    return map;
  };

  fx.annotationsOf = function (fctx) {
    var state = fx.state(fctx);
    var list = state.annotations || state.annotationList || (state.annotation && state.annotation.list) || [];
    return Array.isArray(list) ? list : [];
  };

  fx.diffOf = function (fctx) {
    var state = fx.state(fctx);
    return state.diff || state.diffResult || null;
  };

  /* ---------- local state writers (App action first, bus fallback) ---------- */

  fx.setTranslation = function (fctx, map, docHash) {
    fx.cachePut(docHash, map);
    var acted = fx.actAny(fctx, ['setTranslation', 'setTranslations', 'setZhMap', 'setTranslationMap'], [map, docHash]);
    fx.emit('translation', { docHash: docHash, map: map, viaApp: acted });
    return acted;
  };

  fx.setAnnotations = function (fctx, list) {
    var acted = fx.actAny(fctx, ['setAnnotations', 'setAnnotationList', 'replaceAnnotations'], [list]);
    fx.emit('annotations', { list: list, viaApp: acted });
    return acted;
  };

  fx.setDiff = function (fctx, result) {
    var acted = fx.actAny(fctx, ['setDiff', 'setDiffResult'], [result]);
    fx.emit('diff', { result: result, viaApp: acted });
    return acted;
  };

  /* ---------- tiny event bus ---------- */

  fx._handlers = {};

  fx.on = function (name, handler) {
    if (typeof handler !== 'function') return function () {};
    var list = fx._handlers[name] || (fx._handlers[name] = []);
    list.push(handler);
    return function () {
      var index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    };
  };

  fx.emit = function (name, payload) {
    var list = fx._handlers[name];
    if (!list || !list.length) return;
    var copy = list.slice();
    for (var i = 0; i < copy.length; i++) {
      try {
        copy[i](payload);
      } catch (error) {
        /* listeners must never break the emitter */
      }
    }
  };

  fx.toast = function (message, kind) {
    if (!message) return;
    fx.emit('toast', { message: String(message), kind: kind || 'info' });
  };

  fx.toastFor = function (fctx, message, kind) {
    if (!message) return;
    var acted = fx.actAny(fctx, ['toast', 'setToast', 'showToast'], [String(message), kind || 'info']);
    if (!acted) fx.toast(message, kind);
  };

  /* ---------- React hooks used by the feature modules ---------- */

  /** Re-render helper: subscribe to an fx bus event. */
  fx.useSignal = function (name) {
    var pair = React.useState(0);
    var bump = pair[1];
    React.useEffect(
      function () {
        return fx.on(name, function () {
          bump(function (value) {
            return value + 1;
          });
        });
      },
      [name],
    );
    return pair[0];
  };

  fx.usePrefs = function (fctx) {
    fx.useSignal('prefs');
    return fx.prefs(fctx);
  };

  /** Keep a ref with the newest value for use inside long-lived listeners. */
  fx.useLatest = function (value) {
    var ref = React.useRef(value);
    ref.current = value;
    return ref;
  };

  /* ---------- clipboard ---------- */

  fx.copyText = function (text, hostEl) {
    var value = String(text == null ? '' : text);
    var attempts = [];
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        attempts.push(
          navigator.clipboard.writeText(value).then(
            function () {
              return true;
            },
            function () {
              return false;
            },
          ),
        );
      }
    } catch (error) {
      /* ignore */
    }
    return Promise.all(attempts)
      .then(function (results) {
        if (results.length && results[0]) return true;
        if (!hostEl || typeof document === 'undefined') return false;
        try {
          var area = document.createElement('textarea');
          area.value = value;
          area.setAttribute('readonly', 'readonly');
          area.style.position = 'absolute';
          area.style.left = '-9999px';
          hostEl.appendChild(area);
          area.select();
          var ok = document.execCommand('copy');
          hostEl.removeChild(area);
          return !!ok;
        } catch (error) {
          return false;
        }
      })
      .catch(function () {
        return false;
      });
  };

  /* ================================================================
   * 3. Document model helpers (blocks / sections / plain text lookup)
   * ================================================================ */

  var model = (fx.model = {});

  function sectionLabel(section) {
    if (!section) return '';
    if (section.number && section.title) return section.number + ' ' + section.title;
    return section.title || section.number || '';
  }

  function walkBlocks(blocks, section, sectionPath, out) {
    if (!Array.isArray(blocks)) return;
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i];
      if (!block || typeof block !== 'object') continue;
      out.push({ block: block, section: section || null, sectionPath: sectionPath || [] });
      if (block.t === 'theorem' && Array.isArray(block.blocks)) {
        walkBlocks(block.blocks, section, sectionPath, out);
      }
      if (block.t === 'list' && Array.isArray(block.items)) {
        for (var j = 0; j < block.items.length; j++) {
          var item = block.items[j];
          if (item && Array.isArray(item.blocks)) walkBlocks(item.blocks, section, sectionPath, out);
        }
      }
    }
  }

  /** Flat list of {block, section, sectionPath} in document order (nested blocks included). */
  model.iterBlocks = function (doc) {
    var out = [];
    if (!doc) return out;
    walkBlocks(doc.rootBlocks, null, [], out);
    if (doc.meta && doc.meta.abstract && Array.isArray(doc.meta.abstract.blocks)) {
      walkBlocks(doc.meta.abstract.blocks, null, ['Abstract'], out);
    }
    function walkSections(sections, parentPath) {
      if (!Array.isArray(sections)) return;
      for (var i = 0; i < sections.length; i++) {
        var section = sections[i];
        if (!section) continue;
        var path = parentPath.concat([sectionLabel(section)]);
        walkBlocks(section.blocks, section, path, out);
        walkSections(section.children, path);
      }
    }
    walkSections(doc.sections, []);
    return out;
  };

  model.sectionLabel = sectionLabel;

  model.findEntry = function (doc, blockId) {
    if (!doc || !blockId) return null;
    var list = model.iterBlocks(doc);
    for (var i = 0; i < list.length; i++) {
      if (list[i].block && list[i].block.id === blockId) return list[i];
    }
    return null;
  };

  model.findBlock = function (doc, blockId) {
    var entry = model.findEntry(doc, blockId);
    return entry ? entry.block : null;
  };

  model.findSection = function (doc, sectionId) {
    if (!doc || !sectionId) return null;
    var found = null;
    function walk(sections) {
      if (!Array.isArray(sections) || found) return;
      for (var i = 0; i < sections.length; i++) {
        var section = sections[i];
        if (!section) continue;
        if (section.id === sectionId) {
          found = section;
          return;
        }
        walk(section.children);
      }
    }
    walk(doc.sections);
    return found;
  };

  function runsText(runs) {
    if (!Array.isArray(runs)) return '';
    var out = [];
    for (var i = 0; i < runs.length; i++) {
      var run = runs[i];
      if (!run || typeof run !== 'object') continue;
      switch (run.k) {
        case 'text':
          out.push(run.v || '');
          break;
        case 'math':
          out.push(' ' + (run.tex || '') + ' ');
          break;
        case 'ref':
        case 'cite':
          out.push(run.text || '');
          break;
        case 'img':
          out.push(run.alt || '');
          break;
        case 'br':
          out.push(' ');
          break;
        case 'raw':
          out.push(run.v || '');
          break;
        default:
          if (Array.isArray(run.children)) out.push(runsText(run.children));
          break;
      }
    }
    return out.join('');
  }

  /** Plain text of a block for search / annotation quotes. */
  model.blockPlainText = function (block) {
    if (!block || typeof block !== 'object') return '';
    switch (block.t) {
      case 'p':
      case 'heading':
        return runsText(block.runs);
      case 'figure':
      case 'table':
        return runsText(block.captionRuns);
      case 'list':
        return (block.items || [])
          .map(function (item) {
            return runsText(item && item.runs);
          })
          .join(' ');
      case 'theorem':
        return (block.blocks || [])
          .map(function (child) {
            return model.blockPlainText(child);
          })
          .join(' ');
      case 'code':
        return String(block.text || '');
      case 'bibliography':
        return (block.items || [])
          .map(function (item) {
            return runsText(item && item.runs);
          })
          .join(' ');
      case 'eq':
        return (block.items || [])
          .map(function (item) {
            return String((item && item.tex) || '');
          })
          .join(' ');
      default:
        return runsText(block.runs);
    }
  };

  function normalizeText(value) {
    return String(value || '')
      .replace(/⟦[A-Z]\d+⟧/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /** Find the block whose plain text contains `quote` (used when DOM carries no block id). */
  model.findBlockByText = function (doc, quote) {
    var needle = normalizeText(quote);
    if (!needle) return null;
    var entries = model.iterBlocks(doc);
    var i;
    for (i = 0; i < entries.length; i++) {
      if (!entries[i].block || !entries[i].block.id) continue;
      if (normalizeText(model.blockPlainText(entries[i].block)).indexOf(needle) >= 0) return entries[i].block;
    }
    var short = needle.slice(0, Math.min(48, needle.length));
    if (short.length < 8) return null;
    for (i = 0; i < entries.length; i++) {
      if (!entries[i].block || !entries[i].block.id) continue;
      if (normalizeText(model.blockPlainText(entries[i].block)).indexOf(short) >= 0) return entries[i].block;
    }
    return null;
  };

  model.sectionPathOf = function (doc, blockId) {
    var entry = model.findEntry(doc, blockId);
    if (entry) return entry.sectionPath.slice();
    return [];
  };

  /* ================================================================
   * 4. DOM helpers (reader pane lookups; never writes outside own nodes)
   * ================================================================ */

  var dom = (fx.dom = {});

  var READER_SELECTORS = [
    '[data-paperread-reader]',
    '[data-pr-reader]',
    '.pr-reader',
    '.__pr_reader',
    '.__pr_doc',
    '.__pr_body',
    '.pr-readerpane',
    '.pr-doc',
  ].join(',');

  function cssEscape(value) {
    var text = String(value == null ? '' : value);
    try {
      if (typeof window !== 'undefined' && window.CSS && typeof window.CSS.escape === 'function') {
        return window.CSS.escape(text);
      }
    } catch (error) {
      /* ignore */
    }
    return text.replace(/[^a-zA-Z0-9_-]/g, function (ch) {
      return '\\' + ch;
    });
  }

  dom.cssEscape = cssEscape;

  dom.queryReader = function () {
    if (typeof document === 'undefined') return null;
    try {
      return document.querySelector(READER_SELECTORS);
    } catch (error) {
      return null;
    }
  };

  /** True when the node is inside the paper reading pane (or inside a known sentence/block span). */
  dom.isInReader = function (node) {
    if (!node || typeof document === 'undefined') return false;
    var el = node.nodeType === 1 ? node : node.parentElement || null;
    var reader = dom.queryReader();
    while (el && el !== document.body && el.nodeType === 1) {
      if (reader && (el === reader || reader.contains(el))) return true;
      if (
        el.hasAttribute('data-pr-selectable') ||
        el.hasAttribute('data-sid') ||
        el.hasAttribute('data-block-id') ||
        el.hasAttribute('data-blockid') ||
        el.hasAttribute('data-bid') ||
        el.hasAttribute('data-paperread-block')
      ) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  };

  dom.closestBlockId = function (node) {
    if (!node) return null;
    var el = node.nodeType === 1 ? node : node.parentElement || null;
    while (el && el !== document.body && el.nodeType === 1) {
      var attrs = ['data-block-id', 'data-blockid', 'data-bid', 'data-paperread-block'];
      for (var i = 0; i < attrs.length; i++) {
        var value = el.getAttribute(attrs[i]);
        if (value) return value;
      }
      el = el.parentElement;
    }
    return null;
  };

  dom.blockTextFromNode = function (node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    while (el && el !== document.body && el.nodeType === 1) {
      if (dom.closestBlockId(el)) {
        try {
          return String(el.textContent || '').replace(/\s+/g, ' ').trim();
        } catch (error) {
          return '';
        }
      }
      el = el.parentElement;
    }
    return '';
  };

  dom.findBlockEl = function (blockId) {
    if (!blockId || typeof document === 'undefined') return null;
    var escaped = cssEscape(blockId);
    var selectors = [
      '[data-block-id="' + escaped + '"]',
      '[data-blockid="' + escaped + '"]',
      '[data-bid="' + escaped + '"]',
      '[data-paperread-block="' + escaped + '"]',
    ];
    for (var i = 0; i < selectors.length; i++) {
      try {
        var found = document.querySelector(selectors[i]);
        if (found) return found;
      } catch (error) {
        /* ignore malformed selector */
      }
    }
    return null;
  };

  dom.findSectionEl = function (sectionId) {
    if (!sectionId || typeof document === 'undefined') return null;
    var escaped = cssEscape(sectionId);
    var selectors = [
      '[data-pr-sec="' + escaped + '"]',
      '[data-section-id="' + escaped + '"]',
      '[data-sec-id="' + escaped + '"]',
      '[data-sectionid="' + escaped + '"]',
      '[id="sec:' + escaped + '"]',
      '[id="section-' + escaped + '"]',
    ];
    for (var i = 0; i < selectors.length; i++) {
      try {
        var found = document.querySelector(selectors[i]);
        if (found) return found;
      } catch (error) {
        /* ignore */
      }
    }
    return null;
  };

  const flashTimers = new WeakMap();
  dom.flash = function (el, className = 'prfx-flash') {
    if (!el || !el.classList) return;
    const previous = flashTimers.get(el);
    if (previous) {
      window.clearTimeout(previous.timer);
      el.classList.remove(previous.className);
      el.getBoundingClientRect(); // Commit the removal so repeated clicks replay the pulse.
    }
    el.classList.add(className);
    const timer = window.setTimeout(function () {
      el.classList.remove(className);
      flashTimers.delete(el);
    }, 1700);
    flashTimers.set(el, { timer, className });
  };

  dom.jumpToBlock = function (blockId) {
    var context = PR.appContext;
    var jumped = false;
    if (context && typeof context.scrollToBlock === 'function') {
      try {
        jumped = !!context.scrollToBlock(blockId);
      } catch (error) {
        jumped = false;
      }
    }
    var el = dom.findBlockEl(blockId);
    if (!jumped && el) {
      try {
        el.scrollIntoView({ behavior: PR.motion.scroll(), block: 'center' });
      } catch (error) {
        try {
          el.scrollIntoView();
        } catch (error2) {
          /* ignore */
        }
      }
      jumped = true;
    }
    if (el) dom.flash(el);
    return jumped;
  };

  dom.jumpToSection = function (sectionId) {
    var context = PR.appContext;
    var jumped = false;
    if (context && typeof context.scrollToSection === 'function') {
      try {
        jumped = !!context.scrollToSection(sectionId);
      } catch (error) {
        jumped = false;
      }
    }
    var el = dom.findSectionEl(sectionId);
    if (!jumped && el) {
      try {
        el.scrollIntoView({ behavior: PR.motion.scroll(), block: 'start' });
      } catch (error) {
        try {
          el.scrollIntoView();
        } catch (error2) {
          /* ignore */
        }
      }
      jumped = true;
    }
    if (el) dom.flash(el);
    return jumped;
  };

  /* ================================================================
   * 5. UI primitives adapter (PR components when present, h() fallback)
   * ================================================================ */

  var ui = (fx.ui = {});

  /**
   * Select: PR.Select primitive ({value,onChange,options:[{value,label}],title}).
   * Falls back to a native <select> so the feature still works without the primitive.
   */
  ui.select = function (props) {
    var p = props || {};
    var options = Array.isArray(p.options) ? p.options : [];
    if (typeof PR.Select === 'function') {
      return h(PR.Select, {
        value: p.value == null ? '' : String(p.value),
        onChange: function (value) {
          if (typeof p.onChange === 'function') p.onChange(value);
        },
        options: options.map(function (option) {
          return { value: option.value == null ? '' : String(option.value), label: option.label == null ? String(option.value) : option.label };
        }),
        title: p.title || undefined,
        disabled: !!p.disabled,
        placeholder: p.placeholder,
      });
    }
    return h(
      'select',
      {
        className: fx.cls('prfx-select', p.className),
        value: p.value == null ? '' : String(p.value),
        disabled: !!p.disabled,
        'data-pr-hint': p.title || undefined,
        'aria-label': p.label || undefined,
        onChange: function (event) {
          if (typeof p.onChange === 'function') p.onChange(event.target.value);
        },
      },
      options.map(function (option, index) {
        return h(
          'option',
          { key: 'prfx-opt-' + index, value: option.value == null ? '' : String(option.value), disabled: !!option.disabled },
          option.label == null ? String(option.value) : option.label,
        );
      }),
    );
  };

  /** Checkbox / toggle. Prefers PR.Toggle ({checked,onChange,label}) then PR.Checkbox. */
  ui.toggle = function (props) {
    var p = props || {};
    if (typeof PR.Toggle === 'function') {
      return h(PR.Toggle, {
        checked: !!p.checked,
        onChange: function (value) {
          if (typeof p.onChange === 'function') p.onChange(!!value);
        },
        label: p.label,
        disabled: !!p.disabled,
        title: p.title,
      });
    }
    if (typeof PR.Checkbox === 'function') {
      return h(PR.Checkbox, {
        checked: !!p.checked,
        onChange: function (value) {
          if (typeof p.onChange === 'function') p.onChange(!!value);
        },
        label: p.label,
        disabled: !!p.disabled,
      });
    }
    return h(
      'label',
      { className: fx.cls('prfx-check', p.className), 'data-pr-hint': p.title || undefined },
      h('input', {
        type: 'checkbox',
        checked: !!p.checked,
        disabled: !!p.disabled,
        onChange: function (event) {
          if (typeof p.onChange === 'function') p.onChange(!!event.target.checked);
        },
      }),
      h('span', { className: 'prfx-check-label' }, p.label),
    );
  };

  ui.checkbox = ui.toggle;

  ui.button = function (props, children) {
    var p = props || {};
    var content = children != null ? children : p.children;
    if (typeof PR.Button === 'function') {
      var buttonProps = {
        variant: p.variant || (p.primary ? 'primary' : p.danger ? 'danger' : undefined),
        size: p.size || (p.small ? 'sm' : undefined),
        icon: p.icon,
        disabled: !!p.disabled,
        title: p.title,
        hintDetail: p.hintDetail,
        className: p.className,
        onClick: typeof p.onClick === 'function' ? p.onClick : undefined,
      };
      return h(PR.Button, buttonProps, content);
    }
    var merged = Object.assign({}, p);
    merged.type = merged.type || 'button';
    merged.className = fx.cls('prfx-btn', p.className, p.primary ? 'prfx-btn-primary' : '', p.danger ? 'prfx-btn-danger' : '');
    if (!merged.onClick) delete merged.onClick;
    delete merged.primary;
    delete merged.danger;
    delete merged.children;
    merged['data-pr-hint'] = p.title || undefined;
    merged['data-pr-hint-detail'] = p.hintDetail || undefined;
    delete merged.title;
    delete merged.hintDetail;
    return h('button', merged, content);
  };

  ui.iconButton = function (props, children) {
    var p = props || {};
    var content = children != null ? children : p.children;
    if (typeof PR.IconButton === 'function') {
      return h(PR.IconButton, {
        icon: p.icon,
        title: p.title,
        hintDetail: p.hintDetail,
        active: !!p.active,
        size: p.size,
        className: p.className,
        disabled: !!p.disabled,
        onClick: typeof p.onClick === 'function' ? p.onClick : undefined,
      });
    }
    var merged = Object.assign({}, p);
    merged.type = merged.type || 'button';
    merged.className = fx.cls('prfx-iconbtn', p.className);
    delete merged.children;
    merged['data-pr-hint'] = p.title || undefined;
    merged['data-pr-hint-detail'] = p.hintDetail || undefined;
    merged['aria-label'] = p['aria-label'] || p.title || undefined;
    delete merged.title;
    delete merged.hintDetail;
    return h('button', merged, content);
  };

  ui.spinner = function (props) {
    var p = props || {};
    if (typeof PR.Spinner === 'function') return h(PR.Spinner, { size: p.size });
    return h('span', { className: fx.cls('prfx-spin', p.className), 'aria-label': PR.tf('fx.loading') });
  };

  /** Icon by name when the PR.Icon primitive exists; plain text fallback otherwise. */
  ui.icon = function (name, fallback) {
    if (typeof PR.Icon === 'function') {
      try {
        return h(PR.Icon, { name: name });
      } catch (error) {
        /* fall through */
      }
    }
    return h('span', { className: 'prfx-icon-fallback', 'aria-hidden': 'true' }, fallback || '');
  };

  ui.progressBar = function (props) {
    var p = props || {};
    var total = Math.max(0, Number(p.total) || 0);
    var done = Math.max(0, Number(p.done) || 0);
    if (done > total) done = total;
    var pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return h(
      'div',
      { className: fx.cls('prfx-progress', p.className), 'data-pr-hint': p.title || undefined, role: 'progressbar', 'aria-valuenow': done, 'aria-valuemin': 0, 'aria-valuemax': total },
      h('div', { className: 'prfx-progress-bar', style: { width: pct + '%' } }),
    );
  };

  ui.field = function (props) {
    var p = props || {};
    if (typeof PR.Field === 'function') {
      return h(PR.Field, { label: p.label, hint: p.hint, children: p.children });
    }
    return h(
      'div',
      { className: fx.cls('prfx-field', p.className) },
      h('div', { className: 'prfx-label' }, p.label),
      p.children,
      p.hint ? h('div', { className: 'prfx-hint' }, p.hint) : null,
    );
  };

  ui.muted = function (text) {
    return h('span', { className: 'prfx-muted' }, text);
  };

  /* ================================================================
   * 6. Shared components: modal shell + toast host
   * ================================================================ */

  /**
   * Modal shell: PR.Modal primitive ({open,title,onClose,children,footer,width}) when
   * present, otherwise the local themed fallback (same props).
   */
  fx.Modal = function FxModal(props) {
    var p = props || {};
    if (typeof PR.Modal === 'function') {
      return h(
        PR.Modal,
        { open: p.open !== false, title: p.title, onClose: p.onClose, footer: p.footer, width: p.width, className: p.className },
        p.children,
      );
    }
    return h(fx.FallbackModal, p);
  };

  fx.FallbackModal = function FxFallbackModal(props) {
    var p = props || {};
    React.useEffect(
      function () {
        if (typeof p.onClose !== 'function') return undefined;
        function onKeyDown(event) {
          if (event.key === 'Escape') {
            event.stopPropagation();
            p.onClose();
          }
        }
        document.addEventListener('keydown', onKeyDown);
        return function () {
          document.removeEventListener('keydown', onKeyDown);
        };
      },
      [p.onClose],
    );
    return h(
      'div',
      {
        className: 'prfx-modal-backdrop',
        onMouseDown: function (event) {
          if (event.target === event.currentTarget && typeof p.onClose === 'function') p.onClose();
        },
      },
      h(
        'div',
        { className: fx.cls('prfx-modal', p.className), role: 'dialog', 'aria-modal': 'true', style: p.width ? { width: p.width } : undefined },
        h(
          'div',
          { className: 'prfx-modal-head' },
          h('div', { className: 'prfx-modal-title' }, p.title),
          typeof p.onClose === 'function'
            ? h('button', { type: 'button', className: 'prfx-iconbtn', 'data-pr-hint': PR.tf('fx.close'), 'aria-label': PR.tf('fx.close'), onClick: p.onClose }, '×')
            : null,
        ),
        h('div', { className: 'prfx-modal-body' }, p.children),
        p.footer ? h('div', { className: 'prfx-modal-foot' }, p.footer) : null,
      ),
    );
  };

  fx.ToastHost = function FxToastHost() {
    var pair = React.useState([]);
    var items = pair[0];
    var setItems = pair[1];
    var seqRef = React.useRef(0);
    var timerRef = React.useRef([]);

    React.useEffect(function () {
      var timers = timerRef.current;
      var off = fx.on('toast', function (payload) {
        if (!payload || !payload.message) return;
        seqRef.current += 1;
        var item = { id: 'fx-toast-' + seqRef.current, message: payload.message, kind: payload.kind || 'info' };
        setItems(function (previous) {
          return previous.concat([item]).slice(-4);
        });
        var timer = window.setTimeout(function () {
          setItems(function (previous) {
            return previous.filter(function (entry) {
              return entry.id !== item.id;
            });
          });
        }, 2800);
        timers.push(timer);
      });
      return function () {
        off();
        for (var i = 0; i < timers.length; i++) window.clearTimeout(timers[i]);
        timers.length = 0;
      };
    }, []);

    if (!items.length) return null;
    return h(
      'div',
      { className: 'prfx-toast-wrap', 'aria-live': 'polite' },
      items.map(function (item) {
        return h(
          'div',
          {
            key: item.id,
            className: fx.cls('prfx-toast', item.kind === 'error' ? 'prfx-toast-error' : item.kind === 'success' ? 'prfx-toast-ok' : ''),
          },
          item.message,
        );
      }),
    );
  };

  /* ================================================================
   * 7. Feature registration + per-slot error boundary
   * ================================================================ */

  /**
   * Feature-level error boundary: a render crash inside one feature slot must not
   * replace the whole reader page. Reports kind 'render-error' through the host's
   * clientReport channel (same mechanism as PR.reportClient).
   */
  fx.Boundary = class FxBoundary extends React.Component {
    constructor(props) {
      super(props);
      this.state = { error: null };
    }
    static getDerivedStateFromError(error) {
      return { error: error || new Error('feature render error') };
    }
    componentDidCatch(error, info) {
      var label = (this.props && this.props.label) || 'feature';
      PR.warn('feature ' + label + ' crashed', error);
      try {
        PR.reportClient('render-error', label, {
          message: String((error && error.message) || error),
          stack: String((error && error.stack) || '').slice(0, 2400),
          componentStack: String((info && info.componentStack) || '').slice(0, 2400),
        });
      } catch (reportError) {
        /* diagnostics are best effort */
      }
    }
    render() {
      if (this.state.error) {
        return h(
          'span',
          { className: 'prfx-muted prfx-small', 'data-pr-hint': String((this.state.error && this.state.error.message) || '') },
          '[' + ((this.props && this.props.label) || 'feature') + ': ' + PR.tf('fx.failed') + ']',
        );
      }
      return this.props.children;
    }
  };

  /** Wrap a feature slot node in the boundary above. */
  fx.guard = function (label, node) {
    return h(fx.Boundary, { label: label }, node);
  };

  fx.registerFeature = function (id, spec) {
    var feature = Object.assign({ id: id }, spec || {});
    var registry = PR.features;
    if (Array.isArray(registry)) {
      for (var i = 0; i < registry.length; i++) {
        if (registry[i] && registry[i].id === id) {
          registry[i] = feature;
          return feature;
        }
      }
      registry.push(feature);
      return feature;
    }
    if (!registry || typeof registry !== 'object') {
      registry = {};
      PR.features = registry;
    }
    registry[id] = feature;
    return feature;
  };

  /** Latest fctx seen by a feature slot (fallback when a hook is called without one). */
  fx._latest = null;

  /** <style> node with all feature CSS (rendered once by 80-selection's overlay). */
  fx.styleNode = function () {
    return h('style', { key: 'prfx-css' }, fx.css.join('\n'));
  };

  /* ================================================================
   * 8. Feature stylesheet (theme tokens only for colors)
   *
   * ROUND3: all text sizes are em so the reader/TOC/panels/chat follow the
   * client-reader UI tier (`--pr-ui-font-size` on .pr-root); no amber anywhere
   * (diff colours are owned by client-reader 70-styles); chat math containers never
   * scroll (85-chat.js measures and zooms display formulas to fit) and inline math
   * keeps baseline alignment instead of sitting high above the text.
   * ================================================================ */

  fx.css = [];

  fx.css.push(
    // ---- layout primitives ----
    '.prfx-btn{display:inline-flex;align-items:center;gap:.4em;border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:6px;padding:.32em .7em;font-size:.93em;line-height:1.4;cursor:pointer;white-space:nowrap}',
    '.prfx-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
    '.prfx-btn:disabled{opacity:.55;cursor:not-allowed}',
    '.prfx-btn-primary{border-color:var(--dsw-alias-brand-primary,#3b6ef6);background:var(--dsw-alias-brand-primary,#3b6ef6);color:#fff}',
    '.prfx-btn-primary:hover:not(:disabled){filter:brightness(1.06);background:var(--dsw-alias-brand-primary,#3b6ef6)}',
    '.prfx-btn-danger{color:var(--dsw-alias-state-error-primary,#d93026);border-color:var(--dsw-alias-state-error-primary,#d93026)}',
    '.prfx-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:1.9em;height:1.9em;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);cursor:pointer;font-size:1em;line-height:1}',
    '.prfx-iconbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-iconbtn:disabled{opacity:.5;cursor:not-allowed}',
    '.prfx-icon-fallback{font-size:.95em;line-height:1}',
    '.prfx-muted{color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-hint{color:var(--dsw-alias-label-secondary,#5f6672);font-size:.85em;line-height:1.5;margin-top:.2em}',
    '.prfx-label{font-size:.85em;font-weight:600;color:var(--dsw-alias-label-secondary,#5f6672);margin-bottom:.2em}',
    '.prfx-row{display:flex;align-items:center;gap:.5em;flex-wrap:wrap}',
    '.prfx-col{display:flex;flex-direction:column;gap:.5em}',
    '.prfx-sep{height:1px;background:var(--dsw-alias-border-l1,#e6e9ef);margin:.5em 0}',
    // ---- form controls ----
    '.prfx-select{border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:6px;padding:.3em .5em;font-size:.93em;max-width:100%;font-family:inherit}',
    '.prfx-select:focus{outline:2px solid var(--dsw-alias-brand-primary,#3b6ef6);outline-offset:1px}',
    '.prfx-input,.prfx-textarea{border:1px solid var(--dsw-alias-border-l2,#d0d7de);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:6px;padding:.4em .5em;font-size:.93em;width:100%;box-sizing:border-box;font-family:inherit}',
    '.prfx-textarea{min-height:5.5em;resize:vertical;line-height:1.55}',
    '.prfx-input:focus,.prfx-textarea:focus{outline:2px solid var(--dsw-alias-brand-primary,#3b6ef6);outline-offset:1px}',
    '.prfx-check{display:inline-flex;align-items:center;gap:.4em;font-size:.93em;cursor:pointer;user-select:none;white-space:nowrap}',
    '.prfx-check input{accent-color:var(--dsw-alias-brand-primary,#3b6ef6);margin:0}',
    '.prfx-field{display:flex;flex-direction:column;gap:.15em;margin-bottom:.65em}',
    // ---- progress + badges ----
    '.prfx-progress{position:relative;height:6px;border-radius:999px;background:var(--dsw-alias-bg-layer-2,#eef1f5);overflow:hidden;min-width:90px;flex:1 1 90px}',
    '.prfx-progress-bar{height:100%;background:var(--dsw-alias-brand-primary,#3b6ef6);transition:width .25s ease}',
    '.prfx-badge{display:inline-flex;align-items:center;gap:.3em;border-radius:999px;padding:.06em .55em;font-size:.85em;background:var(--dsw-alias-bg-layer-2,#eef1f5);color:var(--dsw-alias-label-secondary,#5f6672);white-space:nowrap}',
    '.prfx-badge-err{background:var(--dsw-alias-state-error-primary,#d93026);color:#fff}',
    '.prfx-chip{display:inline-flex;align-items:center;gap:.35em;border:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2329);border-radius:999px;padding:.12em .6em;font-size:.85em;cursor:pointer;white-space:nowrap}',
    '.prfx-chip:hover{border-color:var(--dsw-alias-brand-primary,#3b6ef6)}',
    // ---- modal ----
    '.prfx-modal-backdrop{position:fixed;inset:0;z-index:1200;background:rgba(15,20,30,.38);display:flex;align-items:flex-start;justify-content:center;padding:8vh 16px 16px;overflow:auto}',
    '.prfx-modal{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid var(--dsw-alias-border-l1,#e6e9ef);border-radius:12px;box-shadow:0 18px 50px rgba(10,15,25,.28);width:min(560px,100%);max-height:84vh;display:flex;flex-direction:column;overflow:hidden;font-size:1em}',
    '.prfx-modal-head{display:flex;align-items:center;justify-content:space-between;gap:.75em;padding:.75em 1em;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e9ef)}',
    '.prfx-modal-title{font-size:1em;font-weight:600}',
    '.prfx-modal-body{padding:.85em 1em;overflow:auto;display:flex;flex-direction:column;gap:.15em}',
    '.prfx-modal-foot{display:flex;align-items:center;justify-content:flex-end;gap:.5em;padding:.6em 1em;border-top:1px solid var(--dsw-alias-border-l1,#e6e9ef)}',
    // ---- toast ----
    '.prfx-toast-wrap{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:1500;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none;font-size:1em}',
    '.prfx-toast{max-width:70vw;background:var(--dsw-alias-bg-layer-2,#2b3340);color:var(--dsw-alias-label-primary,#fff);border:1px solid var(--dsw-alias-border-l2,#4a5363);border-radius:8px;padding:.45em .9em;font-size:.93em;box-shadow:0 8px 24px rgba(10,15,25,.3)}',
    '.prfx-toast-error{border-color:var(--dsw-alias-state-error-primary,#d93026)}',
    '.prfx-toast-ok{border-color:var(--dsw-alias-state-success-primary,#1a7f37)}',
    // ---- spinner ----
    '.prfx-spin{display:inline-block;width:1em;height:1em;border:2px solid var(--dsw-alias-border-l2,#c7cdd8);border-top-color:var(--dsw-alias-brand-primary,#3b6ef6);border-radius:50%;animation:prfx-spin .8s linear infinite}',
    '@keyframes prfx-spin{to{transform:rotate(360deg)}}',
    // ---- ROUND3 E: minimal selection popup (above annotation workspace overlay) ----
    '.prfx-selpop{position:fixed;z-index:1450;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:9px;box-shadow:0 12px 36px rgba(10,15,25,.26);padding:.55em .7em .5em;display:flex;flex-direction:column;gap:.4em;font-size:1em}',
    '.prfx-selpop-close{position:absolute;top:2px;right:4px;width:1.2em;height:1.2em;display:flex;align-items:center;justify-content:center;border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);font-size:.8em;line-height:1;cursor:pointer;border-radius:4px;padding:0}',
    '.prfx-selpop-close:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-selpop-loading{display:flex;align-items:center;gap:.4em;color:var(--dsw-alias-label-secondary,#5f6672);font-size:.9em;min-height:1.6em;padding-right:1.2em}',
    '.prfx-selpop-text{display:flex;flex-direction:column;gap:.3em;max-height:min(42vh,300px);overflow:auto;padding-right:.15em}',
    '.prfx-selpop-zh{font-size:.98em;line-height:1.7;white-space:normal;word-break:break-word;overflow-wrap:anywhere}',
    '.prfx-selpop-zh .katex{font-size:1em}',
    '.prfx-selpop-zh .katex-display{margin:.2em 0;overflow-x:auto;overflow-y:hidden}',
    '.prfx-selpop-zh .pr-math-display{display:block;text-align:center;overflow-x:auto}',
    '.prfx-selpop-err{color:var(--dsw-alias-state-error-primary,#d93026);font-size:.9em;line-height:1.5}',
    '.prfx-selpop-actions{display:flex;align-items:center;justify-content:flex-end;gap:.3em}',
    // ---- subtle bottom-corner live word count pill for active text selection ----
    '.prfx-wordcount{position:fixed;bottom:14px;right:20px;z-index:1110;pointer-events:none;user-select:none;padding:4px 11px;border-radius:999px;background:rgba(255,255,255,.78);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border:1px solid rgba(15,23,42,.08);box-shadow:0 2px 10px rgba(15,23,42,.06);color:var(--dsw-alias-label-secondary,#5c6573);font-family:var(--pr-sans,sans-serif);font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;opacity:.9;animation:pr-fade .12s ease}',
    '.prfx-wordcount-with-chat{right:calc(var(--pr-chat-space,360px) + 20px)}',
    'body[data-ds-dark-theme] .prfx-wordcount{background:rgba(27,30,36,.78);border-color:rgba(255,255,255,.1);box-shadow:0 2px 12px rgba(0,0,0,.25)}',
    // ---- minimalist writing-time statistics card & 52-week blue activity heatmap ----
    '.prfx-stats-card{width:100%;display:flex;flex-direction:column;gap:17px;padding:4px 0 6px}',
    '.prfx-stats-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:9px}',
    '.prfx-stats-loading{display:flex;align-items:center;justify-content:center;gap:12px;min-height:140px;color:var(--dsw-alias-label-secondary,#5c6573)}',
    '.prfx-stats-seg{position:relative;display:inline-grid;grid-template-columns:repeat(4,minmax(0,1fr));padding:4px;border-radius:12px;background:var(--dsw-alias-bg-layer-2,#f1f3f6);max-width:100%;isolation:isolate}',
    '.prfx-stats-seg-slider{position:absolute;top:4px;bottom:4px;inset-inline-start:4px;width:calc((100% - 8px) / 4);transform:translateX(calc(var(--pr-stats-seg-position) * 100%));pointer-events:none;z-index:-1}',
    '.prfx-stats-seg-slider:dir(rtl){transform:translateX(calc(var(--pr-stats-seg-position) * -100%))}',
    '.prfx-stats-seg-pill{display:block;height:100%;border-radius:8px;background:var(--dsw-alias-bg-base,#fff);box-shadow:0 1px 4px #0f172a1a,0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary,#2f6feb) 11%,transparent)}',
    '.prfx-stats-seg-btn{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5c6573);font:inherit;font-size:.83em;font-weight:500;padding:7px clamp(7px,1.35vw,15px);min-height:34px;border-radius:8px;cursor:pointer;line-height:1.2;white-space:nowrap}',
    '.prfx-stats-seg-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6feb);outline-offset:-2px}',
    '.prfx-stats-seg-btn:hover{color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-stats-seg-on{color:var(--dsw-alias-label-primary,#1f2329);font-weight:650}',
    '@media(max-width:520px){.prfx-stats-seg{width:100%}.prfx-stats-seg-btn{padding:6px 3px;font-size:.8em}}',
    '.prfx-stats-hero{display:flex;flex-direction:column;gap:8px}',
    '.prfx-stats-period-data{display:flex;flex-direction:column;gap:8px}',
    '.prfx-stats-labelrow{display:inline-flex;align-items:center;gap:6px;font-size:.9em;color:var(--dsw-alias-label-secondary,#5c6573)}',
    '.prfx-stats-info{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;border:1px solid var(--dsw-alias-border-l2,#cbd5e1);font-size:10px;font-style:normal;color:var(--dsw-alias-label-secondary,#5c6573);cursor:help;line-height:1}',
    '.prfx-stats-bignum{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;font-variant-numeric:tabular-nums;line-height:1.1;margin:2px 0}',
    '.prfx-stats-num{font-size:2.75em;font-weight:700;letter-spacing:-.025em;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-stats-unit{font-size:.95em;font-weight:500;color:var(--dsw-alias-label-secondary,#5c6573);margin-right:8px}',
    '.prfx-stats-sub{font-size:.88em;color:var(--dsw-alias-label-secondary,#5c6573);font-variant-numeric:tabular-nums}',
    '.prfx-stats-divider{height:1px;background:var(--dsw-alias-border-l1,#e5e7eb);width:100%}',
    '.prfx-stats-activity{display:flex;flex-direction:column;gap:10px}',
    '.prfx-stats-act-title{font-size:1.05em;font-weight:700;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-stats-act-sub{font-size:.85em;color:var(--dsw-alias-label-secondary,#5c6573);font-variant-numeric:tabular-nums}',
    '.prfx-heatmap-wrap{overflow-x:auto;padding-bottom:2px;position:relative}',
    '.prfx-heatmap-stage{position:relative}',
    '.prfx-heatmap-inner{display:inline-flex;flex-direction:column;gap:5px;min-width:100%}',
    '.prfx-heatmap-months{position:relative;height:16px;font-size:11px;color:var(--dsw-alias-label-secondary,#64748b);user-select:none}',
    '.prfx-heatmap-month{position:absolute;top:0;white-space:nowrap}',
    '.prfx-heatmap-grid{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,10px);grid-auto-columns:10px;gap:3px;padding:3px 2px}',
    '.prfx-hm-cell{position:relative;width:10px;height:10px;border-radius:2.5px;background:#ebedf0;transition:transform .1s ease,box-shadow .1s ease;cursor:pointer}',
    '.prfx-hm-cell:hover,.prfx-hm-cell-active{transform:scale(1.26);z-index:3;box-shadow:0 0 0 1.8px var(--dsw-alias-bg-base,#fff),0 0 0 3.3px rgba(47,111,235,.68)}',
    '.prfx-hm-empty{background:transparent;pointer-events:none;cursor:default}',
    '.prfx-hm-l1{background:#c6dcfb}',
    '.prfx-hm-l2{background:#7ab2f7}',
    '.prfx-hm-l3{background:#3a84f0}',
    '.prfx-hm-l4{background:#175cd3}',
    'body[data-ds-dark-theme] .prfx-hm-cell{background:#252a35}',
    'body[data-ds-dark-theme] .prfx-hm-empty{background:transparent}',
    'body[data-ds-dark-theme] .prfx-hm-l1{background:#1b3556}',
    'body[data-ds-dark-theme] .prfx-hm-l2{background:#224f8c}',
    'body[data-ds-dark-theme] .prfx-hm-l3{background:#2f6fd1}',
    'body[data-ds-dark-theme] .prfx-hm-l4{background:#5294ff}',
    // ---- floating card popover for activity heatmap & 24h curve ----
    '.prfx-stats-pop{position:absolute;z-index:40;pointer-events:none;box-sizing:border-box;width:max-content;min-width:min(216px,100%);max-width:min(288px,100%);padding:12px 16px;border-radius:14px;background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid var(--dsw-alias-border-l1,#e8ecf2);box-shadow:0 12px 32px rgba(15,23,42,.13),0 2px 6px rgba(15,23,42,.05);display:flex;flex-direction:column;gap:8px;transform:translate(-50%,-100%);animation:pr-fade .1s ease;white-space:nowrap}',
    'body[data-ds-dark-theme] .prfx-stats-pop{box-shadow:0 14px 36px rgba(0,0,0,.45),0 2px 8px rgba(0,0,0,.25);border-color:var(--dsw-alias-border-l2,#353b48)}',
    '.prfx-stats-pop-total{margin-left:auto;font-size:1.24em;font-weight:700;line-height:1.25}',
    '.prfx-stats-pop-head{display:flex;align-items:baseline;justify-content:space-between;gap:4px 18px;flex-wrap:wrap;font-variant-numeric:tabular-nums;font-size:.96em;font-weight:600;color:var(--dsw-alias-label-primary,#1f2329);letter-spacing:-.01em}',
    '.prfx-stats-pop-row{display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:.86em;line-height:1.4}',
    '.prfx-stats-pop-left{display:inline-flex;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary,#64748b)}',
    '.prfx-stats-pop-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary,#2f6feb);flex:none}',
    '.prfx-stats-pop-dot-muted{background:var(--dsw-alias-border-l2,#cbd5e1)}',
    '.prfx-stats-pop-val{font-weight:600;color:var(--dsw-alias-label-primary,#1f2329);font-variant-numeric:tabular-nums}',
    '.prfx-stats-pop-val-muted{font-weight:500;color:var(--dsw-alias-label-secondary,#64748b)}',
    '.prfx-stats-pop-sep{height:1px;background:var(--dsw-alias-border-l1,#eef1f6);margin:1px 0}',
    '.prfx-stats-pop-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:.8em;color:var(--dsw-alias-label-secondary,#64748b);font-variant-numeric:tabular-nums}',
    // ---- compact sidebar translation status + hover tooltip + settings switches ----
    '.prfx-side-tx{display:flex;flex-direction:column;gap:5px}',
    '.prfx-side-tx-row{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:.82em;line-height:1.35}',
    '.prfx-side-tx-label{color:var(--dsw-alias-label-secondary,#5c6573);font-weight:500}',
    '.prfx-side-tx-count{color:var(--dsw-alias-label-secondary,#5c6573);font-family:var(--pr-mono,monospace);font-size:.92em;font-variant-numeric:tabular-nums;margin-left:auto}',
    '.prfx-side-tx-bar{width:100%}',
    '.prfx-badge-retry{cursor:pointer;font:inherit;font-size:.86em;border:1px solid rgba(217,48,38,.35);display:inline-flex;align-items:center;gap:3px;transition:background .12s ease,border-color .12s ease,transform .08s ease}',
    '.prfx-badge-retry:hover:not(:disabled){background:rgba(217,48,38,.16);border-color:rgba(217,48,38,.65)}',
    '.prfx-badge-retry:active:not(:disabled){transform:scale(.97)}',
    '.prfx-err-retry{display:block;width:100%;text-align:left;padding:5px 8px;border-radius:7px;border:1px solid rgba(217,48,38,.32);background:rgba(217,48,38,.06);font:inherit;cursor:pointer;transition:background .12s ease,border-color .12s ease}',
    '.prfx-err-retry:hover{background:rgba(217,48,38,.12);border-color:rgba(217,48,38,.6)}',
    // ---- 24-hour smooth spline area chart inside StatsCard ----
    '.prfx-hourly{display:flex;flex-direction:column;gap:6px;margin-top:4px}',
    '.prfx-hourly-head{display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap;font-size:.82em;color:var(--dsw-alias-label-secondary,#5c6573);font-variant-numeric:tabular-nums}',
    '.prfx-hourly-hover{color:var(--dsw-alias-brand-primary,#2f6feb);font-weight:600}',
    '.prfx-hourly-stage{position:relative;width:100%}',
    '.prfx-hourly-svg{width:100%;height:132px;display:block;overflow:visible}',
    '.prfx-hourly-gridline{stroke:var(--dsw-alias-border-l1,#e5e7eb);stroke-width:1;stroke-dasharray:3 3}',
    '.prfx-hourly-crosshair{stroke:rgba(47,111,235,.32);stroke-width:1;stroke-dasharray:3 3}',
    '.prfx-hourly-axis{stroke:var(--dsw-alias-border-l1,#e5e7eb);stroke-width:1}',
    '.prfx-hourly-stroke{fill:none;stroke:var(--dsw-alias-brand-primary,#2f6feb);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '.prfx-hourly-xlabel{font-size:10.5px;fill:var(--dsw-alias-label-secondary,#64748b);font-variant-numeric:tabular-nums;user-select:none}',
    '.prfx-hourly-dot-halo{fill:rgba(47,111,235,.18)}',
    '.prfx-hourly-dot{fill:var(--dsw-alias-brand-primary,#2f6feb);stroke:var(--dsw-alias-bg-base,#fff);stroke-width:2}',
    '.prfx-hourly-hit{fill:transparent;cursor:crosshair}',
    '.prfx-dict{display:flex;flex-direction:column;gap:.18em;padding-right:1em;max-height:min(46vh,320px);overflow:auto}',
    '.prfx-dict-head{display:flex;align-items:baseline;gap:.45em;flex-wrap:wrap}',
    '.prfx-dict-word{font-size:1.08em;font-weight:600}',
    '.prfx-dict-phonetic{font-size:.88em;color:var(--dsw-alias-label-secondary,#5f6672);font-family:ui-monospace,SFMono-Regular,Consolas,monospace}',
    '.prfx-dict-pos{font-size:.85em;color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-dict-meanings{list-style:none;margin:.15em 0 0;padding:0;display:flex;flex-direction:column;gap:.12em}',
    '.prfx-dict-meaning{font-size:.95em;line-height:1.6}',
    '.prfx-dict-meaning-pos{color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-dict-domain{margin:.2em 0 0;font-size:.95em;line-height:1.6;color:var(--dsw-alias-label-primary,#1f2329)}',
    // ---- annotation panel + items ----
    '.prfx-anno-panel{display:flex;flex-direction:column;gap:.5em;padding:.5em .6em;min-height:0;font-size:1em}',
    '.prfx-anno-head{display:flex;align-items:center;gap:.4em;justify-content:space-between;flex-wrap:wrap;position:sticky;top:0;z-index:1;padding:.35em 0;background:var(--dsw-alias-bg-layer-1)}',
    '.prfx-anno-group-title{font-size:.85em;font-weight:600;color:var(--dsw-alias-label-secondary,#5f6672);margin:.35em 0 .1em}',
    '.prfx-anno-item{border:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-1,#fff);border-radius:8px;padding:.5em .6em;display:flex;flex-direction:column;gap:.3em;font-size:.93em}',
    '.prfx-anno-item:hover{border-color:var(--dsw-alias-border-l2,#d0d7de)}',
    '.prfx-anno-quote{font-size:.85em;line-height:1.5;color:var(--dsw-alias-label-secondary,#5f6672);border-left:2px solid var(--dsw-alias-border-l2,#d0d7de);padding-left:.5em;max-height:4.5em;overflow:auto;white-space:pre-wrap}',
    '.prfx-anno-note{white-space:pre-wrap;word-break:break-word;line-height:1.55}',
    '.prfx-anno-sugg{white-space:pre-wrap;word-break:break-word;line-height:1.55;color:var(--dsw-alias-label-secondary,#5f6672);background:var(--dsw-alias-bg-layer-2,#f2f4f7);border-radius:6px;padding:.3em .5em}',
    '.prfx-anno-meta{display:flex;align-items:center;gap:.4em;flex-wrap:wrap;font-size:.85em;color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-anno-actions{display:flex;align-items:center;gap:.35em;justify-content:flex-end;flex-wrap:wrap}',
    '.prfx-anno-empty{color:var(--dsw-alias-label-secondary,#5f6672);font-size:.93em;line-height:1.6;padding:.5em .1em}',
    // ---- full-featured annotation workspace overlay + bilingual preview + side stash ----
    '.prfx-anno-overlay{position:fixed;top:0;bottom:0;left:0;right:0;z-index:1150;background:rgba(15,20,30,.32);display:flex;align-items:center;justify-content:center;padding:24px 20px;box-sizing:border-box;overflow:auto}',
    '.prfx-anno-overlay-with-chat{right:calc(var(--pr-chat-space,360px) + 6px)}',
    '.prfx-anno-dialog{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid var(--dsw-alias-border-l1,#e6e9ef);border-radius:14px;box-shadow:0 20px 60px rgba(10,15,25,.28);width:min(980px,100%);max-height:90vh;display:flex;flex-direction:column;overflow:hidden;font-size:1em}',
    '.prfx-anno-dialog-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:.65em;padding:.75em 1.1em;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e9ef)}',
    '.prfx-anno-dialog-titlewrap{display:flex;align-items:center;gap:.55em;min-width:0;flex-wrap:wrap}',
    '.prfx-anno-dialog-title{font-size:1.05em;font-weight:600;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-anno-dirty-badge{font-size:.78em;padding:.08em .5em;border-radius:999px;background:var(--dsw-alias-bg-layer-2,#eef1f5);color:var(--dsw-alias-brand-primary,#2f6feb);font-weight:600}',
    '.prfx-anno-dialog-head-actions{display:flex;align-items:center;gap:.4em;flex:none}',
    '.prfx-anno-dialog-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:.95em 1.15em;display:flex;flex-direction:column;gap:.8em}',
    '.prfx-anno-dialog :is(.prfx-anno-pane,.prfx-textarea,.prfx-ai-card,.prfx-anno-ctxpara){background:var(--pr-anno-field-fill,var(--dsw-alias-bg-overlay,#fff));border-radius:10px}',
    '.prfx-anno-dialog :is(.prfx-anno-pane,.prfx-textarea,.prfx-anno-ctxpara){border-color:var(--pr-anno-field-border,var(--dsw-alias-border-l2,#d0d7de))}',
    '.prfx-anno-dialog-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:.6em;padding:.7em 1.15em;border-top:1px solid var(--dsw-alias-border-l1,#e6e9ef);flex-wrap:wrap}',
    '.prfx-anno-foot-left{display:flex;align-items:center;gap:.45em;font-size:.82em;color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-anno-foot-right{display:flex;align-items:center;gap:.5em;margin-left:auto}',
    '.prfx-anno-bilingual{display:flex;flex-direction:column;gap:.55em;user-select:text}',
    '.prfx-anno-dual{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}',
    '.prfx-anno-pane{border:1px solid;padding:.75em .95em;min-width:0;display:flex;flex-direction:column;gap:.35em;user-select:text}',
    '.prfx-anno-equation{max-height:36vh;overflow:auto;font-size:var(--pr-font-size,16px)}',
    '.prfx-anno-equation .katex-display{min-width:max-content}',
    '.prfx-anno-equation-source{font-family:var(--pr-mono,monospace);font-size:.88em;text-align:left;white-space:pre-wrap}',
    '.prfx-anno-pane-tag{font-size:.74em;font-weight:600;letter-spacing:.03em;color:var(--dsw-alias-label-secondary,#64748b);user-select:none}',
    '.prfx-anno-bilingual-head{display:flex;align-items:center;justify-content:space-between;gap:.5em;margin-bottom:.45em}',
    '.prfx-anno-en{font-family:var(--pr-serif,Georgia,serif);font-size:max(16px,var(--pr-font-size,16px));line-height:1.75;color:var(--dsw-alias-label-primary,#1f2329);margin:0;white-space:pre-wrap;word-break:break-word;text-align:justify;text-justify:inter-ideograph;hyphens:auto;user-select:text}',
    '.prfx-anno-zh{font-family:var(--pr-sans,sans-serif);font-size:max(15px,calc(var(--pr-font-size,16px) - .5px));line-height:1.75;color:var(--dsw-alias-label-secondary,#475569);margin:0;white-space:pre-wrap;word-break:break-word;text-align:justify;text-justify:inter-ideograph;user-select:text}',
    '.prfx-anno-zh-empty{display:flex;align-items:center;justify-content:space-between;gap:.6em;font-size:.86em;color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-anno-note-head{display:flex;align-items:center;justify-content:space-between;gap:.5em;margin-bottom:.25em}',
    '.prfx-anno-bilingual .pr-sent{border-radius:3px;padding:1px 0;box-decoration-break:clone;-webkit-box-decoration-break:clone;transition:background .1s ease}',
    '.prfx-anno-bilingual .pr-sent.pr-hl{background:var(--pr-hl-bg,rgba(64,110,255,.16))}',
    '.prfx-anno-bilingual .katex{font-size:1em}',
    '.prfx-anno-quote-toggle{align-self:flex-start;border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);font:inherit;font-size:.84em;cursor:pointer;padding:.15em 0;display:inline-flex;align-items:center;gap:.3em}',
    '.prfx-anno-quote-toggle:hover{color:var(--dsw-alias-brand-primary,#2f6feb)}',
    '.prfx-anno-textarea-lg{min-height:7.2em;font-size:.98em;line-height:1.65;padding:.55em .7em}',
    '.prfx-anno-textarea-md{min-height:4.8em;font-size:.96em;line-height:1.6;padding:.5em .7em}',
    '.prfx-anno-conflict{border:1px solid var(--dsw-alias-state-warn-primary,#b4690e);background:var(--dsw-alias-bg-layer-2,#f2f4f7);border-radius:10px;padding:.75em .9em;display:flex;flex-direction:column;gap:.55em}',
    '.prfx-anno-conflict-title{font-weight:600;font-size:.94em;color:var(--dsw-alias-state-warn-primary,#b4690e)}',
    '.prfx-anno-conflict-msg{font-size:.88em;line-height:1.55;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-anno-conflict-actions{display:flex;align-items:center;gap:.45em;flex-wrap:wrap}',
    // ---- floating side stash tab (docked to right edge of reader) ----
    '.prfx-anno-stash-tab{position:fixed;top:42%;right:0;z-index:1120;display:flex;flex-direction:column;align-items:stretch;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid var(--dsw-alias-brand-primary,#2f6feb);border-right:none;border-radius:10px 0 0 10px;box-shadow:-4px 6px 24px rgba(10,15,25,.18);overflow:hidden;max-width:168px;transition:transform .14s ease,box-shadow .14s ease}',
    '.prfx-anno-stash-tab-with-chat{right:calc(var(--pr-chat-space,360px) + 6px)}',
    '.prfx-anno-stash-tab:hover{box-shadow:-6px 8px 28px rgba(10,15,25,.24)}',
    '.prfx-anno-stash-main{border:none;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:.65em .75em;display:flex;flex-direction:column;align-items:flex-start;gap:.25em;text-align:left}',
    '.prfx-anno-stash-main:hover{background:var(--dsw-alias-bg-layer-2,#eef1f6)}',
    '.prfx-anno-stash-head{display:flex;align-items:center;gap:.38em;font-weight:600;font-size:.88em;color:var(--dsw-alias-brand-primary,#2f6feb);white-space:nowrap}',
    '.prfx-anno-stash-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary,#2f6feb);flex:none}',
    '.prfx-anno-stash-loc{font-size:.76em;color:var(--dsw-alias-label-secondary,#5f6672);max-width:13em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.prfx-anno-stash-foot{display:flex;align-items:center;border-top:1px solid var(--dsw-alias-border-l1,#e5e7eb)}',
    '.prfx-anno-stash-subbtn{flex:1 1 auto;border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);font:inherit;font-size:.76em;padding:.35em .55em;cursor:pointer;white-space:nowrap}',
    '.prfx-anno-stash-subbtn:hover{background:var(--dsw-alias-bg-layer-2,#eef1f6);color:var(--dsw-alias-label-primary,#1f2329)}',
    // ---- in-document marker showing where a stashed annotation belongs ----
    '.prfx-anno-stashed-mark{display:inline-flex;align-items:center;gap:.45em;margin:.35em 0 .15em;padding:.28em .72em;border:1px dashed var(--dsw-alias-brand-primary,#2f6feb);border-left:3px solid var(--dsw-alias-brand-primary,#2f6feb);border-radius:6px;background:var(--dsw-alias-bg-layer-2,#eef1f6);color:var(--dsw-alias-brand-primary,#2f6feb);font-family:var(--pr-sans,sans-serif);font-size:.82em;font-weight:600;cursor:pointer;line-height:1.4}',
    '.prfx-anno-stashed-mark:hover{filter:brightness(.97)}',
    // ---- right-click sentence context menu + single-sentence badges ----
    '.prfx-ctxmenu{position:fixed;z-index:1480;min-width:196px;max-width:290px;background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid var(--dsw-alias-border-l2,#d0d7de);border-radius:10px;box-shadow:0 14px 40px rgba(10,15,25,.24);padding:.35em;display:flex;flex-direction:column;gap:.12em;font-size:.94em;user-select:none}',
    '.prfx-ctxmenu-preview{padding:.3em .55em .4em;margin-bottom:.15em;border-bottom:1px solid var(--dsw-alias-border-l1,#e5e7eb);font-size:.8em;line-height:1.45;color:var(--dsw-alias-label-secondary,#5f6672);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}',
    '.prfx-ctxmenu-item{display:flex;align-items:center;gap:.55em;width:100%;border:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2329);font:inherit;font-size:.94em;padding:.46em .65em;border-radius:7px;cursor:pointer;text-align:left;line-height:1.35}',
    '.prfx-ctxmenu-item:hover{background:var(--dsw-alias-bg-layer-2,#eef1f6)}',
    '.prfx-ctxmenu-item-primary{color:var(--dsw-alias-brand-primary,#2f6feb);font-weight:600}',
    '.prfx-ctxmenu-sep{height:1px;background:var(--dsw-alias-border-l1,#e5e7eb);margin:.22em .3em}',
    '.prfx-anno-sent-badge{font-size:.76em;padding:.06em .48em;border-radius:999px;background:var(--dsw-alias-bg-layer-2,#eef1f6);color:var(--dsw-alias-brand-primary,#2f6feb);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);font-weight:600;white-space:nowrap}',
    '.prfx-anno-ctxpara{margin-top:.55em;padding:.65em .85em;border:1px solid;font-size:.88em;line-height:1.68;color:var(--dsw-alias-label-secondary,#5f6672);max-height:18vh;overflow-y:auto}',
    '.prfx-anno-ctxpara-hi{background:var(--pr-hl-bg,rgba(64,110,255,.15));color:var(--dsw-alias-label-primary,#1f2329);border-radius:3px;padding:0 2px}',
    '.pr-sent-annotated{color:#c27803;border-bottom:1.5px dashed rgba(194,120,3,.45)}',
    'body[data-ds-dark-theme] .pr-sent-annotated{color:#f5b942;border-bottom:1.5px dashed rgba(245,185,66,.5)}',
    // ---- sleek per-sentence luminous blue frame in main reading pane ----
    '.pr-sent-ai-replied{background:linear-gradient(180deg,rgba(56,139,253,.09),rgba(47,111,235,.14));box-shadow:0 0 0 1px rgba(47,111,235,.42),0 1px 6px rgba(47,111,235,.12);border-radius:4px;padding:1px 3px;margin:0 1px;box-decoration-break:clone;-webkit-box-decoration-break:clone;cursor:pointer;transition:background .14s ease,box-shadow .14s ease}',
    '.pr-sent-ai-replied:hover{background:linear-gradient(180deg,rgba(56,139,253,.15),rgba(47,111,235,.22));box-shadow:0 0 0 1.5px rgba(47,111,235,.72),0 2px 10px rgba(47,111,235,.22)}',
    '.pr-sent-ai-declined{background:rgba(59,130,246,.07);box-shadow:0 0 0 1px rgba(59,130,246,.32);border-radius:4px;padding:1px 3px;margin:0 1px;box-decoration-break:clone;-webkit-box-decoration-break:clone;cursor:pointer;transition:background .14s ease,box-shadow .14s ease}',
    '.pr-sent-ai-declined:hover{background:rgba(59,130,246,.14);box-shadow:0 0 0 1.5px rgba(59,130,246,.6)}',
    '.pr-sent-ai-applied{border-bottom:1.5px solid rgba(31,136,61,.55);background:rgba(31,136,61,.05);border-radius:3px;cursor:pointer}',
    '.pr-sent-ai-applied:hover{background:rgba(31,136,61,.11)}',
    '.pr-sent-ai-followup{background:rgba(124,58,237,.08);box-shadow:0 0 0 1px rgba(124,58,237,.35);border-radius:4px;padding:1px 3px;margin:0 1px;box-decoration-break:clone;-webkit-box-decoration-break:clone;cursor:pointer}',
    'body[data-ds-dark-theme] .pr-sent-ai-replied{background:linear-gradient(180deg,rgba(91,140,255,.16),rgba(56,139,253,.24));box-shadow:0 0 0 1px rgba(96,165,250,.55),0 1px 8px rgba(59,130,246,.22)}',
    'body[data-ds-dark-theme] .pr-sent-ai-replied:hover{background:linear-gradient(180deg,rgba(91,140,255,.24),rgba(56,139,253,.32));box-shadow:0 0 0 1.5px rgba(147,197,253,.85),0 2px 12px rgba(59,130,246,.32)}',
    // ---- floating hover approval pill above blue-framed sentence ----
    '.prfx-sent-review-tip{position:fixed;z-index:1140;display:inline-flex;align-items:center;gap:.45em;padding:.24em .36em .24em .62em;border-radius:999px;background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2329);border:1px solid rgba(47,111,235,.48);box-shadow:0 8px 26px rgba(15,23,42,.2),0 0 0 1px rgba(47,111,235,.12);font-size:.82em;line-height:1.3;white-space:nowrap;cursor:pointer;animation:pr-fade .1s ease}',
    '.prfx-sent-review-tip-above::after{content:"";position:absolute;left:-8px;right:-8px;bottom:-10px;height:10px;background:transparent}',
    '.prfx-sent-review-tip-below::after{content:"";position:absolute;left:-8px;right:-8px;top:-10px;height:10px;background:transparent}',
    '.prfx-sent-review-tip-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary,#2f6feb);flex:none}',
    '.prfx-sent-review-tip-dot-ok{background:var(--dsw-alias-state-success-primary,#1f883d)}',
    '.prfx-sent-review-tip-dot-fu{background:#7c3aed}',
    '.prfx-sent-review-tip-text{color:var(--dsw-alias-label-secondary,#5f6672);max-width:16em;overflow:hidden;text-overflow:ellipsis}',
    '.prfx-sent-review-tip-btn{border:none;border-radius:999px;background:var(--dsw-alias-brand-primary,#2f6feb);color:#fff;font:inherit;font-weight:600;padding:.22em .72em;cursor:pointer;line-height:1.35}',
    '.prfx-sent-review-tip-btn:hover{filter:brightness(1.08)}',
    '.prfx-sent-review-tip-btn-ok{background:var(--dsw-alias-state-success-primary,#1f883d)}',
    // ---- view switcher pills inside Box 1 of AnnotationEditor ----
    '.prfx-view-tabs{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:7px;background:var(--dsw-alias-bg-layer-2,#eef1f6);border:1px solid var(--dsw-alias-border-l1,#e5e7eb)}',
    '.prfx-view-tab{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);font:inherit;font-size:.8em;padding:.2em .62em;border-radius:5px;cursor:pointer;line-height:1.35;white-space:nowrap}',
    '.prfx-view-tab:hover{color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-view-tab-on{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-brand-primary,#2f6feb);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.06)}',
    '.prfx-tweak-btn{border:1px solid rgba(47,111,235,.4);background:rgba(47,111,235,.07);color:var(--dsw-alias-brand-primary,#2f6feb);font:inherit;font-size:.82em;font-weight:600;padding:.22em .68em;border-radius:6px;cursor:pointer;line-height:1.35;white-space:nowrap;transition:background .12s ease,border-color .12s ease}',
    '.prfx-tweak-btn:hover{background:rgba(47,111,235,.14);border-color:rgba(47,111,235,.7)}',
    '.prfx-tweak-btn-on{background:rgba(47,111,235,.16);border-color:var(--dsw-alias-brand-primary,#2f6feb)}',
    '.prfx-manual-edit-box{margin-top:.65em;padding-top:.6em;border-top:1px dashed var(--dsw-alias-border-l1,#e5e7eb);display:flex;flex-direction:column;gap:.45em}',
    '.prfx-manual-edit-bar{display:flex;align-items:center;justify-content:space-between;gap:.6em;flex-wrap:wrap}',
    '.prfx-ai-status-followup{background:rgba(124,58,237,.12);color:#7c3aed}',
    '.prfx-patch-diff-reading{font-family:var(--pr-serif,Georgia,serif);font-size:max(17px,calc(var(--pr-font-size,16px) + 1px));line-height:1.78;color:var(--dsw-alias-label-primary,#1f2329);white-space:pre-wrap;word-break:break-word;text-align:justify;text-justify:inter-ideograph;hyphens:auto;user-select:text}',
    // ---- AI reply card, word-level LaTeX diff, approval ✓ & status badges ----
    '.prfx-ai-status{display:inline-flex;align-items:center;gap:.25em;font-size:.76em;padding:.08em .52em;border-radius:999px;font-weight:600;white-space:nowrap}',
    '.prfx-ai-status-open{background:var(--dsw-alias-bg-layer-2,#eef1f6);color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-ai-status-replied{background:rgba(47,111,235,.13);color:var(--dsw-alias-brand-primary,#2f6feb)}',
    '.prfx-ai-status-declined{background:rgba(180,105,14,.13);color:var(--dsw-alias-state-warn-primary,#b4690e)}',
    '.prfx-ai-status-applied{background:rgba(31,136,61,.14);color:var(--dsw-alias-state-success-primary,#1f883d)}',
    '.prfx-ai-status-rejected{background:var(--dsw-alias-bg-layer-2,#eef1f6);color:var(--dsw-alias-label-secondary,#5f6672);text-decoration:line-through}',
    '.prfx-ai-card{border:1px solid var(--dsw-alias-brand-primary,#2f6feb);padding:.8em .95em;display:flex;flex-direction:column;gap:.55em}',
    '.prfx-ai-card-applied{border-color:var(--dsw-alias-state-success-primary,#1f883d)}',
    '.prfx-ai-card-declined{border-color:var(--dsw-alias-state-warn-primary,#b4690e)}',
    '.prfx-ai-card-followup{border-color:var(--pr-review-followup,#8150d0)}',
    '.prfx-ai-card-head{display:flex;align-items:center;justify-content:space-between;gap:.5em;flex-wrap:wrap}',
    '.prfx-ai-card-title{display:inline-flex;align-items:center;gap:.45em;font-weight:600;font-size:.94em;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-ai-reply{font-size:.95em;line-height:1.68;color:var(--dsw-alias-label-primary,#1f2329);white-space:pre-wrap;word-break:break-word;border-radius:8px;padding:.35em .75em;border-left:3px solid var(--dsw-alias-brand-primary,#2f6feb)}',
    ':is(.prfx-ai-reply,.prfx-anno-panel-ai)>:is(p,ul,ol,blockquote,h3,h4,h5,pre){margin:.3em 0;white-space:pre-wrap}',
    ':is(.prfx-ai-reply,.prfx-anno-panel-ai)>:is(ul,ol){padding-left:1.55em}',
    ':is(.prfx-ai-reply,.prfx-anno-panel-ai) code{font-size:.94em;background:var(--dsw-alias-bg-layer-1);padding:0 .2em;border-radius:4px;white-space:pre-wrap}',
    '.prfx-ai-reply .pr-math-display,.prfx-anno-panel-ai .pr-math-display{display:block;max-width:100%;margin:.3em 0;overflow-x:auto;white-space:normal}',
    '.prfx-ai-reply .katex-display,.prfx-anno-panel-ai .katex-display{margin:.45em 0}',
    '.prfx-ai-card-declined .prfx-ai-reply{border-left-color:var(--dsw-alias-state-warn-primary,#b4690e)}',
    '.prfx-ai-card-followup .prfx-ai-reply{border-left-color:var(--pr-review-followup,#8150d0)}',
    '.prfx-ai-card-applied .prfx-ai-reply{border-left-color:var(--dsw-alias-state-success-primary,#1f883d)}',
    '.prfx-patch-diff{font-family:var(--pr-mono,ui-monospace,Consolas,monospace);font-size:.86em;line-height:1.65;white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-layer-1,#f7f8fa);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:.6em .8em;max-height:24vh;overflow-y:auto}',
    '.prfx-patch-del{background:var(--pr-diff-del-bg,rgba(220,53,69,.11));color:var(--pr-diff-del-color,#b42318);text-decoration:line-through;border-radius:3px;padding:0 2px}',
    '.prfx-patch-ins{background:var(--pr-diff-ins-bg,rgba(46,160,67,.15));color:var(--dsw-alias-label-primary,#1f2329);border-radius:3px;padding:0 2px}',
    '.prfx-ai-card-actions{display:flex;align-items:center;gap:.5em;flex-wrap:wrap;padding-top:.15em}',
    '.prfx-btn-approve{border-color:var(--dsw-alias-state-success-primary,#1f883d)!important;background:var(--dsw-alias-state-success-primary,#1f883d)!important;color:#fff!important;font-weight:600}',
    '.prfx-btn-approve:hover:not(:disabled){filter:brightness(1.07)}',
    '.prfx-ai-backup-note{font-size:.78em;color:var(--dsw-alias-label-secondary,#5f6672);font-family:var(--pr-mono,monospace);word-break:break-all}',
    '.prfx-anno-panel-ai{margin-top:.2em;padding:.35em .5em;border-radius:6px;background:var(--dsw-alias-bg-layer-2,#eef1f6);border-left:2.5px solid var(--dsw-alias-brand-primary,#2f6feb);font-size:.86em;line-height:1.5;color:var(--dsw-alias-label-primary,#1f2329);white-space:pre-wrap;word-break:break-word}',
    '.prfx-anno-block-marks{display:flex;align-items:center;gap:.45em;flex-wrap:wrap;margin:.3em 0 .1em}',
    '.prfx-anno-replied-mark{display:inline-flex;align-items:center;gap:.4em;padding:.26em .72em;border:1px solid var(--dsw-alias-brand-primary,#2f6feb);border-left:3px solid var(--dsw-alias-brand-primary,#2f6feb);border-radius:6px;background:rgba(47,111,235,.09);color:var(--dsw-alias-brand-primary,#2f6feb);font-family:var(--pr-sans,sans-serif);font-size:.82em;font-weight:600;cursor:pointer;line-height:1.4}',
    '.prfx-anno-replied-mark:hover{filter:brightness(.96)}',
    '.prfx-anno-replied-mark-dec{border-color:var(--dsw-alias-state-warn-primary,#b4690e);background:rgba(180,105,14,.09);color:var(--dsw-alias-state-warn-primary,#b4690e)}',
    '.prfx-anno-replied-mark-ok{border-color:var(--dsw-alias-state-success-primary,#1f883d);background:rgba(31,136,61,.09);color:var(--dsw-alias-state-success-primary,#1f883d)}',
    '.prfx-toolbar-pending-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#1f883d);margin-right:.2em}',
    '.prfx-btn-finalize-ready{border-color:rgba(31,136,61,.55)!important;background:rgba(31,136,61,.1)!important;color:var(--dsw-alias-state-success-primary,#1f883d)!important;font-weight:600}',
    '.prfx-btn-finalize-ready:hover:not(:disabled){background:rgba(31,136,61,.16)!important}',
    '.prfx-finalize-box{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:10px;padding:.85em 1em;background:var(--dsw-alias-bg-layer-1,#f7f8fa);display:flex;flex-direction:column;gap:.55em}',
    '.prfx-finalize-box-ready{border-color:rgba(31,136,61,.45);background:rgba(31,136,61,.06)}',
    '.prfx-finalize-box-blocked{border-color:rgba(180,105,14,.45);background:rgba(180,105,14,.06)}',
    '.prfx-finalize-title{font-weight:600;font-size:1em;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-finalize-stats{display:flex;flex-direction:column;gap:.35em;margin-top:.1em}',
    '.prfx-finalize-feedback{display:grid;grid-template-columns:minmax(0,1fr);gap:.55em;padding:.5em .25em .85em;border-bottom:1px solid var(--dsw-alias-border-l1,#ddd)}',
    '.prfx-finalize-feedback button{display:flex;align-items:center;gap:.6em;cursor:pointer;color:var(--dsw-alias-brand-primary,#2764df);font:inherit;background:none;border:0;padding:0;text-align:left}',
    '.prfx-finalize-feedback button span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.prfx-finalize-feedback button b{max-width:38%;overflow-wrap:anywhere;font-size:.88em}',
    '.prfx-finalize-feedback .prfx-hint{white-space:pre-wrap;overflow-wrap:anywhere;max-height:9em;overflow:auto}',
    '.prfx-finalize-feedback .pr-checkbox{font-size:.94em;cursor:pointer}',
    '.prfx-finalize-stat{display:flex;align-items:center;justify-content:space-between;gap:.6em;font-size:.92em;padding:.3em .55em;border-radius:6px;background:var(--dsw-alias-bg-base,#fff);border:1px solid var(--dsw-alias-border-l1,#e5e7eb)}',
    // ---- per-section inline deleted sentences (renderDeletedSentences hook) ----
    '.prfx-diffbox{border:1px solid var(--dsw-alias-border-l1,#e6e9ef);border-left:3px solid var(--dsw-alias-state-error-primary,#d93026);border-radius:6px;padding:.4em .6em;background:var(--dsw-alias-bg-layer-1,#fff);font-size:.93em;margin:.4em 0}',
    '.prfx-dellist{display:flex;flex-direction:column;gap:.25em;margin-top:.25em}',
    '.prfx-delrow{display:flex;align-items:flex-start;gap:.5em;padding:.18em .35em;border-radius:5px;background:var(--pr-diff-del-bg,rgba(220,53,69,.08));cursor:pointer}',
    '.prfx-delrow:hover{filter:brightness(.98)}',
    '.prfx-deltext{color:var(--pr-diff-del-color,var(--dsw-alias-state-error-primary,#c0392b));text-decoration:line-through;flex:1;line-height:1.5}',
    '.prfx-delsection{font-size:.85em;color:var(--dsw-alias-label-secondary,#5f6672);white-space:nowrap}',
    // ---- translation progress strip (82-translation belowToolbar) ----
    '.prfx-diffstrip{display:flex;align-items:center;gap:.7em;flex-wrap:wrap;padding:.35em .8em;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-1,#fff);font-size:.93em}',
    // ---- flash highlight ----
    '.prfx-flash{animation:prfx-flash 1.6s ease}',
    '@keyframes prfx-flash{0%,100%{box-shadow:none}25%{box-shadow:0 0 0 3px var(--dsw-alias-brand-primary,#3b6ef6) inset}}',
    '.prfx-review-pulse{animation:prfx-review-pulse .72s ease-in-out .2s 2;box-decoration-break:clone;-webkit-box-decoration-break:clone}',
    '@keyframes prfx-review-pulse{50%{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary,#3b6ef6);background-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#3b6ef6) 25%,transparent)}}',
    '@media(prefers-reduced-motion:reduce){.prfx-review-pulse{animation:none;box-shadow:0 0 0 2px var(--dsw-alias-brand-primary,#3b6ef6)}}',
    // ---- settings / export bits ----
    '.prfx-kv{display:flex;align-items:baseline;gap:.5em;font-size:.93em;line-height:1.6;flex-wrap:wrap}',
    '.prfx-kv b{font-weight:600}',
    '.prfx-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.85em;background:var(--dsw-alias-bg-layer-2,#f2f4f7);border-radius:6px;padding:.1em .4em;word-break:break-all}',
    '.prfx-pre{margin:0;max-height:15em;overflow:auto;background:var(--dsw-alias-bg-layer-2,#f7f8fa);border:1px solid var(--dsw-alias-border-l1,#e6e9ef);border-radius:8px;padding:.5em .6em;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.85em;line-height:1.55;white-space:pre-wrap;word-break:break-word}',
    '.prfx-err{color:var(--dsw-alias-state-error-primary,#d93026);font-size:.93em;line-height:1.5;white-space:pre-wrap;word-break:break-word}',
    '.prfx-ok{color:var(--dsw-alias-state-success-primary,#1a7f37);font-size:.93em}',
    '.prfx-small{font-size:.85em}',
    // ---- ROUND4: VS Code Codex/Copilot-style chat panel (em under --pr-ui-font-size) ----
    '.prfx-chat{display:flex;flex-direction:column;flex:1 1 auto;height:100%;min-height:0;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);font-size:1em;line-height:1.5}',
    '.prfx-chat-head{flex:none;display:flex;align-items:center;justify-content:space-between;gap:.5em;min-height:44px;padding:0 .7em 0 .9em;border-bottom:1px solid var(--dsw-alias-border-l1,#e6e9ef);position:sticky;top:0;z-index:2;background:var(--dsw-alias-bg-layer-1,#fff)}',
    '.prfx-chat-head-title{font-size:1em;font-weight:600;color:var(--dsw-alias-label-primary,#1f2329);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.prfx-chat-head-actions{display:flex;align-items:center;gap:.15em;margin-left:auto}',
    '.prfx-chat-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);cursor:pointer;padding:0;line-height:1}',
    '.prfx-chat-iconbtn:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-chat-scroll{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;padding:.4em 0 0}',
    '.prfx-chat-empty{margin:auto;width:100%;max-width:22em;padding:1.4em .9em 1.2em;display:flex;flex-direction:column;align-items:center;text-align:center;gap:.35em}',
    '.prfx-chat-empty-glyph{display:flex;align-items:center;justify-content:center;width:2.4em;height:2.4em;border-radius:50%;background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-secondary,#5f6672);margin-bottom:.15em}',
    '.prfx-chat-empty-title{font-size:1.05em;font-weight:600;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-chat-empty-sub{font-size:.85em;color:var(--dsw-alias-label-secondary,#5f6672);line-height:1.6}',
    '.prfx-chat-suggestions{display:flex;flex-wrap:wrap;justify-content:center;gap:.4em;margin-top:.55em}',
    '.prfx-chat-suggestion{border:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2329);border-radius:999px;padding:.28em .7em;font:inherit;font-size:.8em;line-height:1.4;cursor:pointer;white-space:nowrap}',
    '.prfx-chat-suggestion:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);border-color:var(--dsw-alias-border-l2,#d0d7de)}',
    '.prfx-chat-memory{margin-top:.6em;font-size:.72em;color:var(--dsw-alias-label-secondary,#5f6672);opacity:.8;line-height:1.5}',
    '.prfx-chat-msg{display:flex;flex-direction:column;max-width:100%}',
    '.prfx-chat-msg-user{align-items:flex-end;padding:.2em 1.1em .35em}',
    '.prfx-chat-msg-assistant{padding:12px 16px 2px;gap:0}',
    '.prfx-chat-timediv{align-self:center;margin:.6em 0 .3em;font-size:.78em;color:var(--dsw-alias-label-secondary,#5f6672);opacity:.85}',
    '.prfx-chat-bubble{max-width:88%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2329);border-radius:14px;padding:10px 14px;font-size:1em;line-height:1.6;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;text-align:left}',
    '.prfx-chat-streamtext{display:block;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;font-size:1em;line-height:1.75;color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-chat-status{display:flex;align-items:center;gap:.45em;margin:6px 0 14px;font-size:.78em;color:var(--dsw-alias-label-secondary,#5f6672);line-height:1.5;flex-wrap:wrap}',
    '.prfx-chat-status-error{color:var(--dsw-alias-state-error-primary,#d93026)}',
    '.prfx-chat-status-text{word-break:break-word}',
    '.prfx-chat-retrybtn{border:none;background:transparent;color:var(--dsw-alias-brand-primary,#3b6ef6);font:inherit;font-size:1em;cursor:pointer;padding:0;text-decoration:underline}',
    '.prfx-chat-md{font-size:1em;line-height:1.75;color:var(--dsw-alias-label-primary,#1f2329);word-break:break-word;overflow-wrap:anywhere}',
    '.prfx-chat-md p{margin:0 0 .55em;line-height:inherit}',
    '.prfx-chat-md p:last-child{margin-bottom:0}',
    '.prfx-chat-md h1,.prfx-chat-md h2,.prfx-chat-md h3,.prfx-chat-md h4,.prfx-chat-md h5{margin:.7em 0 .35em;line-height:1.4;font-size:1.05em;font-weight:600}',
    '.prfx-chat-md h1{font-size:1.12em}',
    '.prfx-chat-md strong{font-weight:600}',
    '.prfx-chat-md ul,.prfx-chat-md ol{margin:.2em 0 .55em;padding-left:1.35em}',
    '.prfx-chat-md li{margin:.18em 0;line-height:inherit}',
    '.prfx-chat-md pre{margin:.45em 0;padding:.5em .65em;border-radius:8px;overflow:auto;background:var(--dsw-alias-bg-base,#f7f8fa);border:1px solid var(--dsw-alias-border-l1,#e6e9ef);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.85em;line-height:1.55;white-space:pre;max-height:16em}',
    '.prfx-chat-md code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.9em;background:var(--dsw-alias-bg-base,#f2f4f7);border-radius:4px;padding:1px 4px}',
    '.prfx-chat-md pre code{padding:0;background:transparent;font-size:inherit}',
    '.prfx-chat-md a{color:var(--dsw-alias-brand-primary,#3b6ef6);text-decoration:underline}',
    '.prfx-chat-md blockquote{margin:.4em 0;padding:.1em .7em;border-left:2px solid var(--dsw-alias-border-l2,#d0d7de);color:var(--dsw-alias-label-secondary,#5f6672)}',
    '.prfx-chat-md hr{border:none;border-top:1px solid var(--dsw-alias-border-l1,#e6e9ef);margin:.7em 0}',
    // chat math: no scrollbars anywhere; inline keeps baseline, display is measured/zoomed by JS
    '.prfx-chat-math{margin:0;max-width:100%}',
    '.prfx-chat-math-inline{display:inline;vertical-align:baseline;max-width:none;overflow:visible;line-height:1.2}',
    '.prfx-chat-math-inline .katex{font-size:1em;vertical-align:baseline;line-height:1.2}',
    '.prfx-chat-math-inline .katex-display{display:inline;margin:0}',
    '.prfx-chat-math-display{display:block;text-align:center;margin:.5em 0;max-width:100%;overflow:visible}',
    '.prfx-chat-math-display .katex-display{margin:0;overflow:visible;text-align:center}',
    '.prfx-chat-math-display .katex{font-size:1em}',
    '.prfx-chat-math-fallback{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.9em;color:var(--dsw-alias-label-secondary,#5f6672);white-space:pre-wrap;overflow-wrap:anywhere}',
    '.prfx-chat-composer{flex:none;display:flex;flex-direction:column;gap:.3em;padding:12px 14px 14px;border-top:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-1,#fff)}',
    '.prfx-chat-ctxrow{display:flex;align-items:center;gap:.3em;flex-wrap:wrap;margin-bottom:.15em}',
    '.prfx-chat-ctxchip{display:inline-flex;align-items:center;gap:.3em;max-width:100%;padding:.18em .55em;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e9ef);background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-secondary,#5f6672);font-size:.8em}',
    '.prfx-chat-ctxchip-text{max-width:16em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.prfx-chat-ctxremove{border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);cursor:pointer;font-size:1em;line-height:1;padding:0}',
    '.prfx-chat-ctxremove:hover{color:var(--dsw-alias-state-error-primary,#d93026)}',
    '.prfx-chat-noticeline{font-size:.78em;color:var(--dsw-alias-label-secondary,#5f6672);line-height:1.4}',
    '.prfx-chat-errorline{font-size:.78em;color:var(--dsw-alias-state-error-primary,#d93026);line-height:1.45;word-break:break-word}',
    '.prfx-chat-inputwrap{display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l1,#e6e9ef);border-radius:14px;background:var(--dsw-alias-bg-base,#fff);transition:border-color .12s ease, box-shadow .12s ease}',
    '.prfx-chat-inputwrap:focus-within{border-color:var(--dsw-alias-brand-primary,#3b6ef6);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary,#3b6ef6)}',
    '.prfx-chat-textarea{display:block;width:100%;box-sizing:border-box;min-height:56px;max-height:160px;resize:none;border:none;outline:none;background:transparent;color:var(--dsw-alias-label-primary,#1f2329);padding:.6em .8em .2em;font:inherit;font-size:1em;line-height:1.55;overflow-y:auto}',
    '.prfx-chat-textarea::placeholder{color:var(--dsw-alias-label-secondary,#5f6672);opacity:.85}',
    '.prfx-chat-composerbar{display:flex;align-items:center;justify-content:space-between;gap:.4em;padding:0 .45em .4em .55em}',
    '.prfx-chat-modelwrap{position:relative;display:inline-flex;align-items:center}',
    '.prfx-chat-modelbtn{display:inline-flex;align-items:center;gap:.25em;max-width:14em;border:none;background:transparent;color:var(--dsw-alias-label-secondary,#5f6672);font:inherit;font-size:.8em;cursor:pointer;padding:.25em .35em;border-radius:6px;line-height:1.3}',
    '.prfx-chat-modelbtn:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);color:var(--dsw-alias-label-primary,#1f2329)}',
    '.prfx-chat-modelname{max-width:11em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.prfx-chat-modeltoggle{font-size:.95em;line-height:1;opacity:.85}',
    '.prfx-chat-modelopt{border:none;background:transparent;text-align:left;font:inherit;font-size:.82em;color:var(--dsw-alias-label-primary,#1f2329);padding:.4em .55em;border-radius:6px;cursor:pointer;white-space:nowrap}',
    '.prfx-chat-modelopt:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7)}',
    '.prfx-chat-modelopt-active{background:var(--dsw-alias-bg-layer-2,#f2f4f7);font-weight:600}',
  );
})();
