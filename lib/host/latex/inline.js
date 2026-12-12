/**
 * Inline (paragraph-level) LaTeX parser.
 *
 * Converts a TeX string into the contract's Inline[] model. Math nodes are created
 * with an empty `html`; `math.js` fills them in a deferred pass once the label
 * registry is complete (so `\eqref` inside math can be resolved).
 *
 * The parser never throws and strips anything it does not understand.
 */
import {
  readCommandName,
  readArg,
  readOptionalArg,
  skipSpaces,
  readBalanced,
  findEnvironmentEnd,
  findLiteralEnd,
  readStar,
} from './util.js';
import { runsToPlainText } from './sentences.js';

const ACCENTS = {
  "'": '\u0301',
  '`': '\u0300',
  '"': '\u0308',
  '~': '\u0303',
  '^': '\u0302',
  '.': '\u0307',
  '=': '\u0304',
  'u': '\u0306',
  'v': '\u030C',
  'H': '\u030B',
  'c': '\u0327',
  'k': '\u0328',
  'r': '\u030A',
};

const CITE_COMMANDS = new Set([
  'cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear',
  'citep*', 'citet*', 'upcite', 'supercite', 'parencite', 'textcite', 'autocite',
  'footcite', 'Ccite', 'Cite', 'Citep', 'Citet',
]);

