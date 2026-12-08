/**
 * Low-level TeX scanning helpers shared by the PaperThink LaTeX parser modules.
 * Everything here is synchronous and side-effect free.
 */

const LETTER = /[A-Za-z@]/;
const SPACE = /[ \t\r\n]/;

/** Find the first unescaped TeX comment marker in a physical line. */
export function findCommentStart(line) {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\') i += 1;
    else if (line[i] === '%') return i;
  }
  return -1;
}

export function isSpaceChar(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

/** Skip whitespace (not comments; comments are stripped before parsing). */
export function skipSpaces(text, i) {
  let pos = i;
  while (pos < text.length && isSpaceChar(text[pos])) pos += 1;
  return pos;
}

/** Read a command name at `i` (which must point at a backslash). */
export function readCommandName(text, i) {
  if (text[i] !== '\\') return { name: '', end: i };
  if (i + 1 >= text.length) return { name: '\\', end: i + 1 };
  if (LETTER.test(text[i + 1])) {
    let pos = i + 1;
    while (pos < text.length && LETTER.test(text[pos])) pos += 1;
    return { name: text.slice(i + 1, pos), end: pos };
  }
  return { name: text[i + 1], end: i + 2 };
}

/**
 * Read a balanced `{...}` group. `open` must point at the opening character.
 * Returns the raw inner text (excluding braces) plus the index after the group.
 * Never throws: unbalanced input consumes the remaining text and flags `unclosed`.
 */
export function readBalanced(text, open) {
  if (text[open] !== '{') return { value: '', end: open, unclosed: false };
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
      if (depth === 0) return { value: text.slice(open + 1, i), end: i + 1, unclosed: false };
    }
    i += 1;
  }
  return { value: text.slice(open + 1), end: text.length, unclosed: true };
}

/** Peek whether a balanced group starts at `i` (after optional spaces). */
export function startsGroup(text, i) {
  const p = skipSpaces(text, i);
  return p < text.length && text[p] === '{' ? p : -1;
}

/** Read a `{...}` argument after optional spaces; returns {value,end,found}. */
export function readArg(text, i) {
  const open = skipSpaces(text, i);
  if (open >= text.length || text[open] !== '{') return { value: '', end: open, found: false };
  const group = readBalanced(text, open);
  return { value: group.value, end: group.end, found: true, unclosed: group.unclosed };
}

/**
 * Read an optional `[...]` argument after optional spaces. Braces inside the
 * optional argument are balanced so `[see {A]}]`-style content is tolerated.
 */
export function readOptionalArg(text, i) {
  const open = skipSpaces(text, i);
  if (open >= text.length || text[open] !== '[') return { value: '', end: open, found: false };
  let depthBrace = 0;
  let depthBracket = 0;
  let pos = open;
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === '\\') {
      pos += 2;
      continue;
    }
    if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace -= 1;
    else if (ch === '[' && depthBrace === 0) depthBracket += 1;
    else if (ch === ']' && depthBrace === 0) {
      depthBracket -= 1;
      if (depthBracket === 0) return { value: text.slice(open + 1, pos), end: pos + 1, found: true };
    }
    pos += 1;
  }
  return { value: text.slice(open + 1), end: text.length, found: true, unclosed: true };
}

/** Strip an optional star directly after a command. */
export function readStar(text, i) {
  const pos = skipSpaces(text, i);
  if (text[pos] === '*') return { starred: true, end: pos + 1 };
  return { starred: false, end: i };
}

/** Read the environment name from `\begin`/`\end` (index after the command). */
export function readEnvName(text, i) {
  return readArg(text, i);
}

/**
 * Find the matching `\end{envName}` for an environment whose content starts at
 * `contentStart`. Nested environments are tracked with a proper stack so that
 * same-name or cross-name nesting is handled. Verbatim-like environments should
 * use `findLiteralEnd` instead (their payload may contain backslashes).
 *
 * @returns {{contentEnd:number, endAfter:number, unclosed:boolean}}
 */
export function findEnvironmentEnd(text, contentStart, envName) {
  const stack = [];
  let i = contentStart;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '\\') {
      const cmd = readCommandName(text, i);
      if (cmd.name === 'begin' || cmd.name === 'end') {
        const arg = readArg(text, cmd.end);
        const name = arg.value.trim();
        if (!arg.found) {
          i = cmd.end;
          continue;
        }
        if (cmd.name === 'begin') {
          stack.push(name);
        } else {
          if (stack.length > 0 && stack[stack.length - 1] === name) {
            stack.pop();
          } else {
            // Unbalanced close: pop down to a matching name when possible.
            const idx = stack.lastIndexOf(name);
            if (idx >= 0) stack.length = idx;
          }
          if (stack.length === 0 && name === envName) {
            return { contentEnd: i, endAfter: arg.end, unclosed: false };
          }
        }
        i = arg.end;
        continue;
      }
      i = cmd.end;
      continue;
    }
    i += 1;
  }
  return { contentEnd: n, endAfter: n, unclosed: true };
}

