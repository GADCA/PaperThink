import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);
const release='reader-3.13.12-7.4.1';
const sources=[
  ['https://www.python.org/ftp/python/3.13.12/python-3.13.12-embed-amd64.zip','76f238f606250c87c6beac75dccd35ee99070a13490555936abb6cb64ecce3d0'],
  ['https://files.pythonhosted.org/packages/98/7f/2652eb83be862f3486bbebd884f1a5418ee3cc8f771247348b3874548811/pypdf-7.4.1-py3-none-any.whl','0704ea479dc0c794e559dfc90fa0855abf13b92dc3a8c67ceef09b77b822391a']
];
const options={windowsHide:true,timeout:45000,maxBuffer:1048576};
async function download(url,sha,file) {
  const curl=path.join(process.env.SystemRoot,'System32/curl.exe');
  await run(curl,['-q','--fail','--silent','--show-error','--max-time','120','--max-filesize','16777216',
    '--proto','=https','--output',file,url],{...options,timeout:125000});
  const data=await fs.readFile(file);
  if(createHash('sha256').update(data).digest('hex')!==sha)throw Error('插件校验失败，已停止安装。');

}
// No shell interpolation. Both packages are version-pinned ZIP archives.
async function install(parent,target,progress) {
  const stage=await fs.mkdtemp(path.join(parent,'.install-'));
  try {
    for(const [i,[url,sha]] of sources.entries()) {
      progress(i?'parser':'python');
      const zip=path.join(stage,'package.zip');
      await download(url,sha,zip);
      await run(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
        ['-NoProfile','-NonInteractive','-Command',
          'Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $pwd "package.zip"), $pwd.Path)'],
        {...options,cwd:stage});
      await fs.unlink(zip);
    }
    progress('check');
    await run(path.join(stage,'python.exe'),['-I','-B','-c','import pypdf; assert pypdf.__version__=="7.4.1"'],options);
    await fs.writeFile(path.join(stage,'installed'),release);
    await fs.rename(stage,target);
  } finally {await fs.rm(stage,{recursive:true,force:true});}
}

// Keep page boundaries for review. Collapse wrapped prose, preserving section breaks.
const extract=String.raw`
import sys,re,json,unicodedata
from pypdf import PdfReader
sys.stdout.reconfigure(encoding='utf-8')
reader=PdfReader(sys.argv[1])
page=reader.pages[int(sys.argv[2])-1]
text=page.extract_text(extraction_mode="layout",layout_mode_space_vertically=True)
lines=text.splitlines()
# Only split at a persistent gutter with substantial text on both sides.
width=max((len(l) for l in lines),default=0)
long=[l for l in lines if l.strip()]
gutter=None
if 40<width<400 and len(long)>12:
    cols=range(int(width*.36),int(width*.64))
    density=lambda x:sum(bool(l[x:x+2].strip()) for l in long)
    x=min(cols,key=density)
    if density(x)<len(long)*.06 and sum(bool(l[:x].strip() and l[x+2:].strip()) for l in long)>len(long)*.55:
        gutter=x
        lines=[l[:x] for l in lines]+['']+[l[x:] for l in lines]
out=[]
buf=''
def flush():
    global buf
    if buf: out.append(buf.strip())
    buf=''
for line in lines:
    s=' '.join(unicodedata.normalize('NFC',line).replace('\u00ad','').split())
    if not s:
        flush()
        continue
    if len(s)<110 and re.match(r'^(?:(?:[IVX]+\.|\d+(?:\.\d+)*\.?)\s+[A-Z]|(?:abstract|introduction|conclusions?|references|摘要|参考文献)$)',s,re.I):
        flush()
        out.append('## '+s)
        continue
    if len(buf)+len(s)>1800: flush()
    if buf.endswith('-') and s[0].islower(): buf=buf[:-1]+s
    else: buf+=(' ' if buf and not ('\u3400'<=s[0]<='\u9fff') else '')+s
flush()
print(json.dumps(dict(markdown='\n\n'.join(out),columns=bool(gutter)),ensure_ascii=False))
`;
export function createReadingPlugin(directory) {
  const parent=path.join(directory,'plugins'),target=path.join(parent,release);
  let phase='',active=false;
  const supported=process.platform==='win32'&&process.arch==='x64';
  async function installed() {
    try{return (await fs.readFile(path.join(target,'installed'),'utf8'))===release &&
      (await fs.stat(path.join(target,'python.exe'))).isFile();}
    catch{return false;}
  }
  async function manage(op) {
    const ready=await installed();
    if(op==='status')return {ready,phase,supported};
    if(active||phase)throw Error('请等待当前任务完成。');
    if(!supported)throw Error('轻量精读目前支持 Windows x64。');
    if(!['install','remove'].includes(op))throw Error('未知插件操作。');
    phase='check';
    try {
      await fs.mkdir(parent,{recursive:true});
      if(!(await fs.lstat(parent)).isDirectory())throw Error('插件目录不可用。');
      if(op==='install'&&!ready)await install(parent,target,s=>phase=s);
      if(op==='remove'&&ready) {
        if(!(await fs.lstat(target)).isDirectory())throw Error('插件路径异常。');
        const retired=path.join(parent,'.remove-'+randomUUID());
        await fs.rename(target,retired);
        await fs.rm(retired,{recursive:true,force:true});
      }
      return {ready:await installed(),phase:'',supported};
    } catch(e) {
      throw Error(/^(插件|轻量)/.test(e.message)?e.message:'插件配置失败，请检查网络和目录权限后重试。');
    } finally {phase='';}
  }
  async function convert(file,page) {
    if(!await installed()||phase)throw Error('请先到设置 → 插件安装双语精读。');
    if(active)throw Error('另一页正在转换，请稍后再试。');
    active=true;
    try {
      const {stdout}=await run(path.join(target,'python.exe'),['-I','-B','-c',extract,file,String(page)],options);
      const parsed=JSON.parse(stdout);
      if(!parsed.markdown.trim())throw Error('empty');
      return parsed;
    } catch(e) {
      throw Error(e.message==='empty'?'本页没有可提取的文字，扫描件需要 OCR。':e.killed?'转换超时，请保留原文阅读。':'本页无法解析，请检查 PDF 是否加密或损坏。');
    } finally {active=false;}
  }
  return {manage,convert};
}
