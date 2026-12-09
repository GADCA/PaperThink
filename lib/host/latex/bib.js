/**
 * Minimal BibTeX support for the PaperThink parser.
 *
 * The PaperThink document model is produced from LaTeX source; when a paper uses
 * `\bibliography{refs}` (BibTeX workflow) instead of a `thebibliography` environment,
 * we read the referenced .bib files from the project, render readable reference runs
 * and number the entries by their first citation in the document (LaTeX's compiled
 * order for most styles, and what readers expect).
 *
 * The parser handles the BibTeX subset found in real papers: @type{key, field = value}
 * with braced/quoted/bare values, nested braces, @string macros (resolved best-effort)
 * and comments. It never throws; malformed entries are skipped.
 */

const MONTHS = {
  jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June',
  jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December',
};

const ENTRY_SKIP_TYPES = new Set(['comment', 'preamble', 'string']);

/** Read a `{...}` group starting at `open`; returns raw inner text and end index. */
function readBraced(text, open) {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { value: text.slice(open + 1, i), end: i + 1 };
    }
    i += 1;
  }
  return { value: text.slice(open + 1), end: text.length, unclosed: true };
}

/** Read a quoted value, honouring nested braces but not escaped quotes. */
function readQuoted(text, open) {
  let i = open + 1;
  let depth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === '"' && depth === 0) return { value: text.slice(open + 1, i), end: i + 1 };
    i += 1;
  }
  return { value: text.slice(open + 1), end: text.length, unclosed: true };
}

/**
 * Parse a BibTeX file.
 * @param {string} text
 * @returns {{type:string, key:string, fields:Object<string,string>}[]}
 */
export function parseBibTeX(text) {
  const source = String(text ?? '');
  const entries = [];
  const strings = new Map();
  let i = 0;
  let guard = 0;
  while (i < source.length && guard < 50000) {
    guard += 1;
    const at = source.indexOf('@', i);
    if (at < 0) break;
    let pos = at + 1;
    while (pos < source.length && /\s/.test(source[pos])) pos += 1;
    const typeMatch = /^[A-Za-z]+/.exec(source.slice(pos, pos + 40));
    if (!typeMatch) {
      i = at + 1;
      continue;
    }
    const type = typeMatch[0].toLowerCase();
    pos += typeMatch[0].length;
    while (pos < source.length && /\s/.test(source[pos])) pos += 1;
    if (source[pos] !== '{' && source[pos] !== '(') {
      i = pos;
      continue;
    }
    const closer = source[pos] === '}' ? '}' : ')';
    let body;
    let bodyEnd;
    if (source[pos] === '{') {
      const group = readBraced(source, pos);
      body = group.value;
      bodyEnd = group.end;
    } else {
      let depth = 0;
      let p = pos + 1;
      while (p < source.length) {
        const ch = source[p];
        if (ch === '\\') {
          p += 2;
          continue;
        }
        if (ch === '{') depth += 1;
        else if (ch === '}') depth = Math.max(0, depth - 1);
        else if (ch === closer && depth === 0) break;
        p += 1;
      }
      body = source.slice(pos + 1, p);
      bodyEnd = p + 1;
    }
    i = bodyEnd;
    if (ENTRY_SKIP_TYPES.has(type)) {
      if (type === 'string') {
        const m = /^\s*([A-Za-z][\w-]*)\s*=\s*([\s\S]*)$/.exec(body);
        if (m) {
          const value = cleanBibValue(m[2].trim(), strings);
          if (value) strings.set(m[1].toLowerCase(), value);
        }
      }
      continue;
    }
    const parsed = parseEntryBody(type, body, strings);
    if (parsed) entries.push(parsed);
  }
  return entries;
}

