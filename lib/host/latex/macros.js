/**
 * Preamble scanning, user macro collection/expansion and theorem declarations.
 *
 * The parser expands user-defined macros textually before block parsing (much like
 * TeX's own expansion), instead of only forwarding them to KaTeX, because the same
 * macros are used in captions, section titles and text. Expansion is bounded by a
 * recursion depth and an output-size limit so a pathological definition can never
 * hang the host process.
 */
import {
  readCommandName,
  readArg,
  readOptionalArg,
  readBalanced,
  readStar,
  skipSpaces,
} from './util.js';

const MAX_EXPANSION_DEPTH = 12;
const MAX_EXPANSION_OUTPUT = 4 * 1024 * 1024;
const MAX_EXPANSION_STEPS = 20000;

const DEFINITION_COMMANDS = new Set([
  'newcommand', 'renewcommand', 'providecommand', 'def', 'DeclareMathOperator',
  'newtheorem',
]);

/** Strip a leading backslash from a command-name argument. */
function bareName(raw) {
  return String(raw || '').trim().replace(/^\\/, '').trim();
}

function readMacroNameArg(text, i) {
  const pos = skipSpaces(text, i);
  if (text[pos] === '{') {
    const group = readBalanced(text, pos);
    return { name: bareName(group.value), end: group.end };
  }
  if (text[pos] === '\\') {
    const cmd = readCommandName(text, pos);
    return { name: cmd.name, end: cmd.end };
  }
  return { name: '', end: pos };
}

/** Parse \newcommand / \renewcommand / \providecommand starting after the command. */
function parseNewCommand(text, i, macros) {
  let pos = i;
  const star = readStar(text, pos);
  pos = star.end;
  const namePart = readMacroNameArg(text, pos);
  pos = namePart.end;
  let nargs = 0;
  let def = null;
  const nOpt = readOptionalArg(text, pos);
  if (nOpt.found) {
    const parsed = parseInt(nOpt.value.trim(), 10);
    nargs = Number.isFinite(parsed) ? Math.max(0, Math.min(9, parsed)) : 0;
    pos = nOpt.end;
    const defOpt = readOptionalArg(text, pos);
    if (defOpt.found) {
      def = defOpt.value;
      pos = defOpt.end;
    }
  }
  const body = readArg(text, pos);
  pos = body.end;
  if (namePart.name && body.found) {
    macros.set(namePart.name, { nargs, default: def, body: body.value });
  }
  return pos;
}

/** Parse plain \def (parameter text is flattened, only #n count is kept). */
function parseDef(text, i, macros) {
  let pos = skipSpaces(text, i);
  if (text[pos] !== '\\') return pos;
  const cmd = readCommandName(text, pos);
  pos = cmd.end;
  // Parameter text runs up to the opening brace of the body.
  let paramText = '';
  while (pos < text.length && text[pos] !== '{') {
    paramText += text[pos];
    pos += 1;
  }
  const body = readArg(text, pos);
  if (!cmd.name || !body.found) return body.end;
  let maxArg = 0;
  const re = /#([1-9])/g;
  let m;
  while ((m = re.exec(paramText)) !== null) maxArg = Math.max(maxArg, Number(m[1]));
  macros.set(cmd.name, { nargs: maxArg, default: null, body: body.value });
  return body.end;
}

/** Parse \DeclareMathOperator{\name}{text}. */
function parseDeclareMathOperator(text, i, macros) {
  let pos = i;
  const star = readStar(text, pos);
  pos = star.end;
  const namePart = readMacroNameArg(text, pos);
  pos = namePart.end;
  const body = readArg(text, pos);
  pos = body.end;
  if (namePart.name && body.found) {
    macros.set(namePart.name, {
      nargs: 0,
      default: null,
      body: `\\operatorname${star.starred ? '*' : ''}{${body.value}}`,
    });
  }
  return pos;
}

/** Parse \newtheorem (all standard optional-argument forms). */
function parseNewTheorem(text, i, theoremDefs) {
  let pos = i;
  const star = readStar(text, pos);
  pos = star.end;
  const env = readArg(text, pos);
  pos = env.end;
  let shared = null;
  let within = null;
  const optShared = readOptionalArg(text, pos);
  if (optShared.found) {
    shared = bareName(optShared.value);
    pos = optShared.end;
  }
  const title = readArg(text, pos);
  pos = title.end;
  const optWithin = readOptionalArg(text, pos);
  if (optWithin.found) {
    within = bareName(optWithin.value);
    pos = optWithin.end;
  }
  const envName = bareName(env.value);
  if (envName) {
    theoremDefs[envName] = {
      title: title.found ? title.value.trim() : '',
      shared: shared || null,
      within: within || null,
      starred: star.starred,
    };
  }
  return pos;
}

