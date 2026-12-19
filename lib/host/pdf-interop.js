import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';

const types={Highlight:'高亮',Underline:'下划线',Text:'便签',FreeText:'文字',Square:'矩形',Circle:'圆形',Ink:'手写',Stamp:'图章 / 图片',StrikeOut:'删除线',Squiggly:'波浪线',Line:'线条',Caret:'插入',Polygon:'多边形',PolyLine:'折线',FileAttachment:'附件',Redact:'遮盖'};
const colors={yellow:[255,204,65],mint:[48,206,157],blue:[101,172,255],rose:[255,130,158]};
const sha=b=>createHash('sha256').update(b).digest('hex');

// Convert between the reader's upright crop-relative coordinates and PDF user space.
function coords(page){
  const {x,y,width:w,height:h}=page.getCropBox();
  const angle=(page.getRotation().angle%360+360)%360;
  if(![0,90,180,270].includes(angle)||w<=0||h<=0)throw Error('不支持的页面方向或尺寸。');
  return {
    out(u,v){
      const [a,b]=({0:[u,1-v],90:[v,u],180:[1-u,v],270:[1-v,1-u]})[angle];
      return [x+w*a,y+h*b];
    },
    in(X,Y){
      const a=(X-x)/w,b=(Y-y)/h;
      return ({0:[a,1-b],90:[b,a],180:[1-a,b],270:[1-b,1-a]})[angle];
    }
  };
}
function bounds(points){
  const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
  return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
}
async function open(bytes){
  const {default:lib}=await import('../../vendor/pdf-lib/pdf-lib.cjs');
  const {PDFDocument,PDFName,PDFDict,PDFHexString}=lib;
  const name=v=>PDFName.of(v);
  const doc=await PDFDocument.load(bytes,{updateMetadata:false,throwOnInvalidObject:true});
  const get=(a,k)=>a.lookup(name(k));
  const text=(a,k)=>get(a,k)?.decodeText?.()||'';
  const signed=!!get(doc.catalog,'Perms')||doc.context.enumerateIndirectObjects().some(([,v])=>
    v instanceof PDFDict&&(v.has(name('ByteRange'))||text(v,'FT')==='Sig'||text(v,'Type')==='Sig'));
  const own=new Map(),foreign=[],refs=[];
  for(const [i,page] of doc.getPages().entries()){
    const list=page.node.Annots(),xy=coords(page);
    for(let j=0;j<(list?.size()||0);j++){
      const a=list.lookup(j);
      if(!(a instanceof PDFDict))continue;
      const type=text(a,'Subtype');
      if(!Object.hasOwn(types,type)||(get(a,'F')?.asNumber?.()&35))continue;
      const numbers=k=>get(a,k)?.asArray?.().map(v=>doc.context.lookup(v)?.asNumber?.())||[];
      const quad=numbers('QuadPoints'),rect=numbers('Rect'),boxes=[];
      const add=points=>{
        if(!points.every(Number.isFinite))return;
        const corners=[];
        for(let z=0;z<points.length;z+=2)corners.push(xy.in(points[z],points[z+1]));
        const [l,t,r,b]=bounds(corners).map(v=>Math.max(0,Math.min(1,v)));
        if(l<r&&t<b)boxes.push([i+1,l,t,r,b]);
      };
      if(quad.length%8===0)for(let z=0;z<quad.length;z+=8)add(quad.slice(z,z+8));
      if(!boxes.length&&rect.length===4)add(rect);
      if(!boxes.length)continue;
      const id=text(a,'PTID'),note=text(a,'Contents'),author=text(a,'T');
      const kind=type==='Underline'?'underline':'highlight';
      const rgb=numbers('C');
      const dist=k=>colors[k].reduce((n,v,k2)=>n+(v-(rgb[k2]??1)*255)**2,0);
      const color=Object.keys(colors).sort((a,b)=>dist(a)-dist(b))[0];
      if(/^[0-9a-f-]{36}$/.test(id)&&text(a,'NM')==='PaperThink-'+id+'-'+(i+1)&&text(a,'PTQuote')){
        refs.push({list,j});
        if(!own.has(id))own.set(id,{id,imported:true,quote:text(a,'PTQuote'),note,kind,color,scope:text(a,'PTScope'),boxes:[],revision:randomUUID()});
        own.get(id).boxes.push(...boxes);
      }else{
        foreign.push({id:'external-'+i+'-'+j,external:true,author,quote:[types[type],author].filter(Boolean).join(' · '),
          note,boxes,kind,color,scope:'external',type});
      }
    }
  }
  function replace(items){
    if(signed)throw Error('此 PDF 含签名或签名域，仅保留本机批注。');
    for(const {list,j} of refs.reverse())list.remove(j);
    const hex=s=>PDFHexString.fromText(s);
    for(const m of items){
      const pages=new Map();
      for(const [n,...box] of m.boxes){
        if(!pages.has(n))pages.set(n,[]);
        pages.get(n).push(box);
      }
      for(const [n,boxes] of pages){
        const page=doc.getPage(n-1),xy=coords(page);
        const points=boxes.flatMap(([l,t,r,b])=>[xy.out(l,t),xy.out(r,t),xy.out(l,b),xy.out(r,b)]);
        const region=m.scope==='area';
        const fields={Type:'Annot',Subtype:region?'Square':m.kind==='underline'?'Underline':'Highlight',
          P:page.ref,Rect:bounds(points),C:colors[m.color].map(v=>v/255),F:4,
          NM:hex('PaperThink-'+m.id+'-'+n),T:hex('PaperThink'),Contents:hex(m.note),
          PTID:hex(m.id),PTQuote:hex(m.quote),PTScope:hex(m.scope||'selection')};
        if(!region)fields.QuadPoints=points.flat();
        // Include an appearance stream for readers that do not synthesize one.
        const fixed=v=>Number(v.toFixed(4));
        const [xmin,ymin,xmax,ymax]=fields.Rect;
        const w=fixed(xmax-xmin),h=fixed(ymax-ymin);
        const fill=!region&&m.kind==='highlight';
        const rgb=fields.C.map(fixed).join(' ');
        const pos=([x,y])=>fixed(x-xmin)+' '+fixed(y-ymin);
        const ops=['q /G gs',rgb+' rg',rgb+' RG','1 w'];
        if(region)ops.push('0.5 0.5 '+Math.max(0,w-1)+' '+Math.max(0,h-1)+' re S');
        else for(let k=0;k<points.length;k+=4){
          const [a,b,c,d]=points.slice(k,k+4).map(pos);
          ops.push(fill?a+' m '+b+' l '+d+' l '+c+' l h f':c+' m '+d+' l S');
        }
        ops.push('Q');
        const appearance=doc.context.flateStream(ops.join('\n'),{
          Type:'XObject',Subtype:'Form',BBox:[0,0,w,h],
          Resources:{ExtGState:{G:{Type:'ExtGState',BM:fill?'Multiply':'Normal',ca:fill?0.5:1,CA:1}}}
        });
        fields.AP={N:doc.context.register(appearance)};
        page.node.addAnnot(doc.context.register(doc.context.obj(fields)));
      }
    }
    return doc.save({updateFieldAppearances:false});
  }
  return {own:[...own.values()],foreign,signed,replace,count:doc.getPageCount()};
}
export async function inspectPDF(file){
  const {own,foreign,signed}=await open(await fs.readFile(file));
  return {own,foreign,signed};
}
export async function embedPDF(file,expected,items,backupDir,prepare){
  const stat=await fs.lstat(file);
  if(!stat.isFile()||stat.nlink>1)throw Error('链接文件不支持原位写回。');
  const bytes=await fs.readFile(file);
  if(sha(bytes)!==expected)throw Error('PDF 已变化，请重新打开。');
  const doc=await open(bytes);
  const saved=await doc.replace(items);
  const check=await open(saved);
  if(check.count!==doc.count||check.foreign.length!==doc.foreign.length||check.own.length!==items.length||
    items.some(m=>!check.own.some(a=>a.id===m.id&&a.note===m.note&&a.quote===m.quote&&a.boxes.length===m.boxes.length)))
    throw Error('批注回读校验失败，原件未更改。');
  const tmp=path.join(path.dirname(file),'.paperthink-'+randomUUID()+'.tmp');
  const backup=path.join(backupDir,expected+'.pdf');
  try{
    await fs.writeFile(backup,bytes,{flag:'wx',mode:0o600}).catch(async e=>{
      if(e.code!=='EEXIST'||sha(await fs.readFile(backup))!==expected)throw e;
    });
    await fs.writeFile(tmp,saved,{flag:'wx',mode:stat.mode});
    const hash=sha(saved);
    await prepare(hash);
    if(sha(await fs.readFile(file))!==expected)throw Error('保存期间 PDF 已变化，已取消写入。');
    await fs.rename(tmp,file);
    return {hash,backup};
  }finally{await fs.unlink(tmp).catch(()=>{});}
}
