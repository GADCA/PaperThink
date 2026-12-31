/**
 * Server-side KaTeX rendering for PaperThink.
 *
 * KaTeX itself is vendored under `paperread-plugin/vendor/katex/` and imported as
 * plain ESM, so no npm dependency is needed. The wrapper is deliberately defensive:
 * malformed formulas must never throw into the parser; instead KaTeX error markup is
 * returned together with `ok:false` and the caller records a warning.
 */
import katex from '../../vendor/katex/katex.mjs';

const BASE_OPTIONS = {
  throwOnError: false,
  strict: false,
  trust: true,
  output: 'html',
  errorColor: '#cc0000',
};

/** Read a balanced `{...}` group starting at `open` (index of `{`). */
function readBraced(text, open) {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { value: text.slice(open + 1, i), end: i + 1 };
    }
    i += 1;
  }
  return { value: text.slice(open + 1), end: text.length, unclosed: true };
}

/** Remove `\label{...}`, `\nonumber`, `\notag`, `\tag{...}` and friends. */
function stripCommandWithArgs(text, name) {
  const re = new RegExp(`\\\\${name}\\*?(?:\\[[^\\]]*\\])?\\s*`, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    let end = m.index + m[0].length;
    while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end += 1;
    // Optional arguments (e.g. \allowdisplaybreaks[4]) then one required group.
    let advanced = false;
    for (let k = 0; k < 2; k += 1) {
      while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end += 1;
      if (text[end] === '[') {
        const close = text.indexOf(']', end + 1);
        if (close < 0) break;
        end = close + 1;
        advanced = true;
        continue;
      }
      break;
    }
    while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end += 1;
    if (text[end] === '{') {
      out += text.slice(last, m.index);
      const group = readBraced(text, end);
      end = group.end;
      last = end;
      re.lastIndex = end;
      continue;
    }
    if (advanced) {
      out += text.slice(last, m.index);
      last = end;
      re.lastIndex = end;
    }
  }
  out += text.slice(last);
  return out;
}

/**
 * Neutralise LaTeX-only constructs that KaTeX does not understand.
 * `\eqref`/`\ref` cannot be resolved here (no label registry); they become `\text{(?)}`
 * and the parser normally rewrites them before calling renderMath.
 */
export function stripMathOnlyConstructs(tex) {
  let out = String(tex ?? '');
  out = stripCommandWithArgs(out, 'label');
  out = stripCommandWithArgs(out, 'tag');
  out = stripCommandWithArgs(out, 'intertext');
  out = stripCommandWithArgs(out, 'allowdisplaybreaks');
  out = stripCommandWithArgs(out, 'displaybreak');
  out = out.replace(/\\nonumber\b/g, '');
  out = out.replace(/\\notag\b/g, '');
  // \hspace{...} -> \kern{...}; \vspace disappears.
  out = out.replace(/\\(?:hspace|hskip)\*?\s*/g, '@@HSPACE@@');
  out = out.replace(/@@HSPACE@@(\s*)(\{)/g, '\\kern$1$2');
  out = out.replace(/\\(?:vspace|vskip)\*?\s*\{[^{}]*\}/g, '');
  out = out.replace(/\\eqref\s*\{[^{}]*\}/g, '\\text{(?)}');
  out = out.replace(/\\ref\s*\{[^{}]*\}/g, '\\text{?}');
  out = out.replace(/\\pageref\s*\{[^{}]*\}/g, '\\text{?}');
  return out;
}

/**
 * Render one TeX snippet to KaTeX HTML.
 * @param {string} tex
 * @param {{display?:boolean, macros?:object, untrusted?:boolean}} [options]
 * @returns {{html:string, ok:boolean, error:string|null}}
 */
export function renderMath(tex, options = {}) {
  const display = !!options.display;
  const macros = options.macros && typeof options.macros === 'object' ? options.macros : {};
  const cleaned = stripMathOnlyConstructs(tex);
  try {
    const html = katex.renderToString(cleaned, {
      ...BASE_OPTIONS,
      trust: options.untrusted ? false : BASE_OPTIONS.trust,
      displayMode: display,
      macros,
    });
    const failed = typeof html === 'string' && html.includes('katex-error');
    const titleMatch = failed ? /title="([^"]*)"/.exec(html) : null;
    return {
      html,
      ok: !failed,
      error: failed ? decodeErrorText(titleMatch ? titleMatch[1] : 'KaTeX render error') : null,
    };
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    return {
      html: `<span class="katex-error" title="${escapeAttr(message)}">${escapeHtml(cleaned)}</span>`,
      ok: false,
      error: message,
    };
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/"/g, '&quot;');
}

function decodeErrorText(value) {
  return String(value)
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
