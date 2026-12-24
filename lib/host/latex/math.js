/**
 * Deferred math rendering pass.
 *
 * Math nodes are created by the inline/environment parsers with `html:''` and only
 * rendered after the whole document has been parsed, because `\eqref{...}` inside
 * math needs the label registry (a forward reference is legal in LaTeX). Running
 * KaTeX only after labels are known also guarantees a single, consistent rendering
 * path for all formula sources.
 */
import { renderMath } from '../katex.js';
import { katexMacrosFrom } from './macros.js';
import { walkBlockRuns, walkRunsDeep } from './sentences.js';

/** Replace \eqref / \ref inside a math snippet using the resolved label registry. */
export function resolveMathRefs(tex, labels) {
  let out = String(tex ?? '');
  out = out.replace(/\\(?:eqref|ref|autoref|cref)\s*\{([^{}]*)\}/g, (match, label) => {
    const entry = labels[String(label).trim()];
    if (!entry || !entry.number) return '\\text{(?)}';
    const eq = /eqref|autoref|cref/.test(match) && entry.kind === 'equation';
    return eq ? `\\text{(${escapeTexText(entry.number)})}` : `\\text{${escapeTexText(entry.number)}}`;
  });
  out = out.replace(/\\label\s*\{[^{}]*\}/g, '');
  return out;
}

function escapeTexText(value) {
  return String(value).replace(/([%&#_{}$])/g, '\\$1').replace(/\\/g, '\\backslash ');
}

function warningSink(warnings, seen) {
  return (message) => {
    if (!warnings || seen.has(message)) return;
    seen.add(message);
    warnings.push(message);
  };
}

function renderNode(node, ctx) {
  if (!node || node.k !== 'math') return;
  const tex = resolveMathRefs(node.tex || '', ctx.labels);
  const result = ctx.render(tex, !!node.display);
  node.html = result.html;
  if (!result.ok) ctx.warn(`公式渲染失败: ${result.error || 'KaTeX error'}（${truncate(tex)}）`);
}

function truncate(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

function walkBlocks(blocks, visit) {
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block || typeof block !== 'object') continue;
    walkBlockRuns(block, (runs) => walkRunsDeep(runs, visit));
  }
}

/**
 * Render every math node / equation in `doc` in place.
 * @param {object} doc
 * @param {{labels:object, macros:Map|object, warnings:string[]}} ctx
 */
export function renderAllMath(doc, ctx) {
  const macros = katexMacrosFrom(ctx.macros instanceof Map ? ctx.macros : new Map());
  const seen = new Set();
  const warn = warningSink(ctx.warnings || [], seen);
  let renderCount = 0;
  const render = (tex, display) => {
    renderCount += 1;
    return renderMath(tex, { display, macros });
  };
  const visit = (node) => renderNode(node, { labels: ctx.labels || {}, render, warn });

  // meta runs
  if (doc.meta) {
    for (const key of ['title', 'author', 'date', 'keywords']) {
      walkRunsDeep(doc.meta[key], visit);
    }
    if (doc.meta.abstract) {
      walkBlocks(doc.meta.abstract.blocks, visit);
      walkRunsDeep(doc.meta.abstract.titleRuns, visit);
    }
  }
  walkBlocks(doc.rootBlocks, visit);
  const visitSection = (section) => {
    if (!section) return;
    walkRunsDeep(section.titleRuns, visit);
    walkBlocks(section.blocks, visit);
    for (const child of section.children || []) visitSection(child);
  };
  for (const section of doc.sections || []) visitSection(section);

  // equation blocks hold pre-split TeX items
  const renderEq = (blocks) => {
    for (const block of Array.isArray(blocks) ? blocks : []) {
      if (!block) continue;
      if (block.t === 'eq' && Array.isArray(block.items)) {
        for (const item of block.items) {
          const tex = resolveMathRefs(item.tex || '', ctx.labels || {});
          const result = render(tex, true);
          item.html = result.html;
          // With throwOnError off, unknown commands can survive as red literal TeX.
          if (!result.ok || /style="color:#cc0000;">\\[a-zA-Z]/.test(result.html)) {
            block.needsCompiledView = true;
          }
          if (!result.ok) warn(`公式渲染失败: ${result.error || 'KaTeX error'}（${truncate(tex)}）`);
        }
      }
      if (block.t === 'theorem' && Array.isArray(block.blocks)) renderEq(block.blocks);
      if (block.t === 'list' && Array.isArray(block.items)) {
        for (const item of block.items) if (Array.isArray(item.blocks)) renderEq(item.blocks);
      }
    }
  };
  const visitEqSections = (section) => {
    if (!section) return;
    renderEq(section.blocks);
    for (const child of section.children || []) visitEqSections(child);
  };
  renderEq(doc.rootBlocks);
  for (const section of doc.sections || []) visitEqSections(section);
}

export { walkRunsDeep };
