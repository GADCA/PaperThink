/**
 * PaperThink global settings + provider-specific API key resolution (host side).
 *
 * Settings live in `~/.paperthink/settings.json` (overridable via `PAPERREAD_HOME`
 * or legacy `DSH_HOME`). If `~/.paperthink/settings.json` does not exist yet,
 * `loadSettings()` automatically falls back to reading legacy
 * `~/.dsh/paperread/settings.json` so existing preferences carry over seamlessly.
 *
 * The API key is never stored by the UI and never returned over RPC:
 *   1. process.env.DEEPSEEK_API_KEY          (highest priority)
 *   2. Windows user environment              HKCU\Environment / DEEPSEEK_API_KEY
 *      We read the registry directly with `reg query` (windowsHide) so newly set
 *      user env vars are picked up without restarting the process.
 *   3. settings.json `apiKey`                (manual fallback, never echoed back)
 * Resolution is cached for 60 s (including negative results) so polling the
 * settings dialog does not spawn `reg` over and over.
 * DMXAPI credentials and chat models belong to the selected DMXAPI site.
 *
 * `maskedKeyInfo()` is the only key-related export meant for RPC responses; it
 * returns `{hasApiKey, keySource}` and never the key itself.
 *
 * Test hooks (prefixed `__`) replace the registry probe, clear the cache and
 * shorten the TTL; they are inert in production.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { globalDataDirectory } from './data-directory.js';

export const SETTINGS_FILE_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  model: 'deepseek-flash',
  apiBase: 'https://api.deepseek.com',
  concurrency: 3,
  glossary: '',
  defaultProject: '',
  /* Round 2: model used by the right-side AI chat panel. 'deepseek-v4-pro' is
   * the newest V4 model the user's account exposes today; chat.js auto-upgrades
   * to a newer v4.x id when the /models list starts offering one. */
  chatModel: 'deepseek-v4-pro',
});

const DMX_API_SITES = Object.freeze({
  'dmxapi.cn': 'www.dmxapi.cn',
  'dmxapi.com': 'www.dmxapi.com',
  'ssvip.dmxapi.com': 'ssvip.dmxapi.com',
});
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 8;
const MAX_MODEL_CHARS = 80;
const MAX_GLOSSARY_CHARS = 20000;
const MAX_API_KEY_CHARS = 512;
const MAX_DEFAULT_PROJECT_CHARS = 500;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,79}$/;
const KEY_CACHE_TTL_MS = 60_000;
const REG_TIMEOUT_MS = 5000;

let keyCacheTtlMs = KEY_CACHE_TTL_MS;
let keyCache = null; // { key, source, at }
let registryProbe = defaultRegistryProbe;
let settingsWrites = Promise.resolve();

// ---------------------------------------------------------------------------
// Paths & normalization
// ---------------------------------------------------------------------------

/** Standalone PaperThink config home (`PAPERREAD_HOME` -> `~/.paperthink`). */
function paperThinkHomeOverride() {
  return process.env.PAPERTHINK_HOME?.trim() || process.env.PAPERREAD_HOME?.trim() || '';
}

export function paperThinkHome() {
  const override = paperThinkHomeOverride();
  if (override) return path.resolve(override);
  return globalDataDirectory(os.homedir());
}

/** Legacy DSH profile home (`DSH_HOME` -> `~/.dsh`). */
export function dshHome() {
  const override = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  if (override) return path.resolve(override);
  return path.join(os.homedir(), '.dsh');
}

/** Absolute settings file path. */
export function settingsFilePath() {
  const prOverride = paperThinkHomeOverride();
  if (prOverride) return path.join(path.resolve(prOverride), 'settings.json');
  const dshOverride = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : '';
  if (dshOverride) return path.join(path.resolve(dshOverride), 'paperread', 'settings.json');
  return path.join(paperThinkHome(), 'settings.json');
}

function legacySettingsFilePath() {
  return path.join(os.homedir(), '.dsh', 'paperread', 'settings.json');
}

