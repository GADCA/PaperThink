// Session-only consent. The only persistent data here is a daily call count.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {paperThinkHome,writeJsonAtomic} from './settings.js';
import {requestAccess} from './pa-access.js';
import {listenRequests,requestKey} from './pa-writing.js';
import {checkBaseline} from './annotations.js';
import {applicableRules} from './writing-feedback.js';
import {checkGenre} from './writing-style.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const expired=()=>{throw Error('自动检查授权已失效，请重新确认。');};
const day=()=>new Date().toLocaleDateString('sv-SE');
const ledger=root=>path.join(paperThinkHome(),'check-usage',hash(root)+'.json');
async function usedToday(root) {
  try {
    const row=JSON.parse(await fs.readFile(ledger(root),'utf8'));
    if (!Number.isSafeInteger(row.used) || row.used<0 || !row.day) throw Error('invalid counter');
    return row.day===day()?row.used:0;
  } catch(e) {
    if(e.code==='ENOENT') return 0;
    throw Error('无法读取自动检查次数，已暂停。');
  }
}

async function reserve(root,auto) {
  const file=ledger(root);
  await fs.mkdir(path.dirname(file),{recursive:true});
  const lockPath=file+'.'+day()+'.lock';
  const lock=await fs.open(lockPath,'wx');
  try {
    auto.used=await usedToday(root);
    if (auto.used>=auto.limit) {auto.pause='limit';throw Error('limit');}
    if (auto.signal.aborted) expired();
    await writeJsonAtomic(file,{day:day(),used:++auto.used},{allowInPlace:false});
  } finally {
    await lock.close();
    await fs.unlink(lockPath);
  }
}

const identity=row=>hash([row.id,row.before,row.after]);
async function permission(root,p,connect) {
  const {model,relPath,locale,limit}=p;
  if (typeof relPath!=='string'||!relPath || !['zh','en'].includes(locale) ||
    !Number.isInteger(limit)||limit<1||limit>100 ||
    typeof model!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,79}$/.test(model))
    throw Error('请选择检查模型和每日上限（1–100）。');
  const {settings,keyInfo}=await connect();
  if (!keyInfo.key) throw Error('请先配置检查模型的 API 密钥。');
  const rules=(await applicableRules(root)).filter(r=>r.enabled!==false);
  const scope=hash([settings.apiBase,keyInfo.key,model]);
  const grant=p.requested===true?await requestAccess(root):null;
  return {signature:hash([scope,relPath,locale,rules,grant?.revision]),grant,scope,rules,provider:new URL(settings.apiBase).host};
}

function status(auto) {
  if (!auto) return {enabled:false};
  return {enabled:true,requested:auto.requested,limit:auto.limit,used:auto.used,paused:auto.pause,active:!!auto.busy,
    waiting:auto.queue.length,items:[...auto.items].map(([version,state])=>({version,state}))};
}

function enqueue(auto,rows) {
  const live=new Set(rows.filter(row=>row.eligible).map(row=>row.proposalVersion));
  for(const version of auto.items.keys()) if(!live.has(version)) auto.items.delete(version);
  auto.queue=auto.queue.filter(job=>live.has(job.proposalVersion));
  for(const row of rows) {
    const key=identity(row);
    let deadline;
    if (auto.requests) {
      const request=requestKey(auto.relPath,row);
      deadline=auto.requests.get(request);
      auto.requests.delete(request);
      if (!deadline || deadline<=Date.now() || auto.pause) continue;
    }
    if (!row.eligible || auto.seen.has(key)) continue;
    auto.seen.add(key);
    const genre=checkGenre(row.sectionPath,row.before);
    const group=hash(auto.rules.filter(r=>r.scope==='project'||r.scope===genre).map(r=>r.id));
    const {id,proposalVersion}=row;
    auto.queue.push({id,proposalVersion,group,deadline});
    auto.items.set(proposalVersion,'queued');
  }
  // Preserve document order within each group and send one candidate per request.
  auto.queue.sort((a,b)=>a.group.localeCompare(b.group));
}