/**
 * Scan the preamble for metadata, user macros, theorem declarations and options.
 * @param {string} preambleText
 */
export function scanPreamble(preambleText) {
  const text = String(preambleText || '');
  const result = {
    className: 'article',
    classOptions: '',
    packages: [],
    title: '',
    author: '',
    date: '',
    journal: '',
    keywords: '',
    maketitle: false,
    macros: new Map(),
    theoremDefs: {},
    graphicsPaths: [],
    bibStyle: null,
    bibFiles: [],
    secnumdepth: null,
  };
  let i = 0;
  let guard = 0;
  while (i < text.length && guard < 200000) {
    guard += 1;
    const idx = text.indexOf('\\', i);
    if (idx < 0) break;
    const cmd = readCommandName(text, idx);
    const name = cmd.name;
    let pos = cmd.end;
    switch (name) {
      case 'documentclass': {
        const opt = readOptionalArg(text, pos);
        if (opt.found) {
          result.classOptions = opt.value.trim();
          pos = opt.end;
        }
        const arg = readArg(text, pos);
        if (arg.found) {
          result.className = arg.value.trim() || 'article';
          pos = arg.end;
        }
        break;
      }
      case 'usepackage': {
        const opt = readOptionalArg(text, pos);
        if (opt.found) pos = opt.end;
        const arg = readArg(text, pos);
        if (arg.found) {
          for (const pkg of arg.value.split(',')) {
            const trimmed = pkg.trim();
            if (trimmed) result.packages.push(trimmed);
          }
          pos = arg.end;
        }
        break;
      }
      case 'title':
      case 'author':
      case 'date':
      case 'journal':
      case 'keywords': {
        const arg = readArg(text, pos);
        if (arg.found) {
          result[name] = arg.value;
          pos = arg.end;
        }
        break;
      }
      case 'maketitle':
        result.maketitle = true;
        break;
      case 'newcommand':
      case 'renewcommand':
      case 'providecommand':
        pos = parseNewCommand(text, pos, result.macros);
        break;
      case 'def':
        pos = parseDef(text, pos, result.macros);
        break;
      case 'DeclareMathOperator':
        pos = parseDeclareMathOperator(text, pos, result.macros);
        break;
      case 'newtheorem':
        pos = parseNewTheorem(text, pos, result.theoremDefs);
        break;
      case 'graphicspath': {
        const arg = readArg(text, pos);
        if (arg.found) {
          const re = /\{([^{}]*)\}/g;
          let m;
          let found = false;
          while ((m = re.exec(arg.value)) !== null) {
            const dir = m[1].trim();
            if (dir) result.graphicsPaths.push(dir);
            found = true;
          }
          if (!found) {
            for (const dir of arg.value.split(/\s+/)) if (dir.trim()) result.graphicsPaths.push(dir.trim());
          }
          pos = arg.end;
        }
        break;
      }
      case 'bibliographystyle': {
        const arg = readArg(text, pos);
        if (arg.found) {
          result.bibStyle = arg.value.trim();
          pos = arg.end;
        }
        break;
      }
      case 'setcounter': {
        const counter = readArg(text, pos);
        if (!counter.found) break;
        const value = readArg(text, counter.end);
        pos = value.found ? value.end : counter.end;
        if (counter.value.trim() === 'secnumdepth' && value.found) result.secnumdepth = value.value.trim();
        break;
      }
      case 'bibliography': {
        const arg = readArg(text, pos);
        if (arg.found) {
          for (const name of arg.value.split(',')) {
            const trimmed = name.trim();
            if (trimmed) result.bibFiles.push(trimmed);
          }
          pos = arg.end;
        }
        break;
      }
      case 'addbibresource': {
        const opt = readOptionalArg(text, pos);
        if (opt.found) pos = opt.end;
        const arg = readArg(text, pos);
        if (arg.found) {
          const trimmed = arg.value.trim();
          if (trimmed) result.bibFiles.push(trimmed);
          pos = arg.end;
        }
        break;
      }
      default:
        // Unknown command: keep scanning after the command name; its arguments are
        // still scanned for commands (harmless for definitions of interest).
        break;
    }
    i = Math.max(pos, cmd.end, i + 1);
  }
  return result;
}