function dmxHostname(hostname) {
  const site = hostname.replace(/^www\./, '').replace(/\.$/, '');
  return Object.hasOwn(DMX_API_SITES, site) ? DMX_API_SITES[site] : '';
}

export function normalizeApiBase(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    const dmxSite = dmxHostname(url.hostname);
    if (dmxSite) {
      if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return null;
      const endpoint = url.pathname.replace(/\/+$/, '');
      if (!['', '/v1', '/v1/chat/completions'].includes(endpoint)) return null;
      return `https://${dmxSite}/v1`;
    }
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function dmxApiSite(apiBase) {
  const normalized = normalizeApiBase(apiBase);
  if (!normalized) return '';
  return dmxHostname(new URL(normalized).hostname);
}

export function modelServiceName(apiBase) {
  if (dmxApiSite(apiBase)) return 'DMXAPI';
  return apiBase === DEFAULT_SETTINGS.apiBase ? 'DeepSeek' : '所选模型';
}

export function missingApiKeyMessage(apiBase) {
  const service = modelServiceName(apiBase);
  return `未配置 ${service} API Key，请在设置的「模型设置 → 模型配置」中填写所选服务的令牌。`;
}

export function storedApiKey(settings) {
  const site = dmxApiSite(settings.apiBase);
  return site ? settings.dmxProfiles?.[site]?.apiKey : settings.apiKey;
}

export function preferredChatModel(settings) {
  const site = dmxApiSite(settings.apiBase);
  return site ? settings.dmxProfiles?.[site]?.chatModel || settings.model : settings.chatModel;
}

export function completionOptions(apiBase, model, maxTokens, temperature) {
  if (dmxApiSite(apiBase) && /^(?:gpt-[56](?:[.-]|$)|o[134](?:[.-]|$))/i.test(model)) {
    return { max_completion_tokens: maxTokens };
  }
  return { max_tokens: maxTokens, temperature };
}

function sliceString(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/**
 * Merge arbitrary JSON into a complete, valid settings object.
 * This is tolerant by design: corrupt/invalid fields fall back to defaults so a
 * hand-edited settings file can never break the plugin.
 */
export function normalizeSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (typeof src.model === 'string') {
    const model = src.model.trim();
    if (model && model.length <= MAX_MODEL_CHARS && MODEL_RE.test(model)) out.model = model;
  }
  if (typeof src.chatModel === 'string') {
    const chatModel = src.chatModel.trim();
    if (chatModel && chatModel.length <= MAX_MODEL_CHARS && MODEL_RE.test(chatModel)) out.chatModel = chatModel;
  }
  const apiBase = normalizeApiBase(src.apiBase);
  if (apiBase) out.apiBase = apiBase;
  const concurrency = Number(src.concurrency);
  if (Number.isFinite(concurrency)) {
    out.concurrency = Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.round(concurrency)));
  }
  out.glossary = sliceString(src.glossary, MAX_GLOSSARY_CHARS);
  if (Array.isArray(src.translationSources)) {
    out.translationSources = src.translationSources.slice(0, 24).flatMap((source) => {
      const model = sliceString(source?.model, MAX_MODEL_CHARS);
      const apiBase = normalizeApiBase(source?.apiBase);
      return apiBase && MODEL_RE.test(model) ? [{ model, apiBase }] : [];
    });
  }
  out.defaultProject = typeof src.defaultProject === 'string' ? src.defaultProject.trim().slice(0, MAX_DEFAULT_PROJECT_CHARS) : '';
  const usageUser = sliceString(src.dmxUsageAuth?.userId, 24).trim();
  const usageToken = sliceString(src.dmxUsageAuth?.token, MAX_API_KEY_CHARS).trim();
  if (/^[1-9]\d{0,23}$/.test(usageUser) && /^[\x21-\x7e]+$/.test(usageToken)) {
    out.dmxUsageAuth = { userId: usageUser, token: usageToken };
  }
  const deepSeekUsageKey = sliceString(src.deepSeekUsageKey, MAX_API_KEY_CHARS).trim();
  if (/^[\x21-\x7e]+$/.test(deepSeekUsageKey)) out.deepSeekUsageKey = deepSeekUsageKey;
  if (typeof src.apiKey === 'string' && src.apiKey.trim()) {
    out.apiKey = src.apiKey.trim().slice(0, MAX_API_KEY_CHARS);
  }
  const site = dmxApiSite(out.apiBase);
  if (src.dmxProfiles || site) {
    out.dmxProfiles = {};
    for (const host of Object.values(DMX_API_SITES)) {
      const profile = src.dmxProfiles?.[host];
      if (!profile || typeof profile !== 'object') continue;
      const key = sliceString(profile.apiKey, MAX_API_KEY_CHARS).trim();
      const chatModel = sliceString(profile.chatModel, MAX_MODEL_CHARS).trim();
      out.dmxProfiles[host] = {
        ...(key && !/\s/.test(key) ? { apiKey: key } : {}),
        ...(MODEL_RE.test(chatModel) ? { chatModel } : {}),
      };
    }
    // Previous versions accepted DMXAPI as a custom address with a single manual key.
    if (site && !Object.hasOwn(src, 'dmxProfiles')) {
      out.dmxProfiles[site] = {
        ...(out.apiKey ? { apiKey: out.apiKey } : {}),
        ...(src.chatModel && out.chatModel !== DEFAULT_SETTINGS.chatModel ? { chatModel: out.chatModel } : {}),
      };
      delete out.apiKey;
      out.chatModel = DEFAULT_SETTINGS.chatModel;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Atomic JSON writes
// ---------------------------------------------------------------------------

/**
 * Write JSON atomically: temp file in the same directory, then rename.
 * `data` is the already-stringified payload. On Windows a rename over an
 * existing file is normally fine; if it fails we fall back to an in-place write
 * so a settings save never gets lost.
 */
export async function writeJsonAtomic(file, value, { allowInPlace = true } = {}) {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const data = `${JSON.stringify(value, null, 2)}\n`;
  const base = path.basename(file);
  const tmp = path.join(dir, `.${base}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`);
  await fs.writeFile(tmp, data, 'utf8');
  try {
    await fs.rename(tmp, file);
  } catch (error) {
    try {
      if (!allowInPlace) throw error;
      await fs.writeFile(file, data, 'utf8');
    } finally {
      await fs.unlink(tmp).catch(() => {});
    }
  }
}

function stripBom(text) {
  return String(text || '').replace(/^\uFEFF/, '');
}

// ---------------------------------------------------------------------------
// Settings load / save
// ---------------------------------------------------------------------------

/** Read the settings file. Missing/corrupt files yield defaults, never throw. */
export async function loadSettings() {
  const primary = settingsFilePath();
  let text = null;
  try {
    text = await fs.readFile(primary, 'utf8');
  } catch {
    // Only fall back to legacy ~/.dsh/paperread/settings.json when using default home (not test overrides)
    const hasOverride =
      paperThinkHomeOverride() ||
      (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim());
    if (!hasOverride) {
      try {
        text = await fs.readFile(legacySettingsFilePath(), 'utf8');
      } catch {
        return { ...DEFAULT_SETTINGS };
      }
    } else {
      return { ...DEFAULT_SETTINGS };
    }
  }
  let raw = null;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    raw = null;
  }
  return normalizeSettings(raw);
}

function validatePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw Object.assign(new Error('设置参数必须是对象'), { code: 'BAD_SETTINGS' });
  }
  const checked = {};
  if (Object.hasOwn(patch, 'dmxUsageAuth')) {
    if (patch.dmxUsageAuth === null) checked.dmxUsageAuth = null;
    else {
      const userId = String(patch.dmxUsageAuth?.userId ?? '').trim();
      const token = String(patch.dmxUsageAuth?.token ?? '').trim().replace(/^Bearer\s+/i, '');
      if (!/^[1-9]\d{0,23}$/.test(userId) || !/^[\x21-\x7e]{1,512}$/.test(token)) {
        throw Object.assign(new Error('请填写 DMXAPI 用户 ID 和系统访问令牌。'), { code: 'USAGE_BAD_AUTH' });
      }
      checked.dmxUsageAuth = { userId, token };
    }
  }
  if (Object.hasOwn(patch, 'deepSeekUsageKey')) {
    const key = String(patch.deepSeekUsageKey ?? '').trim();
    if (!/^[\x21-\x7e]{0,512}$/.test(key)) {
      throw Object.assign(new Error('请填写有效的 DeepSeek API Key。'), { code: 'USAGE_BAD_AUTH' });
    }
    checked.deepSeekUsageKey = key;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'model')) {
    if (typeof patch.model !== 'string') {
      throw Object.assign(new Error('model 必须是字符串'), { code: 'BAD_SETTINGS' });
    }
    const model = patch.model.trim();
    if (!model || model.length > MAX_MODEL_CHARS || !MODEL_RE.test(model)) {
      throw Object.assign(new Error(`model 必须是合法的模型名（1-${MAX_MODEL_CHARS} 个字符，如 deepseek-chat）`), { code: 'BAD_SETTINGS' });
    }
    checked.model = model;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'chatModel')) {
    if (typeof patch.chatModel !== 'string') {
      throw Object.assign(new Error('chatModel 必须是字符串'), { code: 'BAD_SETTINGS' });
    }
    const chatModel = patch.chatModel.trim();
    if (!chatModel || chatModel.length > MAX_MODEL_CHARS || !MODEL_RE.test(chatModel)) {
      throw Object.assign(new Error(`chatModel 必须是合法的模型名（1-${MAX_MODEL_CHARS} 个字符，如 deepseek-v4-pro）`), { code: 'BAD_SETTINGS' });
    }
    checked.chatModel = chatModel;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'apiBase')) {
    const apiBase = normalizeApiBase(patch.apiBase);
    if (!apiBase) {
      throw Object.assign(new Error('请填写合法的 API 地址。DMXAPI 使用 HTTPS，地址填到 /v1。'), { code: 'BAD_SETTINGS' });
    }
    checked.apiBase = apiBase;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'concurrency')) {
    const value = Number(patch.concurrency);
    if (!Number.isInteger(value) || value < MIN_CONCURRENCY || value > MAX_CONCURRENCY) {
      throw Object.assign(new Error(`concurrency 必须是 ${MIN_CONCURRENCY}-${MAX_CONCURRENCY} 之间的整数`), { code: 'BAD_SETTINGS' });
    }
    checked.concurrency = value;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'glossary')) {
    if (typeof patch.glossary !== 'string') {
      throw Object.assign(new Error('glossary 必须是字符串'), { code: 'BAD_SETTINGS' });
    }
    if (patch.glossary.length > MAX_GLOSSARY_CHARS) {
      throw Object.assign(new Error(`glossary 不能超过 ${MAX_GLOSSARY_CHARS} 个字符`), { code: 'BAD_SETTINGS' });
    }
    checked.glossary = patch.glossary;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'defaultProject')) {
    if (typeof patch.defaultProject !== 'string') {
      throw Object.assign(new Error('defaultProject 必须是字符串'), { code: 'BAD_SETTINGS' });
    }
    const project = patch.defaultProject.trim();
    if (project.length > MAX_DEFAULT_PROJECT_CHARS) {
      throw Object.assign(new Error(`defaultProject 不能超过 ${MAX_DEFAULT_PROJECT_CHARS} 个字符`), { code: 'BAD_SETTINGS' });
    }
    checked.defaultProject = project; // '' clears it
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'apiKey')) {
    if (typeof patch.apiKey !== 'string') {
      throw Object.assign(new Error('apiKey 必须是字符串'), { code: 'BAD_SETTINGS' });
    }
    const key = patch.apiKey.trim();
    if (key.length > MAX_API_KEY_CHARS) {
      throw Object.assign(new Error(`apiKey 不能超过 ${MAX_API_KEY_CHARS} 个字符`), { code: 'BAD_SETTINGS' });
    }
    if (/\s/.test(key)) {
      throw Object.assign(new Error('apiKey 不能包含空白字符'), { code: 'BAD_SETTINGS' });
    }
    checked.apiKey = key; // '' clears it
  }
  return checked;
}