/** Read one field value starting at `pos`; returns {value, end, braced}. */
function readFieldValue(body, pos) {
  let i = pos;
  while (i < body.length && /\s/.test(body[i])) i += 1;
  if (body[i] === '{') {
    const group = readBraced(body, i);
    return { value: group.value, end: group.end, braced: true };
  }
  if (body[i] === '"') {
    const quoted = readQuoted(body, i);
    return { value: quoted.value, end: quoted.end };
  }
  let raw = '';
  while (i < body.length && body[i] !== ',' && body[i] !== '}') {
    raw += body[i];
    i += 1;
  }
  return { value: raw.trim(), end: i };
}

function parseEntryBody(type, body, strings) {
  let pos = 0;
  while (pos < body.length && /[\s,]/.test(body[pos])) pos += 1;
  const keyMatch = /^[^,\s{}]+/.exec(body.slice(pos));
  if (!keyMatch) return null;
  const key = keyMatch[0].trim();
  pos += keyMatch[0].length;
  const fields = {};
  let guard = 0;
  while (pos < body.length && guard < 500) {
    guard += 1;
    while (pos < body.length && /[\s,]/.test(body[pos])) pos += 1;
    if (pos >= body.length || body[pos] === '}') break;
    const nameMatch = /^[A-Za-z][\w-]*/.exec(body.slice(pos));
    if (!nameMatch) {
      pos += 1;
      continue;
    }
    const fieldName = nameMatch[0].toLowerCase();
    pos += nameMatch[0].length;
    while (pos < body.length && /\s/.test(body[pos])) pos += 1;
    if (body[pos] !== '=') {
      // Malformed field: skip to the next comma.
      const comma = body.indexOf(',', pos);
      pos = comma < 0 ? body.length : comma + 1;
      continue;
    }
    pos += 1;
    const rawParts = [];
    let lastEnd = pos;
    while (pos < body.length) {
      while (pos < body.length && /\s/.test(body[pos])) pos += 1;
      const piece = readFieldValue(body, pos);
      rawParts.push(piece);
      lastEnd = piece.end;
      pos = piece.end;
      while (pos < body.length && /\s/.test(body[pos])) pos += 1;
      if (body[pos] === '#') {
        pos += 1;
        continue;
      }
      break;
    }
    pos = lastEnd;
    const pieces = rawParts.map((piece) => {
      const trimmed = piece.value.trim();
      if (strings.has(trimmed.toLowerCase())) return strings.get(trimmed.toLowerCase());
      return piece.value;
    });
    fields[fieldName] = cleanBibValue(pieces.join(''), strings);
    // Skip to comma after value.
    while (pos < body.length && body[pos] !== ',') pos += 1;
    if (pos < body.length) pos += 1;
  }
  if (!key) return null;
  return { type, key, fields };
}