/** Substitute macro arguments (#1..#9, ##) into a macro body. */
function substituteArgs(body, args) {
  let out = '';
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '#') {
      const next = body[i + 1];
      if (next === '#') {
        out += '#';
        i += 2;
        continue;
      }
      if (next >= '1' && next <= '9') {
        out += args[Number(next) - 1] ?? '';
        i += 2;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Expand user macros in `text`. Unknown commands and escaped characters are left
 * untouched. Iterative with a bounded recursion depth; never throws.
 * @param {string} text
 * @param {Map<string, {nargs:number, default:string|null, body:string}>} macros
 * @returns {string}
 */
export function expandMacros(text, macros) {
  const source = String(text ?? '');
  if (!macros || macros.size === 0) return source;
  let steps = 0;
  let truncated = false;

  function expand(value, depth) {
    if (!value || depth > MAX_EXPANSION_DEPTH || truncated) return value;
    let out = '';
    let i = 0;
    while (i < value.length) {
      const ch = value[i];
      if (ch !== '\\') {
        out += ch;
        i += 1;
        continue;
      }
      const cmd = readCommandName(value, i);
      const def = macros.get(cmd.name);
      if (!def || cmd.name === '\\') {
        out += value.slice(i, cmd.end);
        i = cmd.end;
        continue;
      }
      steps += 1;
      if (steps > MAX_EXPANSION_STEPS) {
        truncated = true;
        out += value.slice(i);
        break;
      }
      let pos = cmd.end;
      const args = [];
      for (let k = 0; k < def.nargs; k += 1) {
        const opt = readOptionalArg(value, pos);
        if (k === 0 && def.default != null && opt.found) {
          args.push(opt.value);
          pos = opt.end;
          continue;
        }
        if (opt.found) {
          // Bracketed content where a required argument was expected: treat empty.
          args.push('');
          continue;
        }
        const req = readArg(value, pos);
        if (req.found) {
          args.push(req.value);
          pos = req.end;
        } else {
          args.push('');
        }
      }
      const substituted = substituteArgs(def.body, args);
      out += expand(substituted, depth + 1);
      i = pos;
      if (out.length > MAX_EXPANSION_OUTPUT) {
        truncated = true;
        out += value.slice(i);
        break;
      }
    }
    return out;
  }

  return expand(source, 0);
}

/**
 * Collect (and remove) definition commands that appear in the document body.
 * Body definitions are rare but harmless to support; multi-line definitions are
 * only handled when they fit on one logical line.
 * @returns {string} the line without definition commands
 */
export function stripBodyDefinitions(line, macros, theoremDefs) {
  const text = String(line ?? '');
  if (!text.includes('\\')) return text;
  let out = '';
  let i = 0;
  let guard = 0;
  while (i < text.length && guard < 10000) {
    guard += 1;
    const idx = text.indexOf('\\', i);
    if (idx < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, idx);
    const cmd = readCommandName(text, idx);
    let pos = cmd.end;
    switch (cmd.name) {
      case 'newcommand':
      case 'renewcommand':
      case 'providecommand':
        pos = parseNewCommand(text, pos, macros);
        break;
      case 'def':
        pos = parseDef(text, pos, macros);
        break;
      case 'DeclareMathOperator':
        pos = parseDeclareMathOperator(text, pos, macros);
        break;
      case 'newtheorem':
        pos = parseNewTheorem(text, pos, theoremDefs);
        break;
      default:
        out += text.slice(idx, cmd.end);
        pos = cmd.end;
        break;
    }
    i = Math.max(pos, idx + 1);
  }
  return guard >= 10000 ? text : out;
}

/**
 * Build the `macros` object for KaTeX. Only zero-argument macros can be forwarded;
 * parametrised macros have already been expanded textually.
 */
export function katexMacrosFrom(macros) {
  const out = {};
  if (!macros) return out;
  for (const [name, def] of macros) {
    if (!/^[A-Za-z@]+$/.test(name)) continue;
    if (def.nargs === 0 && typeof def.body === 'string') out[`\\${name}`] = def.body;
  }
  return out;
}

export { DEFINITION_COMMANDS };