/**
 * Merge a patch into the stored settings and write atomically.
 * Returns the complete settings object (including `apiKey` when stored) — RPC
 * callers must use `maskedKeyInfo()` / `translate.getSettings()` instead of
 * forwarding this object to a browser.
 */
export async function saveSettings(patch) {
  const checked = validatePatch(patch);
  const write = settingsWrites.catch(() => {}).then(async () => {
    const current = await loadSettings();
    const next = { ...current, ...checked };
    if (next.model !== current.model || next.apiBase !== current.apiBase) {
      const { model, apiBase } = current;
      next.translationSources = [{ model, apiBase }, ...(current.translationSources || []).filter((source) =>
        source.model !== model || source.apiBase !== apiBase)].slice(0, 24);
    }
    const site = dmxApiSite(next.apiBase);
    if (site) {
      const profile = { ...current.dmxProfiles?.[site] };
      for (const field of ['apiKey', 'chatModel']) {
        if (Object.hasOwn(checked, field)) profile[field] = checked[field];
        next[field] = current[field];
      }
      next.dmxProfiles = { ...current.dmxProfiles, [site]: profile };
    }
    const merged = normalizeSettings(next);
    const payload = { v: SETTINGS_FILE_VERSION, savedAt: new Date().toISOString(), ...merged };
    await writeJsonAtomic(settingsFilePath(), payload);
    keyCache = null;
    return merged;
  });
  settingsWrites = write;
  return write;
}

