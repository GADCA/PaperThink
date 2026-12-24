import https from 'node:https';
import path from 'node:path';
import fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {githubAgent} from './update-network.js';
import {writeJsonAtomic} from './settings.js';

// Public desktop identifier only. Device grants never require a client secret.
export const clientId='Ov23liNSNZjX2dlwuJb3';
const denied=()=>Error('GitHub 授权未完成或已过期，请重新登录。');
async function post(endpoint,fields,route){
  const agent=await githubAgent(route);
  try{
    return await new Promise((resolve,reject)=>{
      const fail=()=>reject(Error('无法连接 GitHub 授权服务，请检查代理后重试。'));
      const req=https.request({hostname:'github.com',path:'/login/'+endpoint,method:'POST',agent,
        signal:AbortSignal.timeout(20000),headers:{Accept:'application/json','User-Agent':'PaperThink',
          'Content-Type':'application/x-www-form-urlencoded'}},res=>{
        let text='';
        res.on('data',chunk=>{text+=chunk;if(text.length>32768)res.destroy(Error());});
        res.on('error',fail);
        res.on('end',()=>{
          if(res.statusCode!==200)return fail();
          try{resolve(JSON.parse(text));}catch{fail();}
        });
      });
      req.on('error',fail);
      req.end(new URLSearchParams(fields).toString());
    });
  }finally{agent.destroy();}
}

// Windows user-bound DPAPI. Pass the secret on stdin only.
function protect(value,decode=false){
  const script='Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd());'+
    '[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::'+
    (decode?'Unprotect':'Protect')+'($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))';
  return new Promise((resolve,reject)=>{
    const ps=execFile(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:15000},(err,out)=>{
        if(err||!out)return reject(Error('无法使用 Windows 账户保护登录凭据。'));
        resolve(decode?Buffer.from(out,'base64').toString():out);
      });
    ps.stdin.on('error',()=>{});
    ps.stdin.end(decode?value:Buffer.from(value).toString('base64'));
  });
}

export function deviceSession(directory,{id=clientId,request=post,clock=Date.now,crypt=protect}={}){
  const file=path.join(directory,'github-device.json');
  let pending,session;
  const call=(endpoint,data,route)=>request(endpoint,{client_id:id,...data},route);
  function grant(data){
    if(!data?.access_token||data.error)throw denied();
    return {access:data.access_token,refresh:data.refresh_token,
      expires:data.expires_in?clock()+Number(data.expires_in)*1000:0};
  }
  async function save(value){
    if(process.platform==='win32'||crypt!==protect){
      await fs.mkdir(directory,{recursive:true});
      await writeJsonAtomic(file,{sealed:await crypt(JSON.stringify(value))},{allowInPlace:false});
    }
    session=value;
  }
  return {
    async start(route){
      if(!id)throw denied();
      pending=null;
      const d=await call('device/code',{scope:'read:user user:email repo'},route);
      if(!d.device_code||!/^[-A-Z0-9]{6,16}$/.test(d.user_code)||!Number(d.expires_in))throw denied();
      const interval=Math.max(5,Number(d.interval)||5)*1000;
      pending={key:randomUUID(),code:d.device_code,route,interval,next:clock()+interval,expires:clock()+1000*d.expires_in};
      return {key:pending.key,code:d.user_code,wait:interval};
    },
    cancel(key){if(pending?.key===key)pending=null;},
    async poll(key){
      const p=pending;
      if(!p||key!==p.key||clock()>=p.expires)throw denied();
      if(clock()<p.next)return {wait:p.next-clock()};
      p.next=clock()+p.interval;
      const data=await call('oauth/access_token',{device_code:p.code,grant_type:'urn:ietf:params:oauth:grant-type:device_code'},p.route);
      if(p!==pending)throw denied();
      if(data.error==='slow_down')p.interval+=5000;
      if(['authorization_pending','slow_down'].includes(data.error)){
        p.next=clock()+p.interval;
        return {wait:p.interval};
      }
      pending=null;
      const value=grant(data);
      return {access:value.access,save:login=>save({...value,login})};
    },
    async restore(login,route){
      if(!session){
        const stored=await fs.readFile(file,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
        if(!stored)return null;
        session=JSON.parse(await crypt(JSON.parse(stored).sealed,true));
      }
      if(session.login!==login)return null;
      if(session.expires&&session.expires<=clock()+90000){
        if(!session.refresh)throw denied();
        const data=await call('oauth/access_token',{grant_type:'refresh_token',refresh_token:session.refresh},route);
        await save({...grant(data),login});
      }
      return session.access;
    },
    async clear(){pending=session=null;await fs.rm(file,{force:true});}
  };
}
