import {execFile} from 'node:child_process';
import os from 'node:os';
import {githubProxy} from './update-network.js';

// Keep GCM out of the manuscript's Git configuration. Only the host sees its output.
function credential(args, input, env) {
  return new Promise((resolve,reject)=>{
    const child=execFile('git',['credential-manager',...args],{
      cwd:os.homedir(),windowsHide:true,timeout:180000,maxBuffer:65536,env
    },(err,out)=>{
      if(err)return reject(Error('GitHub 授权未完成。请检查网络和 Git for Windows 中的 Git Credential Manager。'));
      resolve(out);
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(input);
  });
}

export async function browserLogin(route,remembered='',invoke=credential) {
  const proxy=await githubProxy(route);
  const env={...process.env,HTTPS_PROXY:proxy,HTTP_PROXY:proxy,ALL_PROXY:'',
    GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'http.proxy',GIT_CONFIG_VALUE_0:proxy};
  if(remembered){
    if(!/^[a-z\d-]{1,39}$/i.test(remembered))throw Error('无效的 GitHub 账号。');
    env.GCM_INTERACTIVE='never';
    env.GIT_TERMINAL_PROMPT='0';
  }else{
    await invoke(['github','login','--browser','--force'],'',env);
  }
  const out=await invoke(['get'],'protocol=https\nhost=github.com\n'+
    (remembered?'username='+remembered+'\n':'')+'\n',env);
  const token=out.match(/^password=([^\r\n]+)$/m)?.[1];
  if(!token)throw Error('请重新使用浏览器登录 GitHub。');
  return token;
}