// ---------------------------------------------------------------------------
// Windows user environment probe
// ---------------------------------------------------------------------------

/**
 * `reg.exe` output when captured through a pipe may be UTF-8, UTF-16LE with a
 * BOM, or (in the wild) UTF-16LE without one. Normalize all of those to text.
 */
export function decodeRegOutput(raw) {
  if (typeof raw === 'string') return stripBom(raw.replace(/\u0000/g, ''));
  if (!Buffer.isBuffer(raw)) return '';
  let buf = raw;
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return stripBom(buf.subarray(2).toString('utf16le'));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return stripBom(swapped.toString('utf16le'));
  }
  const sample = buf.subarray(0, Math.min(buf.length, 1024));
  let nulOdd = 0;
  let nulEven = 0;
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) {
      if (i % 2 === 1) nulOdd += 1;
      else nulEven += 1;
    }
  }
  if (nulOdd > sample.length / 8 && nulOdd > nulEven * 2) {
    return stripBom(buf.toString('utf16le'));
  }
  return stripBom(buf.toString('utf8').replace(/\u0000/g, ''));
}

/**
 * Parse `reg query HKCU\Environment /v DEEPSEEK_API_KEY` output, e.g.
 *   HKEY_CURRENT_USER\Environment
 *       DEEPSEEK_API_KEY    REG_SZ    sk-xxxx
 * Returns the value or null.
 */
