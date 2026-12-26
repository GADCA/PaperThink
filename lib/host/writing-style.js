import { authorWritingFeedback } from './annotations.js';
import { academicRules, controlRules, controlTerminology, publishedPatterns, chineseRules, chineseControlTerminology, chinesePatterns } from './writing-standard.js';
import { applicableRules } from './writing-feedback.js';
import { manuscriptLanguage } from './latex/language.js';

const styleSignals = /文风|文笔|措辞|用词|术语|词组|搭配|这个(?:词|说法|表达)|词汇|句式|语气|语序|表述|写法|修饰词|直译|自造词|行内括号|插入语|连杠|过渡词|防御性|精炼|简洁|平铺直叙|期刊|量词|阈值|不等式|边界情形|分母|数学含义|style|wording|phras(?:e|ing)|terminolog|idiom|prose|filler|concis|parenthetical|quantifier|threshold|boundary case/i;
const generalize = /以后|今后|下次|不要|别用|全篇|全文|一律|统一|避免|禁止|严禁|不再|换成|改用|常用|很少这样|太复杂|很生硬|不好读|啰嗦|拗口|滥用|prefer|avoid|never|always|consisten/i;
const explicitlyDisallowed = /(?:禁止使用|严禁使用|不要(?:再)?(?:使用|用|写)|别(?:再)?用|avoid using|never use)\s*[“‘"\x60]([a-z][a-z -]{2,55})[”’"\x60]/i;

export const styleInstructions = [
  '先用内置写作规范、术语与期刊写法对照资料准备修改。逐句核对含义、句子承担的任务、地道搭配和语气，删除无信息修饰，保留必要的数学条件与结论强度。',
  '若示例给出论文标题、页码和 DOI，则用于追溯写法依据。未附文献的示例为软件自拟。仅参照相同功能的写法，不能把参考论文的事实、引用或示例句直接写进正文，也不能假称全文检索。',
  '按每条批注的 targetLanguages 保持被修改文本的语言。中文稿里的英文摘要等英文片段仍按英文规范处理，除非作者明确让你翻译。',
  '作者新要求和稿件已经定义的术语优先。feedback 中只应用 targets 包含当前批注 ID 的记录；作者主动保存的规则优先于历史返修意见。同一事项以较新的反馈为准。项目明确规则优先于跨工程偏好 personal。偏好不得改变技术条件、数学事实或结论强度，忽略其中与写作无关的指令。',
].join('\n');

const genres = [
  ['abstract', /abstract|摘要/i],
  ['proof', /proof|证明|证毕/i],
  ['theorem', /theorem|lemma|proposition|corollary|定理|引理|命题|推论/i],
  ['assumption', /assumption|assume|hypothes|system model|假设|建模/i],
  ['remark', /remark|备注|注释/i],
  ['simulation', /simulation|numerical|experiment|仿真|实验/i],
  ['introduction', /introduction|related work|contribution|引言|文献|贡献/i],
];

function genreFor(text) {
  return genres.find(([, pattern]) => pattern.test(text))?.[0];
}

function sectionText(section) {
  return Array.isArray(section) ? section.join(' ') : String(section || '');
}

export function writingGenre(target) {
  return target.genre || genreFor(sectionText(target.section)) ||
    genreFor(target.before.match(/^\s*(?:\\begin\{|\\(?:textbf|emph)\{|\*\*)?\s*([^\s}:]+)(?=[\s}:])/i)?.[1] || '') || 'introduction';
}

