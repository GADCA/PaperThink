import { execFile } from 'node:child_process';
import https from 'node:https';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { httpsUrl } from './update-format.js';

const run = promisify(execFile);
const invalid = () => Object.assign(new Error('Invalid update proxy'), { code:'UPDATE_PROXY' });

export function windowsProxy(settings) {
  if (!/^\s*ProxyEnable\s+REG_DWORD\s+0x1\s*$/im.test(settings)) return '';
  const spec = settings.match(/^\s*ProxyServer\s+REG_SZ[ \t]+(.+)$/im)?.[1].trim();
  if (!spec) return '';
  const server = spec.includes('=') ? spec.split(';').find(s => /^\s*https=/i.test(s))?.split('=')[1]?.trim() : spec;
  if (!server) return '';
  let url;
  try { url = new URL(server.includes('://') ? server : 'http://' + server); } catch { throw invalid(); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw invalid();
  return url.origin;
}

async function systemProxy() {
  if (process.platform !== 'win32') return process.env.HTTPS_PROXY || process.env.https_proxy || '';
  const { stdout } = await run(process.env.SystemRoot + '\\System32\\reg.exe',
    ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
    { windowsHide:true, timeout:3000 }).catch(() => { throw invalid(); });
  return windowsProxy(stdout);
}

// A dedicated agent keeps the update route separate from AI, Zotero and loopback RPC.
export async function githubProxy(route = 'system', resolveSystem = systemProxy) {
  let proxy;
  if (route === 'system') proxy = await resolveSystem();
  else if (route === 'direct') proxy = '';
  else if (typeof route === 'string' && /^[1-9]\d{0,4}$/.test(route) && Number(route) <= 65535)
    proxy = 'http://127.0.0.1:' + route;
  else throw invalid();
  return proxy;
}

export async function githubAgent(route = 'system', resolveSystem = systemProxy) {
  const proxy = await githubProxy(route,resolveSystem);
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (proxy && !(major > 24 || (major === 24 && minor >= 5) || (major === 22 && minor >= 21))) throw invalid();
  return new https.Agent({ keepAlive:true, maxSockets:4, timeout:30000,
    proxyEnv: proxy ? { HTTPS_PROXY:proxy } : {} });
}
export async function updateTransport(route = 'system', resolveSystem = systemProxy) {
  const agent=await githubAgent(route,resolveSystem);
  return (url, { signal }) => new Promise((resolve, reject) => {
    const req = https.get(httpsUrl(url), { agent, signal, headers:{ 'User-Agent':'PaperThink-Update' } }, res => {
      const status = res.statusCode;
      if (status < 200 || status >= 300) {
        res.resume();
        resolve({ ok:false, status, headers:new Headers(res.headers.location ? {location:res.headers.location} : {}) });
      } else {
        resolve({ ok:true, status, body:Readable.toWeb(res) });
      }
    });
    req.on('error', reject);
  });
}

export function updateFailure(error) {
  const code = error.cause?.code || error.code;
  if (code === 'UPDATE_PROXY' || error.statusCode === 407) return 'proxy';
  if (error.statusCode === 429 || error.statusCode === 403) return 'restricted';
  if (error.name === 'AbortError' || error.name === 'TimeoutError' || ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'].includes(code)) return 'timeout';
  if (['ECONNREFUSED','ECONNRESET','EAI_AGAIN','ENOTFOUND','EHOSTUNREACH','ENETUNREACH','ERR_STREAM_PREMATURE_CLOSE','EPIPE'].includes(code)) return 'connection';
  if (['EACCES','EPERM','ENOSPC','EROFS','EBUSY'].includes(code)) return 'disk';
  if (error.statusCode) return 'http';
  if (/CERT|SSL|TLS/.test(code || '')) return 'tls';
  return 'validation';
}
