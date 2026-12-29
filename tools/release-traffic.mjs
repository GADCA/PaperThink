// Offline estimate only. Never uploads, reads credentials or modifies a package.
import fs from 'node:fs';
import path from 'node:path';

function inventory(dir) {
  const index=JSON.parse(fs.readFileSync(path.join(dir,'release-index.json'),'utf8'));
  const files=fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>({
    name:e.name, size:fs.statSync(path.join(e.parentPath,e.name)).size
  }));
  const blobs=new Map(files.filter(f=>/^file-[a-f0-9]{64}$/.test(f.name)).map(f=>[f.name,f.size]));
  for(const row of index.files)if(blobs.get('file-'+row.sha256)!==row.size)throw Error('Missing or incomplete update file for '+row.path);
  return {version:index.version,files,blobs};
}
const [folder,previous]=process.argv.slice(2);
if(!folder)throw Error('Usage: node tools/release-traffic.mjs <release-directory> [previous-directory]');
const {version,files,blobs}=inventory(folder);
const old=previous?inventory(previous):null;
const total=rows=>rows.reduce((sum,x)=>sum+x.size,0);
const mb=n=>+(n/1e6).toFixed(3);
const updates=files.filter(f=>blobs.has(f.name));
const changed=updates.filter(f=>!old?.blobs.has(f.name));
console.log(JSON.stringify({version,assets:files.length,uploadMB:mb(total(files)),
  installerMB:mb(total(files.filter(x=>x.name.endsWith('.exe')))),
  portableMB:mb(total(files.filter(x=>x.name.endsWith('.zip')))),
  updateFilesMB:mb(total(updates)),comparedWith:old?.version,
  changedFiles:old?changed.length:undefined,changedFilesMB:old?mb(total(changed)):undefined,
  repeatedFilesMB:old?mb(total(updates)-total(changed)):undefined},null,2));