export function parseRegQueryOutput(output) {
  if (!output) return null;
  const clean = String(output).replace(/\u0000/g, '');
  const match = clean.match(/DEEPSEEK_API_KEY\s+REG_(?:SZ|EXPAND_SZ)\s+([^\r\n]+)/i);
  if (!match) return null;
  let value = match[1].trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).trim();
  }
  return value || null;
}

function runRegQuery() {
  const args = ['query', 'HKCU\\Environment', '/v', 'DEEPSEEK_API_KEY'];
  const options = { windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024, timeout: REG_TIMEOUT_MS };
  return new Promise((resolve) => {
    let settled = false;
    let attemptedAbsolute = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const onResult = (error, stdout) => {
      if (!error) {
        done(parseRegQueryOutput(decodeRegOutput(stdout)));
        return;
      }
      if (error.code === 'ENOENT' && !attemptedAbsolute) {
        attemptedAbsolute = true;
        // `reg` should always exist, but some stripped PATHs do not include System32.
        const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
        try {
          execFile(regExe, args, options, onResult);
        } catch {
          done(null);
        }
        return;
      }
      done(null);
    };
    try {
      execFile('reg', args, options, onResult);
    } catch {
      done(null);
    }
  });
}

async function defaultRegistryProbe() {
  if (process.platform !== 'win32') return null;
  return runRegQuery();
}

