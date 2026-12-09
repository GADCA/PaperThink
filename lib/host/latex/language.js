/** Classify prose rather than the LaTeX commands and citation keys around it. */
export function manuscriptLanguage(value) {
  const text = String(value || '')
    .replace(/(?:^|[^\\])%[^\n]*/g, '')
    .replace(/\$\$[\s\S]*?\$\$|(?<!\\)\$[^\n$]*\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, '')
    .replace(/\\(?:[A-Za-z]*cite[A-Za-z]*|eqref|ref|label|bibliography|includegraphics)\*?(?:\[[^\]]*\])*\{[^{}]*\}/g, '')
    .replace(/\\[A-Za-z@]+\*?|⟦[MRCI]\d+⟧/g, ' ');
  const han = (text.match(/\p{Script=Han}/gu) || []).length;
  const kana = (text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
  const latin = (text.match(/\p{Script=Latin}+/gu) || []).length;
  if (han >= 4 && kana * 4 < han && han >= latin * 1.5) return 'zh';
  return latin >= 3 && han < latin ? 'en' : '';
}