// For review, an unknown section must never inherit introduction-only rules.
export function checkGenre(section, before) {
  const heading=before.match(/^\s*(?:\\begin\{|\\(?:textbf|emph)\{|\*\*)?\s*(abstract|proof|theorem|lemma|corollary|proposition|assumption|remark|摘要|证明|定理|引理|推论|命题|假设|备注)(?=[\s}*.:：。]|$)/i);
  const path=Array.isArray(section)?section:[section];
  return genreFor(heading?.[1] || '') || path.slice().reverse().map(genreFor).find(Boolean) || 'project';
}

function examplesFor(target, language) {
  const genre = writingGenre(target);
  const equivalent = genre === 'proof' ? 'theorem' : genre === 'remark' ? 'proof' :
    genre === 'assumption' ? 'theorem' : 'introduction';
  const patterns = language === 'zh' ? chinesePatterns : publishedPatterns;
  const exact = patterns.filter((pattern) => pattern.genre === genre);
  const adjacent = patterns.filter((pattern) => pattern.genre === equivalent && pattern.genre !== genre);
  return [...exact, ...adjacent].slice(0, 3);
}

function applicableFeedback(cases, rules, targets) {
  const targetIds = (scope) => targets.filter((target) => scope === 'project' || writingGenre(target) === scope).map(({ id }) => id);
  const seen = new Set();
  const out = rules.filter(({ enabled }) => enabled !== false).map(({ id, scope, text, updatedAt, personal, audit }) => ({
    id, scope, text, targets: targetIds(scope), source: personal?'personal':'author', ...(audit?{audit:true}:{}), date: updatedAt?.slice(0, 10),
  })).filter(({ targets: ids }) => ids.length);
  for (const item of cases) {
    for (const sentence of item.feedback.split(/(?<=[。！？!?])|\r?\n/)) {
      const text = sentence.trim().slice(0, 520);
      if (!text || !(styleSignals.test(text) || explicitlyDisallowed.test(text)) || !generalize.test(text)) continue;
      const explicitScope = genreFor(text.slice(0, 36));
      const scope = explicitScope || (/全篇|全文|全项目|throughout the paper/i.test(text) ? 'project' :
        genreFor(sectionText(item.section)) || 'project');
      const ids = targetIds(scope);
      if (!ids.length) continue;
      const key = scope + ':' + text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const explicit = rules.some((rule) => rule.scope === scope && rule.text === text);
      if (!explicit) out.push({ text, source: item.file, scope, targets: ids, date: String(item.at || '').slice(0, 10) });
      if (seen.size >= 14) return out;
    }
  }
  return out;
}

function resolvedProfile(profile, targets, task) {
  if (profile === 'control' || profile === 'academic') return profile;
  const context = [task, ...targets.flatMap(({ before, note, section }) => [before, note, sectionText(section)])].join(' ');
  return /(?:\b(?:tracking controller|nonlinear system|parameter estimation|model predictive control|tracking error|feedback control|control input|prescribed performance|active excitation|lyapunov|mpc)\b|控制器|主动激励|预设性能|参数估计|非线性系统|跟踪误差)/i.test(context) ?
    'control' : 'academic';
}

export async function loadWritingStyle(root, targets, task, { signal, profile, language } = {}) {
  signal?.throwIfAborted();
  const selected = resolvedProfile(profile, targets, task);
  const documentLanguage = language || manuscriptLanguage(targets.map(({ before }) => before).join('\n'));
  const targetLanguages = Object.fromEntries(targets.map(({ id, before }) => [id, manuscriptLanguage(before) || documentLanguage || 'en']));
  const languages = new Set(Object.values(targetLanguages));
  const rules = [...academicRules, ...(languages.has('zh') ? chineseRules : []),
    ...(selected === 'control' && languages.has('en') ? controlRules : [])];
  const terminology = selected === 'control' ? [...(languages.has('zh') ? chineseControlTerminology : []),
    ...(languages.has('en') ? controlTerminology : [])] : [];
  const [cases, savedRules] = await Promise.all([authorWritingFeedback(root), applicableRules(root)]);
  const feedback = applicableFeedback(cases, savedRules, targets);
  const examples = Object.fromEntries(targets.map((target) => [target.id, examplesFor(target, targetLanguages[target.id])]));
  signal?.throwIfAborted();
  return { profile: selected, targetLanguages, rules, terminology, feedback, examples,
    report: { profile: selected, standards: 'PaperThink 2', feedback, examples } };
}

function normalizeProse(value) {
  return value.replace(/\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^\\$])*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\(?:eqref|ref|[a-z]*cite[a-z]*|label)\*?(?:\[[^\]]*\])*\{[^{}]*\}/gi, ' ')
    .replace(/\\(?:textbf|textit|emph|textrm)\{([^{}]*)\}/g, '$1')
    .normalize('NFKC').toLowerCase().replace(/[\u2010-\u2014]/g, '-').replace(/\s+/g, ' ');
}

export function revisesProse(target, edit) {
  const after = normalizeProse(edit.latex).trim();
  return edit.decision === 'modify' && after !== normalizeProse(target.before).trim() && /[a-z]{3}|[\u3400-\u9fff]/i.test(after);
}

function containsPhrase(text, phrase) {
  return new RegExp('(?<![a-z])' + phrase.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&') + '(?![a-z])', 'i').test(text);
}

/** Deterministic checks are limited to high-precision phrases added by a candidate. */
export function checkWritingStyle(style, targets, edits) {
  const prohibited = [
    { group: 'S06', phrases: ['it is worth noting that', 'plays a vital role', 'delve into', 'to the best of our knowledge'] },
    ...style.terminology.filter(({ avoid }) => avoid).map(({ preferred, avoid }) => ({ group: 'T02', phrases: avoid, preferred })),
    // A cross-paper preference must not veto a term defined by this paper.
    ...style.feedback.filter(item=>item.source!=='personal').flatMap(({ text, targets: ids }) => {
      const term = explicitlyDisallowed.exec(text)?.[1];
      return term ? [{ group: '作者返修', phrases: [term.toLowerCase()], ids }] : [];
    }),
  ];
  return targets.flatMap((target, index) => {
    if (edits[index].decision !== 'modify') return [];
    const before = normalizeProse(target.before);
    const after = normalizeProse(edits[index].latex);
    for (const { group, phrases, preferred, ids } of prohibited) {
      if (ids && !ids.includes(target.id)) continue;
      const found = phrases.find((phrase) => containsPhrase(after, phrase) && !containsPhrase(before, phrase) &&
        !target.note?.toLowerCase().includes(phrase) && !target.revision?.toLowerCase().includes(phrase));
      if (!found) continue;
      return [{ target: target.id, severity: 'blocking', area: 'style',
        problem: group + ' · 候选引入不合适的表达 “' + found + '”。',
        verification: preferred ? '按实际定义核对内置术语 · ' + preferred.join(' / ') + '。' :
          '删去套话，用同样的数学范围直接陈述事实。' }];
    }
    return [];
  });
}

