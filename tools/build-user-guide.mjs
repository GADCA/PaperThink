// The in-app guide owns both the chapter order and the wording.
import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const PR = { registerLocaleDict(zh, en) { this.dict = { zh, en }; } };
for (const filename of ['i18n.js', '39-guide.js']) {
  const file = new URL('../src/client/' + filename, import.meta.url);
  runInNewContext(readFileSync(file, 'utf8'), { PR }, { filename });
}
function entry(name) {
  const key = 'guide.' + name;
  let steps;
  for (const [lang, strings] of Object.entries(PR.dict)) {
    if (!strings[key]?.trim()) throw Error('Missing ' + lang + ' ' + key);
    const [intro, ...parts] = strings[key].split(/^#### /m);
    const headings = parts.map(part => part.split('\n', 1)[0].trim());
    const titles = name.endsWith('.title') ? [intro] : headings;
    if (titles.some(title => /[?？]$/.test(title.trim()))) throw Error('Use a descriptive manual heading in ' + lang + ' ' + key);
    if (!intro.trim() || parts.some(part => !/^[^\n]+\n\n\S/.test(part)) ||
        headings.length !== new Set(headings).size || (steps !== undefined && steps !== parts.length)) {
      throw Error('Check manual subheadings in ' + lang + ' ' + key);
    }
    steps = parts.length;
  }
  return PR.dict.zh[key];
}

const lines = [
  '<!-- Generated from the in-app manual. Run npm run docs:guide after editing. -->',
  '# PaperThink 使用说明', '',
  '在首页打开「帮助 → 使用说明」，试搜「帮我查 相邻段」。点功能旁的问号可直达对应条目，按 Esc 返回。', '',
  '## 目录', '',
];
const ids = PR.guideGroups.flatMap(group => group[3]);
if (new Set(ids).size !== ids.length || ids.length !== PR.guideSections.length ||
    PR.guideSections.some(([id]) => !ids.includes(id))) throw Error('Check manual categories');
for (const [label,,,names] of PR.guideGroups) {
  lines.push('- **' + label + '**');
  for (const id of names) lines.push('  - [' + entry(id + '.title') + '](#' + id + ')');
}
let count = 0;
for (const [id, , topics] of PR.guideSections) {
  lines.push('', '<a id="' + id + '"></a>', '', '## ' + entry(id + '.title'));
  for (const topic of topics) {
    const key = id + '.' + topic;
    lines.push('', '### ' + entry(key + '.title'), '', entry(key + '.body'));
    count++;
  }
}
const path = new URL('../docs/USER_GUIDE.md', import.meta.url);
const output = lines.join('\n') + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== output) {
    throw Error('User guide out of date. Run npm run docs:guide.');
  }
} else {
  writeFileSync(path, output);
}
console.log('User guide: ' + PR.guideSections.length + ' chapters, ' + count + ' topics');