const REF_COMMANDS = new Set(['ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'vref', 'nameref']);

const PLAIN_TEXT_COMMANDS = new Set([
  'text', 'textrm', 'textsf', 'textnormal', 'textup', 'textmd', 'mbox', 'hbox',
  'textsc', 'mathrm', 'mathnormal', 'textsl',
]);

/** Commands that wrap running text; value = index (1-based) of the content argument. */
const CONTENT_COMMANDS = {
  centerline: 1,
  makebox: 1,
  framebox: 1,
  fbox: 1,
  mbox: 1,
  hbox: 1,
  parbox: 2,
  raisebox: 2,
  scalebox: 2,
  resizebox: 3,
};

const STYLE_COMMANDS = {
  emph: 'emph',
  textit: 'emph',
  textsl: 'emph',
  textbf: 'strong',
  texttt: 'code',
  textsuperscript: 'sup',
  textsubscript: 'sub',
};

/** Commands whose entire argument list is silently discarded. */
const STRIP_WITH_ARG = new Set([
  'thanks', 'affiliation', 'institute', 'email', 'orcid', 'address', 'birthday',
  'newcommand', 'renewcommand', 'providecommand', 'def', 'DeclareMathOperator',
  'newtheorem', 'bibliographystyle', 'bibliography', 'printbibliography',
  'graphicspath', 'setcounter', 'addtocounter', 'numberwithin', 'pagestyle',
  'thispagestyle', 'geometry', 'hypersetup', 'captionsetup', 'lstset', 'setlength',
  'addtolength', 'definecolor', 'usepackage', 'documentclass', 'input', 'include',
  'subfile', 'includeonly', 'nocite', 'vspace', 'hspace', 'vskip', 'hskip',
  'vfill', 'hfill', 'linebreak', 'nolinebreak', 'pagebreak', 'nopagebreak',
  'newpage', 'clearpage', 'cleardoublepage', 'tableofcontents', 'listoffigures',
  'listoftables', 'appendix', 'maketitle', 'title', 'author', 'date', 'keywords',
  'centering', 'raggedright', 'raggedleft', 'normalsize', 'small', 'footnotesize',
  'scriptsize', 'tiny', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'bfseries',
  'itshape', 'rmfamily', 'sffamily', 'ttfamily', 'mdseries', 'upshape', 'slshape',
  'scshape', 'em', 'bf', 'it', 'rm', 'sf', 'tt', 'sl', 'sc', 'indent', 'noindent',
  'protect', 'relax', 'allowbreak', 'nobreak', 'sloppy', 'fussy', 'frontmatter',
  'mainmatter', 'backmatter', 'listofalgorithms', 'addcontentsline', 'markboth',
  'markright', 'pageref', 'rule', 'phantom', 'hphantom', 'vphantom', 'smash',
  'displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle', 'limits',
  'nolimits', 'notag', 'nonumber', 'label', 'tag', 'intertext', 'allowdisplaybreaks',
  'displaybreak', 'index', 'glossary', 'footnotemark', 'footnotetext', 'caption',
  'subcaption', 'counterwithin', 'usepackage', 'frontmatter', 'appendix',
]);

const SIMPLE_TEXT = {
  ldots: '…',
  dots: '…',
  textellipsis: '…',
  LaTeX: 'LaTeX',
  TeX: 'TeX',
  LaTeXe: 'LaTeX2e',
  textemdash: '—',
  textendash: '–',
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
  textunderscore: '_',
  textless: '<',
  textgreater: '>',
  copyright: '©',
  textcopyright: '©',
  S: '§',
  P: '¶',
  dag: '†',
  ddag: '‡',
  textquotedblleft: '“',
  textquotedblright: '”',
  textquoteleft: '‘',
  textquoteright: '’',
};

const MATH_ENVS = new Set([
  'equation', 'equation*', 'align', 'align*', 'gather', 'gather*', 'multline',
  'multline*', 'eqnarray', 'eqnarray*', 'displaymath', 'math', 'fleqn', 'alignat',
  'alignat*', 'flalign', 'flalign*', 'split',
]);

function cmdIs(name, set) {
  return set.has(name);
}

/** Capitalize the first alphabetic character in parsed drop-cap runs (e.g. \IEEEPARstart{p}{arameter} -> Parameter). */
function capitalizeFirstLetter(runs) {
  let done = false;
  function walk(list) {
    if (!Array.isArray(list) || done) return list;
    return list.map((node) => {
      if (done || !node || typeof node !== 'object') return node;
      if (node.k === 'text' && typeof node.v === 'string' && node.v) {
        const next = node.v.replace(/^([\s“‘"'(\[]*)([a-z\u00e0-\u00f6\u00f8-\u00fe])/, (_, pre, ch) => pre + ch.toUpperCase());
        done = true;
        return next === node.v ? node : { ...node, v: next };
      }
      if (Array.isArray(node.children)) {
        return { ...node, children: walk(node.children) };
      }
      return node;
    });
  }
  return walk(runs);
}

function transformRunsCase(runs, mode) {
  if (!Array.isArray(runs)) return runs;
  return runs.map((node) => {
    if (!node || typeof node !== 'object') return node;
    if (node.k === 'text' && typeof node.v === 'string') {
      return { ...node, v: mode === 'upper' ? node.v.toUpperCase() : node.v.toLowerCase() };
    }
    if (Array.isArray(node.children)) {
      return { ...node, children: transformRunsCase(node.children, mode) };
    }
    return node;
  });
}

/**
 * @param {string} text
 * @param {object} ctx
 * @param {{resolveImage:(p:string,o?:object)=>{src:string,alt:string,width:string|null}}} ctx
 * @returns {object[]} Inline[]
 */
export function parseInline(text, ctx = {}) {
  const input = String(text ?? '');
  const runs = [];
  let buffer = '';
  const state = {
    warnings: ctx.warnings || [],
    footnotes: ctx.footnotes || { n: 0 },
    macros: ctx.macros || {},
    depth: 0,
  };

  function pushText(value) {
    if (!value) return;
    buffer += value;
  }

  function flush() {
    if (buffer) {
      // TeX collapses runs of whitespace (including source newlines) to one space.
      const value = buffer.replace(/\s+/g, ' ');
      if (value) runs.push({ k: 'text', v: value });
      buffer = '';
    }
  }

  function pushRun(run) {
    flush();
    runs.push(run);
  }

  function appendRuns(children) {
    if (!Array.isArray(children) || children.length === 0) return;
    for (const child of children) {
      if (child && child.k === 'text') pushText(child.v);
      else pushRun(child);
    }
  }

  function parseFragment(fragment) {
    return parseInline(fragment, {
      ...ctx,
      warnings: state.warnings,
      footnotes: state.footnotes,
    });
  }

  /** Read one required argument as text; missing argument yields ''. */
  function arg(i) {
    const res = readArg(input, i);
    return res;
  }

  /** Recursively append an argument's inline content. */
  function appendArg(i) {
    const res = arg(i);
    appendRuns(parseFragment(res.value));
    return res.end;
  }

  function resolveRef(kind, label) {
    return { k: 'ref', text: '??', label: String(label || '').trim(), kind };
  }

  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];

    if (ch === '\\') {
      const cmd = readCommandName(input, i);
      const name = cmd.name;
      i = cmd.end;

      // Control symbols / escapes -------------------------------------------------
      if (name === '\\') {
        const star = readStar(input, i);
        i = star.end;
        if (input[i] === '[') {
          const opt = readOptionalArg(input, i);
          i = opt.end;
        }
        pushRun({ k: 'br' });
        continue;
      }
      if (name === ' ') {
        pushText(' ');
        continue;
      }
      if (name === ',' || name === ';' || name === ':' || name === '!') {
        pushText(' ');
        continue;
      }
      if (name === '%' || name === '&' || name === '$' || name === '#' || name === '_' || name === '{' || name === '}') {
        pushText(name);
        continue;
      }
      if (name === '(' || name === '[') {
        let end = input.indexOf(name === '(' ? '\\)' : '\\]', i);
        if (end < 0) {
          pushText(input.slice(i));
          i = n;
          continue;
        }
        pushRun({ k: 'math', html: '', tex: input.slice(i, end).trim(), display: false });
        i = end + 2;
        continue;
      }

      // Accents: \'e, \"{o}, \c{c} ... -------------------------------------------
      if (Object.prototype.hasOwnProperty.call(ACCENTS, name)) {
        let base = '';
        if (input[i] === '{') {
          const res = readBalanced(input, i);
          base = res.value;
          i = res.end;
        } else if (i < n) {
          base = input[i];
          i += 1;
        }
        if (base) {
          const first = base[0];
          const rest = base.slice(1);
          pushText((first + ACCENTS[name] + rest).normalize('NFC'));
        }
        continue;
      }

      if (name === 'begin') {
        const env = readArg(input, i);
        const envName = env.value.trim();
        if (!env.found) {
          i = env.end;
          continue;
        }
        i = env.end;
        const literal = /^(verbatim\*?|lstlisting|minted)$/.test(envName);
        const endInfo = literal
          ? findLiteralEnd(input, i, envName)
          : findEnvironmentEnd(input, i, envName);
        const content = input.slice(i, endInfo.contentEnd);
        i = endInfo.endAfter;
        if (MATH_ENVS.has(envName)) {
          pushRun({ k: 'math', html: '', tex: content.trim(), display: false });
        } else if (literal) {
          pushRun({ k: 'code', children: [{ k: 'text', v: content.replace(/^\n/, '').replace(/\n$/, '') }] });
        } else {
          appendRuns(parseFragment(content));
        }
        continue;
      }
      if (name === 'end') {
        const env = readArg(input, i);
        i = env.end;
        continue;
      }

      // Footnote ------------------------------------------------------------------
      if (name === 'footnote' || name === 'footnotetext') {
        const res = arg(i);
        i = res.end;
        state.footnotes.n += 1;
        pushRun({ k: 'footnote', n: state.footnotes.n, children: parseFragment(res.value) });
        continue;
      }

      // Links ---------------------------------------------------------------------
      if (name === 'url' || name === 'nolinkurl') {
        const res = arg(i);
        i = res.end;
        const url = res.value.trim();
        pushRun({ k: 'link', href: url, children: [{ k: 'text', v: url }] });
        continue;
      }
      if (name === 'href') {
        const urlArg = arg(i);
        const textArg = readArg(input, urlArg.end);
        i = textArg.end;
        pushRun({
          k: 'link',
          href: urlArg.value.trim(),
          children: textArg.found ? parseFragment(textArg.value) : [],
        });
        continue;
      }

      // Citations / references ------------------------------------------------------
      if (CITE_COMMANDS.has(name)) {
        let pos = i;
        for (let k = 0; k < 2; k += 1) {
          const opt = readOptionalArg(input, pos);
          if (!opt.found) break;
          pos = opt.end;
        }
        const keysArg = arg(pos);
        i = keysArg.end;
        const keys = keysArg.value
          .split(',')
          .map((key) => key.trim())
          .filter(Boolean);
        if (name !== 'nocite') pushRun({ k: 'cite', text: '[?]', keys });
        else pushText('');
        continue;
      }
      if (REF_COMMANDS.has(name)) {
        const res = arg(i);
        i = res.end;
        const kind = name === 'eqref' ? 'eqref' : 'ref';
        pushRun(resolveRef(kind, res.value));
        continue;
      }

      // Images ----------------------------------------------------------------------
      if (name === 'includegraphics') {
        const star = readStar(input, i);
        let pos = star.end;
        const opt = readOptionalArg(input, pos);
        if (opt.found) pos = opt.end;
        const res = arg(pos);
        i = res.end;
        const img = typeof ctx.resolveImage === 'function'
          ? ctx.resolveImage(res.value, opt.found ? opt.value : '')
          : { src: res.value, alt: res.value, width: null };
        const node = { k: 'img', src: img.src, alt: img.alt, width: img.width ?? null };
        if (img.pdfRel) node.pdfRel = img.pdfRel;
        if (ctx.blockImages) ctx.blockImages.push(node);
        else pushRun(node);
        continue;
      }

      // Style commands --------------------------------------------------------------
      if (Object.prototype.hasOwnProperty.call(STYLE_COMMANDS, name)) {
        const res = arg(i);
        i = res.end;
        pushRun({ k: STYLE_COMMANDS[name], children: parseFragment(res.value) });
        continue;
      }
      if (name === 'textcolor' || name === 'colorbox' || name === 'fcolorbox') {
        if (name === 'textcolor') {
          const colorArg = arg(i);
          const content = readArg(input, colorArg.end);
          i = content.end;
          appendRuns(parseFragment(content.value));
        } else if (name === 'colorbox') {
          const colorArg = arg(i);
          i = colorArg.end;
          appendRuns(parseFragment(colorArg.value));
        } else {
          const frame = arg(i);
          const bg = readArg(input, frame.end);
          const txt = readArg(input, bg.end);
          i = txt.end;
          appendRuns(parseFragment(txt.value));
        }
        continue;
      }
      if (name === 'color') {
        const res = arg(i);
        i = res.end;
        continue;
      }
      if (name === 'underline' || name === 'uline' || name === 'uwave') {
        const res = arg(i);
        i = res.end;
        appendRuns(parseFragment(res.value));
        continue;
      }
      if (name === 'ensuremath') {
        const res = arg(i);
        i = res.end;
        pushRun({ k: 'math', html: '', tex: res.value.trim(), display: false });
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(CONTENT_COMMANDS, name)) {
        const wanted = CONTENT_COMMANDS[name];
        let pos = i;
        let content = '';
        for (let k = 1; k <= wanted; k += 1) {
          const opt = readOptionalArg(input, pos);
          if (opt.found) {
            pos = opt.end;
            k -= 1;
            continue;
          }
          const res = readArg(input, pos);
          if (!res.found) break;
          if (k === wanted) content = res.value;
          pos = res.end;
        }
        i = pos;
        appendRuns(parseFragment(content));
        continue;
      }
      if (PLAIN_TEXT_COMMANDS.has(name)) {
        const res = arg(i);
        i = res.end;
        appendRuns(parseFragment(res.value));
        continue;
      }
      if (name === 'texorpdfstring') {
        const first = arg(i);
        const second = readArg(input, first.end);
        i = second.end;
        appendRuns(parseFragment(first.value));
        continue;
      }

      // Drop-cap commands (IEEEtran \IEEEPARstart{P}{arameter}, \lettrine[...]{P}{arameter}, \PARstart, \dropcap)
      if (
        name === 'IEEEPARstart' ||
        name === 'PARstart' ||
        name === 'lettrine' ||
        name === 'dropcap' ||
        name === 'DropCap' ||
        name === 'initial'
      ) {
        let pos = readStar(input, i).end;
        // Consume any optional [...] layout args (e.g. \lettrine[lines=2]{P}{arameter})
        for (let k = 0; k < 2; k += 1) {
          const opt = readOptionalArg(input, pos);
          if (!opt.found) break;
          pos = opt.end;
        }
        const first = readArg(input, pos);
        pos = first.end;
        const twoArgStandard = name === 'IEEEPARstart' || name === 'PARstart' || name === 'lettrine';
        let second = { found: false, value: '', end: pos };
        if (twoArgStandard || input[skipSpaces(input, pos)] === '{') {
          second = readArg(input, pos);
          if (second.found) pos = second.end;
        }
        i = pos;
        const firstRuns = first.found ? capitalizeFirstLetter(parseFragment(first.value)) : [];
        const secondRuns = second.found ? parseFragment(second.value) : [];
        appendRuns(firstRuns);
        appendRuns(secondRuns);
        continue;
      }
      if (name === 'MakeUppercase' || name === 'MakeTextUppercase' || name === 'uppercase') {
        const res = arg(i);
        i = res.end;
        appendRuns(transformRunsCase(parseFragment(res.value), 'upper'));
        continue;
      }
      if (name === 'MakeLowercase' || name === 'MakeTextLowercase' || name === 'lowercase') {
        const res = arg(i);
        i = res.end;
        appendRuns(transformRunsCase(parseFragment(res.value), 'lower'));
        continue;
      }

      // Layout / typography ---------------------------------------------------------
      if (name === 'newline' || name === 'linebreak') {
        readStar(input, i);
        pushRun({ k: 'br' });
        continue;
      }
      if (name === 'par') {
        // Keep the paragraph's stable block ID, but retain explicit TeX
        // paragraph boundaries for sentence rendering and translation.
        flush();
        if (runs.length && runs.at(-1).k !== 'br') runs.push({ k: 'br', paragraph: true });
        while (i < n && /\s/.test(input[i])) i++;
        continue;
      }
      if (name === 'quad' || name === 'qquad' || name === 'enspace') {
        pushText(' ');
        continue;
      }
      if (name === 'today') {
        pushText('');
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(SIMPLE_TEXT, name)) {
        pushText(SIMPLE_TEXT[name]);
        continue;
      }
      if (cmdIs(name, STRIP_WITH_ARG)) {
        // Consume up to two following argument groups (and optional args) so the
        // contents never leak into the paragraph text.
        let pos = i;
        for (let k = 0; k < 3; k += 1) {
          const opt = readOptionalArg(input, pos);
          if (opt.found) {
            pos = opt.end;
            continue;
          }
          const req = readArg(input, pos);
          if (req.found) {
            pos = req.end;
            continue;
          }
          break;
        }
        i = pos;
        continue;
      }

      // Unknown commands: drop the command and any directly attached arguments.
      {
        let pos = i;
        for (let k = 0; k < 2; k += 1) {
          const opt = readOptionalArg(input, pos);
          if (opt.found) {
            pos = opt.end;
            continue;
          }
          const req = readArg(input, pos);
          if (req.found) {
            pos = req.end;
            continue;
          }
          break;
        }
        if (pos !== i) i = pos;
      }
      continue;
    }

    // Inline math ------------------------------------------------------------------
    if (ch === '$') {
      const double = input[i + 1] === '$';
      const closer = double ? '$$' : '$';
      let pos = i + closer.length;
      let end = -1;
      while (pos < n) {
        if (input[pos] === '\\') {
          pos += 2;
          continue;
        }
        if (input[pos] === '$') {
          if (double) {
            if (input[pos + 1] === '$') {
              end = pos;
              break;
            }
          } else {
            end = pos;
            break;
          }
        }
        pos += 1;
      }
      if (end < 0) {
        pushText(ch);
        i += 1;
        continue;
      }
      pushRun({ k: 'math', html: '', tex: input.slice(i + closer.length, end).trim(), display: false });
      i = end + closer.length;
      continue;
    }

    // Group: recurse so nested commands are parsed.
    if (ch === '{') {
      const group = readBalanced(input, i);
      appendRuns(parseFragment(group.value));
      i = group.end;
      continue;
    }
    if (ch === '}') {
      i += 1;
      continue;
    }

    if (ch === '~') {
      pushText('\u00A0');
      i += 1;
      continue;
    }
    if (ch === '%') {
      // Defensive: comments should already be stripped.
      const nl = input.indexOf('\n', i);
      i = nl < 0 ? n : nl + 1;
      continue;
    }
    if (ch === '`' && input[i + 1] === '`') {
      pushText('“');
      i += 2;
      continue;
    }
    if (ch === "'" && input[i + 1] === "'") {
      pushText('”');
      i += 2;
      continue;
    }
    if (ch === '-' && input[i + 1] === '-') {
      if (input[i + 2] === '-') {
        pushText('—');
        i += 3;
      } else {
        pushText('–');
        i += 2;
      }
      continue;
    }
    if (ch === '!' && input[i + 1] === '`') {
      pushText('¡');
      i += 2;
      continue;
    }
    if (ch === '?' && input[i + 1] === '`') {
      pushText('¿');
      i += 2;
      continue;
    }
    pushText(ch);
    i += 1;
  }
  flush();
  if (runs.at(-1)?.paragraph) runs.pop();
  return runs;
}

/** Parse inline content then return plain text (used for optional theorem titles). */
export function inlinePlainText(text, ctx = {}) {
  return runsToPlainText(parseInline(text, ctx));
}

export { CITE_COMMANDS, REF_COMMANDS, MATH_ENVS };