/** Find a literal `\end{envName}` (used for verbatim/lstlisting/minted). */
export function findLiteralEnd(text, contentStart, envName) {
  const needle = `\\end{${envName}}`;
  const idx = text.indexOf(needle, contentStart);
  if (idx < 0) return { contentEnd: text.length, endAfter: text.length, unclosed: true };
  return { contentEnd: idx, endAfter: idx + needle.length, unclosed: false };
}

/**
 * Split `text` on top-level separators. A separator is a function
 * `(text, i) -> number` returning the separator length at `i` (0 = no match).
 * Braces and nested `\begin...\end` environments are tracked, escaped characters
 * are skipped, so `\\` inside a nested array/cases environment is not treated as
 * a row break of the outer environment.
 *
 * @returns {string[]}
 */
export function splitTopLevel(text, separator) {
  const pieces = [];
  const stack = [];
  let depthBrace = 0;
  let pieceStart = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    if (depthBrace === 0 && stack.length === 0) {
      const sepLength = separator(text, i);
      if (sepLength > 0) {
        pieces.push(text.slice(pieceStart, i));
        i += sepLength;
        pieceStart = i;
        continue;
      }
    }
    const ch = text[i];
    if (ch === '\\') {
      const cmd = readCommandName(text, i);
      if (cmd.name === 'begin' || cmd.name === 'end') {
        const arg = readArg(text, cmd.end);
        if (arg.found) {
          const name = arg.value.trim();
          if (cmd.name === 'begin') stack.push(name);
          else if (stack.length > 0 && stack[stack.length - 1] === name) stack.pop();
          i = arg.end;
          continue;
        }
      }
      i = cmd.end;
      continue;
    }
    if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
    i += 1;
  }
  pieces.push(text.slice(pieceStart));
  return pieces;
}

/**
 * Split a content string on a top-level control sequence like `\item` / `\bibitem`.
 * Returns the raw pieces without the separator; a leading `[...]` argument directly
 * after the separator is kept on the piece (callers strip it if they need to).
 */
export function splitOnCommand(text, commandName) {
  const pieces = [];
  const stack = [];
  let depthBrace = 0;
  let pieceStart = 0;
  let scanned = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    if (depthBrace === 0 && stack.length === 0 && text[i] === '\\') {
      const cmd = readCommandName(text, i);
      if (cmd.name === commandName) {
        const after = text[cmd.end] || '';
        if (!LETTER.test(after)) {
          pieces.push({ text: text.slice(pieceStart, i), start: pieceStart, cmdStart: i });
          i = cmd.end;
          pieceStart = i;
          scanned = i;
          continue;
        }
      }
      i = cmd.end;
      continue;
    }
    const ch = text[i];
    if (ch === '\\') {
      const cmd = readCommandName(text, i);
      if (cmd.name === 'begin' || cmd.name === 'end') {
        const arg = readArg(text, cmd.end);
        if (arg.found) {
          const name = arg.value.trim();
          if (cmd.name === 'begin') stack.push(name);
          else if (stack.length > 0 && stack[stack.length - 1] === name) stack.pop();
          i = arg.end;
          continue;
        }
      }
      i = cmd.end;
      continue;
    }
    if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
    i += 1;
  }
  pieces.push({ text: text.slice(pieceStart), start: pieceStart, cmdStart: scanned });
  // The first piece is the leading text before the first separator; callers that
  // split on `\item` ignore it. Keep it named for clarity.
  pieces[0].isLeading = pieces[0].cmdStart === 0 && pieceStart !== 0;
  return pieces;
}

/**
 * Map a body offset back to {file, line}. Built from expanded source lines.
 */
export class LineMap {
  constructor(entries) {
    // entries: [{ text, file, line }]
    this.starts = [];
    this.infos = [];
    const chunks = [];
    let offset = 0;
    for (const entry of entries) {
      this.starts.push(offset);
      this.infos.push({ file: entry.file, line: entry.line, endLine: entry.endLine ?? entry.line });
      chunks.push(entry.text);
      offset += entry.text.length + 1; // + '\n'
    }
    this.text = chunks.join('\n');
  }

  loc(offset) {
    const starts = this.starts;
    if (starts.length === 0) return { file: '', line: 1 };
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return this.infos[lo];
  }

  get length() {
    return this.text.length;
  }
}

/** Shift all offsets in a loc by a delta (kept trivial for readability). */
export function locAt(lineMap, offset) {
  return lineMap.loc(offset);
}

/** Normalise whitespace for sentence plain text. */
export function collapseWhitespace(value) {
  return String(value ?? '')
    .replace(/[\t\r\n ]+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .trim();
}

/** Encode a base-26 spreadsheet style letter (1 -> A, 26 -> Z, 27 -> AA). */
export function toLetters(n) {
  let value = Math.max(1, Math.floor(Number(n) || 1));
  let out = '';
  while (value > 0) {
    const rem = (value - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    value = Math.floor((value - 1) / 26);
  }
  return out;
}