// ---------------------------------------------------------------------------
// API key resolution
// ---------------------------------------------------------------------------

function envApiKey() {
  const value = typeof process.env.DEEPSEEK_API_KEY === 'string' ? process.env.DEEPSEEK_API_KEY.trim() : '';
  return value || null;
}

/**
 * Resolve the API key with source metadata:
 *   {key: string|null, source: 'env'|'windows-user-env'|'settings'|'none'}
 * Cached for 60 s (negative results too) to keep RPC polling cheap.
 */
export async function resolveApiKeyInfo(snapshot) {
  const settings = snapshot || await loadSettings();
  const site = dmxApiSite(settings.apiBase);
  if (site) {
    const manual = storedApiKey(settings);
    if (manual) return { key: manual, source: 'settings' };
    const base = process.env.DMXAPI_BASE_URL?.trim();
    const envSite = base ? dmxApiSite(base) : 'www.dmxapi.cn';
    const envKey = site === envSite ? process.env.DMXAPI_API_KEY?.trim() : '';
    return envKey ? { key: envKey, source: 'env' } : { key: null, source: 'none' };
  }
  const now = Date.now();
  if (keyCache && now - keyCache.at < keyCacheTtlMs) {
    return { key: keyCache.key, source: keyCache.source };
  }
  let result;
  const envKey = envApiKey();
  if (envKey) {
    result = { key: envKey, source: 'env' };
  } else {
    let registryKey = null;
    try {
      registryKey = await registryProbe();
    } catch {
      registryKey = null;
    }
    if (registryKey) {
      result = { key: registryKey, source: 'windows-user-env' };
    } else {
      result = settings.apiKey ? { key: settings.apiKey, source: 'settings' } : { key: null, source: 'none' };
    }
  }
  keyCache = { key: result.key, source: result.source, at: now };
  return result;
}

/** Resolve the raw API key (never send this over RPC). */
export async function resolveApiKey() {
  const info = await resolveApiKeyInfo();
  return info.key;
}

/** The only key info safe to expose to the client: never contains the key. */
export async function maskedKeyInfo(settings) {
  const info = await resolveApiKeyInfo(settings);
  return { hasApiKey: Boolean(info.key), keySource: info.source };
}

// ---------------------------------------------------------------------------
// Test hooks
// ---------------------------------------------------------------------------

/** Replace the Windows-registry probe, e.g. `async () => 'sk-test'` or `null`. */
export function __setRegistryProbe(fn) {
  registryProbe = typeof fn === 'function' ? fn : defaultRegistryProbe;
}

/** Forget the 60 s key-resolution cache (call after mutating env/settings). */
export function __clearApiKeyCache() {
  keyCache = null;
}

/** Shorten/inspect the key cache TTL for tests; `null` restores the default. */
export function __setKeyCacheTtlForTests(ms) {
  const value = Number(ms);
  keyCacheTtlMs = Number.isFinite(value) && value >= 0 ? value : KEY_CACHE_TTL_MS;
}

/** Restore module state for tests. */
export function __resetSettingsForTests() {
  keyCache = null;
  keyCacheTtlMs = KEY_CACHE_TTL_MS;
  registryProbe = defaultRegistryProbe;
}
