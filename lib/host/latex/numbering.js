/**
 * LaTeX counter model used by the PaperThink parser.
 *
 * Article-like classes map \section -> level 1 ... \subparagraph -> level 5.
 * Chapter-like classes (report/book/memoir/ctexbook, or a document that uses
 * \chapter) map \chapter -> level 1, \section -> level 2, ...
 * `\appendix` turns the top-level counter into letters (A, B, ...) and resets it.
 */
import { toLetters } from './util.js';

const CHAPTER_CLASSES = /^(report|book|memoir|scrreprt|scrbook|ctexrep|ctexbook|extreport|extbook|tufte-book)$/i;

export function classUsesChapter(className) {
  return CHAPTER_CLASSES.test(String(className || '').trim());
}

export function headingLevels(usesChapter) {
  if (usesChapter) {
    return { chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5, subparagraph: 6 };
  }
  return { section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 };
}

export function createNumbering({ usesChapter, className, classOptions, secnumdepth, theoremDefs = {}, baseClass }) {
  const levels = headingLevels(usesChapter);
  const sections = Array(7).fill(0); // index 0 unused
  const options = String(classOptions || '').split(',').map((option) => option.trim());
  const ieee = /^(IEEEtran|ieeecolor)$/i.test(className || '');
  let numberDepth = usesChapter ? 2 : 3;
  if (ieee && !options.includes('comsoc') && !(options.includes('compsoc') && options.includes('conference'))) {
    numberDepth = 4;
  }
  setSectionNumberDepth(secnumdepth);
  let appendix = false;
  let mainMatter = true;
  const countersWithinChapter = /^ctex(?:book|rep)$/i.test(baseClass || className);
  let equation = 0;
  let figure = 0;
  let table = 0;
  let algorithm = 0;
  let idSeq = 0;
  // Theorem counters are keyed by "effective counter name". A shared counter
  // (`\newtheorem{lem}[thm]{Lemma}`) stores its value under the shared name so
  // lemma/theorem share one sequence, exactly like LaTeX.
  const theoremCounters = new Map();

  function sectionNumber(level) {
    return sections.slice(1, level + 1).map((value, index) =>
      index === 0 && appendix ? toLetters(value) : String(value)).join('.');
  }

  function resetScopedTheorems(fromLevel) {
    for (const [key, counter] of theoremCounters) {
      if (counter.level >= fromLevel) theoremCounters.delete(key);
    }
  }

  function nextId(prefix) {
    idSeq += 1;
    return `${prefix}${idSeq}`;
  }

  function resetDeeper(level) {
    sections.fill(0, level + 1);
  }

  function setSectionNumberDepth(value) {
    const depth = String(value ?? '').trim();
    if (/^[+-]?\d+$/.test(depth)) numberDepth = Number(depth);
  }

  /**
   * Compute the number for a new heading.
   * @returns {{number:string|null, level:number}}
   */
  function newSection(level, starred) {
    let number = null;
    // A chapter is LaTeX depth 0 even though its display level starts at 1.
    if (mainMatter && !starred && level - Number(usesChapter) <= numberDepth) {
      sections[level] += 1;
      if (level === 1 && countersWithinChapter) equation = figure = table = 0;
      resetDeeper(level);
      resetScopedTheorems(level);
      number = sectionNumber(level);
    }
    return number;
  }

  function startAppendix() {
    appendix = true;
    sections[1] = 0;
    resetDeeper(1);
    resetScopedTheorems(1);
  }

  function isAppendix() {
    return appendix;
  }

  function displayNumber(value) {
    return countersWithinChapter && sections[1] ? `${sectionNumber(1)}.${value}` : String(value);
  }

  function nextEquation() {
    equation += 1;
    return equation;
  }

  function nextFigure() {
    figure += 1;
    return figure;
  }

  function nextTable() {
    table += 1;
    return table;
  }

  function nextAlgorithm() {
    algorithm += 1;
    return algorithm;
  }

  function theoremOwner(name) {
    const seen = new Set([name]);
    while (theoremDefs[name]?.shared && !seen.has(theoremDefs[name].shared)) {
      name = theoremDefs[name].shared;
      seen.add(name);
    }
    return name;
  }

  function nextTheorem(envName) {
    const key = theoremOwner(envName);
    const within = theoremDefs[key]?.within;
    const level = levels[within] || 0;
    const parent = !level && within ? theoremCounters.get(theoremOwner(within)) : null;
    const prefix = level ? sectionNumber(level) : parent?.number || '';
    const previous = theoremCounters.get(key);
    const count = previous && previous.parent === parent && previous.prefix === prefix ? previous.count + 1 : 1;
    const number = prefix ? `${prefix}.${count}` : String(count);
    theoremCounters.set(key, { count, number, prefix, level: level || parent?.level || 0, parent });
    return number;
  }

  return {
    levels,
    nextId,
    newSection,
    setMainMatter: (value) => { mainMatter = value; },
    displayNumber,
    setSectionNumberDepth,
    startAppendix,
    isAppendix,
    nextEquation,
    nextFigure,
    nextTable,
    nextAlgorithm,
    nextTheorem,
  };
}
