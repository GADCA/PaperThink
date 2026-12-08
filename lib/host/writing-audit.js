export const theoremChecks = {
  quantifiers: '逐项核对前提、结论和“任意、存在、不存在”的作用域。找出重复量词、换用另一组对象和逆命题。',
  thresholds: '保留严格与非严格不等式、阈值和结论强度。矩阵满秩、达到正的最小特征值阈值、参数收敛分别检查。',
  timing: '明确结论是某个时刻、到某个时刻或整个区间成立。使用区间内外结论时，核对证明是否依赖单调性。',
  boundary: '查每个分支和符号的定义，尤其分母为零、正参数取零、等号和极限。对照可用的证明或定义，缺证据写 insufficient。',
};

function normalize(value) { return value.replace(/\s+/g, ' ').trim(); }

export function matchedQuote(value, text) {
  if (typeof value !== 'string' || value.length > 850) return '';
  const quote = normalize(value);
  return quote && normalize(text).includes(quote) ? quote : '';
}

export function quoteOccurs(quote, text) {
  return normalize(text).includes(quote);
}

export function reviewAudit(reply, targets, draft, excerpts) {
  const formal = targets.filter(({ genre }) => genre === 'theorem' || genre === 'proof');
  if (!Array.isArray(reply.audit) || reply.audit.length !== formal.length * Object.keys(theoremChecks).length) return null;
  const byId = new Map(reply.audit.map((item) => [item?.target + ':' + item?.criterion, item]));
  const checked = [];
  for (const target of formal) {
    const edit = draft.find(({ id }) => id === target.id);
    for (const criterion of Object.keys(theoremChecks)) {
      const item = byId.get(target.id + ':' + criterion);
      const state = item?.state;
      const quote = matchedQuote(item?.quote, edit.latex || target.before);
      const evidence = typeof item?.evidence === 'string' ? item.evidence.trim().slice(0, 700) : '';
      if (!quote || !evidence || !['pass', 'revise', 'insufficient', 'not_applicable'].includes(state) ||
          (criterion === 'quantifiers' && state === 'not_applicable')) return null;
      const reference = item.source === target.file ? matchedQuote(item.sourceQuote, target.before) : '';
      const sourceQuote = reference || excerpts.filter(({ file }) => file === item.source)
        .map(({ text }) => matchedQuote(item.sourceQuote, text)).find(Boolean) || '';
      if (state === 'pass' && !sourceQuote) return null;
      checked.push({ target: target.id, criterion, state, quote, evidence, source: sourceQuote ? item.source : '', sourceQuote });
    }
  }
  return checked;
}