export function createAutoCheck({connect,execute}) {
  function stop(session) {
    session.consent=null;
    session.auto?.controller.abort();
    session.auto=null;
  }
  async function control(root,p,session) {
    const {op}=p;
    if (op==='autoStop') {stop(session);return status(null);}
    const signal=session.controller.signal;
    if (op==='autoPreview'||op==='autoEnable') {
      const consent=session.consent;
      if (session.auto) expired();
      const access=await permission(root,p,connect);
      if (signal.aborted || session.auto) expired();
      if (op==='autoPreview') {
        const ticket=randomUUID();
        session.consent={ticket,signature:access.signature,expires:Date.now()+300000};
        return {ticket,provider:access.provider,used:await usedToday(root),count:access.rules.length,
          requested:!!access.grant,canRequest:!!access.grant || !!await requestAccess(root).catch(()=>null)};
      }
      if (!consent || p.confirmed!==true || p.ticket!==consent.ticket ||
          consent.signature!==access.signature || consent.expires<=Date.now()) expired();
      const used=await usedToday(root);
      const baseline=await checkBaseline(root,p.relPath,true);
      if (signal.aborted || session.consent!==consent || session.auto) expired();
      const controller=new AbortController();
      const requested=!!access.grant;
      let requests;
      if (requested) {
        try {
          requests=await listenRequests(access.grant,controller.signal);
          const current=await requestAccess(root);
          if (current.revision!==access.grant.revision || signal.aborted || session.auto || session.consent!==consent) expired();
        } catch {
          controller.abort();
          throw Error('无法接收 MCP 请求，请检查授权或关闭其他窗口的同类检查。');
        }
      }
      session.consent=null;
      const auto=session.auto={...access,requested,requests,controller,signal:controller.signal,nonce:randomUUID(),used,
        model:p.model,limit:p.limit,locale:p.locale,relPath:p.relPath,
        seen:new Set(baseline.map(identity)),items:new Map(),queue:[],busy:false,
        pause:used>=p.limit?'limit':''};
      return {...status(auto),nonce:auto.nonce};
    }
    const auto=session.auto;
    if (!auto || auto.nonce!==p.nonce) return status(null);
    if (op==='autoIgnore') {
      auto.items.delete(p.proposalVersion);
      return status(auto);
    }
    if (op!=='autoPulse') expired();
    if (auto.pulsing) return status(auto);
    auto.pulsing=true;
    try {
      if (auto.requested && (await requestAccess(root).catch(()=>null))?.revision!==auto.grant.revision) {
        auto.pause='permission';
        auto.controller.abort();
        auto.queue=[];
        return status(auto);
      }
      if (auto.requests) {
        for (const [key,expiry] of auto.requests) if (expiry<=Date.now()) auto.requests.delete(key);
      }
      // The renderer only resends the stable version set when it changes.
      if (p.scan && p.versions) auto.visible=new Set(p.versions);
      if (p.scan && auto.visible && (p.versions || auto.requests?.size)) {
        const versions=auto.visible;
        const rows=await checkBaseline(root,auto.relPath);
        if (auto.requests) {
          const live=new Set(rows.map(row=>requestKey(auto.relPath,row)));
          for (const key of auto.requests.keys()) if (!live.has(key)) auto.requests.delete(key);
        }
        enqueue(auto,rows.filter(row=>versions.has(row.proposalVersion)));
      }
      // A short-lived external request must not become a deferred paid job after a pause.
      if (auto.requested) {
        auto.queue=auto.queue.filter(job=>{
          if (!auto.pause && job.deadline>Date.now()) return true;
          auto.items.delete(job.proposalVersion);
          return false;
        });
      }
      if (auto.pause==='limit') {
        auto.used=await usedToday(root);
        if (auto.used<auto.limit) auto.pause='';
      }
      if (!auto.busy && !auto.pause && auto.queue.length && !auto.signal.aborted) {
        const job=auto.queue.shift();
        const {proposalVersion:version}=job;
        auto.items.set(version,'running');
        auto.busy=true;
        const verify=async ctx=>{
          if (auto.signal.aborted) expired();
          const access=await permission(root,auto,connect).catch(()=>null);
          if (auto.signal.aborted || access?.signature!==auto.signature || ctx.scope!==auto.scope) {
            auto.pause='permission';expired();
          }
          const genre=checkGenre(ctx.item.sectionPath,ctx.input.before);
          const allowed=access.rules.filter(r=>r.scope==='project'||r.scope===genre);
          if (allowed.length!==ctx.enabled.length || !ctx.enabled.every(r=>allowed.some(x=>hash(x)===hash(r)))) {
            auto.pause='permission';expired();
          }
          if (ctx.item.aiResponse.manual || ctx.item.aiResponse.decision!=='modified') expired();
          if (ctx.body.length+ctx.prefix.length>12000) throw Error('oversized');
          if (auto.requested && job.deadline<=Date.now()) expired();
          try { await reserve(root,auto); }
          catch(e) {auto.pause||='counter';throw e;}
          if (auto.signal.aborted) expired();
          if (auto.requested && (await requestAccess(root).catch(()=>null))?.revision!==auto.grant.revision) {
            auto.pause='permission';expired();
          }
        };
        const update=state=>{if(auto.items.has(version))auto.items.set(version,state);};
        execute(root,{op:'run',model:auto.model,locale:auto.locale,relPath:auto.relPath,
          id:job.id,proposalVersion:version},{signal:auto.signal,requested:auto.requested,verify,onFailure:()=>{auto.pause='service';}})
          .then(()=>update('ready'),()=>{
            if (auto.pause==='limit' && !auto.requested) {auto.queue.unshift(job);update('queued');}
            else update('failed');
          }).finally(()=>{auto.busy=false;});
      }
      return status(auto);
    } finally {auto.pulsing=false;}
  }
  return {stop,control};
}