/** Normalise a BibTeX field value into plain readable text. */
export function cleanBibValue(raw) {
  let value = String(raw ?? '');
  // Remove grouping braces (they only protect case / macros in BibTeX).
  value = value.replace(/[{}]/g, '');
  // Common accent commands: \'e -> é, \"o -> ö, \c{c} -> ç ...
  value = value.replace(/\\(['`"^~=.])\s*\{?\s*([A-Za-z])\s*\}?/g, (m, accent, letter) => {
    const map = { "'": '\u0301', '`': '\u0300', '"': '\u0308', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307' };
    return (letter + (map[accent] || '')).normalize('NFC');
  });
  value = value.replace(/\\[cvuHk]\s*\{([A-Za-z])\}/g, (m, letter) => {
    const map = { c: '\u0327', v: '\u030C', u: '\u0306', H: '\u030B', k: '\u0328' };
    return (letter + (map[m[1]] || '')).normalize('NFC');
  });
  // Remaining LaTeX commands inside .bib values: keep their content, drop the markup.
  value = value.replace(/\\(?:emph|textit|textbf|textrm|textsc|textsf|texttt|url|href)\s*\{([^{}]*)\}/g, '$1');
  value = value.replace(/\\([A-Za-z]+)\s*/g, (m, name) => {
    if (name === '&' || name === 'LaTeX' || name === 'TeX') return name;
    if (name === 'ldots' || name === 'dots') return '…';
    if (name === 'newblock') return ' ';
    if (name.toLowerCase() === 'and' || name.toLowerCase() === 'others') return name;
    return '';
  });
  // Escaped special characters.
  value = value.replace(/\\([%&_#${}])/g, '$1');
  value = value.replace(/---/g, '—').replace(/--/g, '–');
  value = value.replace(/~/g, ' ');
  value = value.replace(/\s+/g, ' ').trim();
  return value;
}

function formatPages(pages) {
  const text = cleanBibValue(pages);
  if (!text) return '';
  return text.replace(/\s*--\s*/g, '–');
}

function formatAuthors(authors) {
  const text = cleanBibValue(authors);
  if (!text) return '';
  return text.replace(/\s+and\s+/g, /\p{Script=Han}/u.test(text) ? '、' : ' and ');
}

/**
 * Render a BibTeX entry into readable Inline[] runs (plain text).
 * @param {{type:string,key:string,fields:object}} entry
 * @returns {object[]} Inline[]
 */
export function renderBibEntry(entry) {
  const f = entry.fields || {};
  const authors = formatAuthors(f.author || f.editor || '');
  const title = cleanBibValue(f.title || '');
  const parts = [];
  if (authors) parts.push(authors);
  if (title) parts.push(title);
  const type = String(entry.type || '').toLowerCase();
  if (type === 'article') {
    const journal = cleanBibValue(f.journal || f.journaltitle || '');
    if (journal) parts.push(journal);
    const volume = cleanBibValue(f.volume || '');
    const number = cleanBibValue(f.number || f.issue || '');
    const pages = formatPages(f.pages || '');
    let volText = volume;
    if (number) volText += `(${number})`;
    if (pages) volText += `:${pages}`;
    if (volText) parts.push(volText);
  } else if (type === 'book') {
    const publisher = cleanBibValue(f.publisher || '');
    if (publisher) parts.push(publisher);
    const edition = cleanBibValue(f.edition || '');
    if (edition) parts.push(/(?:edition|ed\.)\b/i.test(edition) ? edition : `${edition} edition`);
  } else if (type === 'inproceedings' || type === 'conference') {
    const booktitle = cleanBibValue(f.booktitle || '');
    if (booktitle) parts.push(booktitle);
    const pages = formatPages(f.pages || '');
    if (pages) parts.push(`pp. ${pages}`);
  } else if (type === 'phdthesis' || type === 'mastersthesis') {
    const school = cleanBibValue(f.school || f.institution || '');
    if (school) parts.push(school);
    const kind = type === 'phdthesis' ? 'PhD thesis' : "Master's thesis";
    parts.push(kind);
  } else if (type === 'techreport') {
    const institution = cleanBibValue(f.institution || f.school || '');
    if (institution) parts.push(institution);
    const number = cleanBibValue(f.number || '');
    if (number) parts.push(`Report ${number}`);
  } else if (type === 'incollection') {
    const booktitle = cleanBibValue(f.booktitle || '');
    if (booktitle) parts.push(`in ${booktitle}`);
    const publisher = cleanBibValue(f.publisher || '');
    if (publisher) parts.push(publisher);
  } else {
    const publisher = cleanBibValue(f.publisher || f.institution || f.school || '');
    if (publisher) parts.push(publisher);
  }
  const year = cleanBibValue(f.year || f.date || '');
  if (year) parts.push(year);
  const text = parts.filter(Boolean).join(', ');
  return [{ k: 'text', v: text ? `${text}.` : String(entry.key || '') }];
}

/** True when the string looks like a BibTeX file (used for --help style checks). */
export function looksLikeBibTeX(text) {
  return /@\s*[A-Za-z]+\s*[{(]/.test(String(text || ''));
}
