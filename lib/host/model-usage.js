import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SETTINGS, dmxApiSite, loadSettings, resolveApiKeyInfo, saveSettings, settingsFilePath, writeJsonAtomic } from './settings.js';
import { cachedUsage, usageCacheScope } from './model-usage-cache.js';

const DEEPSEEK = 'https://api.deepseek.com';
const DMX = 'https://www.dmxapi.cn';
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const UTC8 = 8 * HOUR_MS;
const PERIODS = new Set([1, 7, 30]);
const PAGE_SIZE = 100;
const MAX_PAGES = 100;

// Off-peak prices per million tokens: cached input, other input, output.
// The official peak rates are twice these rates. Keep both currency schedules.
const DEEPSEEK_PRICES = {
  flash: { CNY: [0.02, 1, 4], USD: [0.003, 0.15, 0.6] },
  pro: { CNY: [0.15, 4.5, 13.5], USD: [0.022, 0.66, 1.98] },
};

let writes = Promise.resolve();

function usageError(code) {
  return Object.assign(new Error(code), { code });
}

function number(value, allowNegative = false) {
  return (typeof value === 'number' || (typeof value === 'string' && value.trim())) &&
    Number.isFinite(Number(value)) && (allowNegative || Number(value) >= 0) ? Number(value) : null;
}

function dayOf(time) {
  return Math.floor((time + UTC8) / DAY_MS);
}

function rateTier(model) {
  if (/^deepseek-(?:v4(?:\.1)?-)?flash(?:-\d{4}|-vision-exp)?$/i.test(model)) return 'flash';
  if (/^deepseek-v4-pro(?:-\d{4})?$/i.test(model)) return 'pro';
  return null;
}

function ledgerFile() {
  return path.join(path.dirname(settingsFilePath()), 'model-usage.json');
}

async function readLedger() {
  try {
    const data = JSON.parse(await fs.readFile(ledgerFile(), 'utf8'));
    if (data.v !== 1 || !Array.isArray(data.rows)) throw usageError('USAGE_LEDGER');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return { v: 1, startedAt: null, rows: [] };
    throw usageError('USAGE_LEDGER');
  }
}

export function estimateDeepSeek(model, input, output, cached, time) {
  const prices = DEEPSEEK_PRICES[rateTier(model)];
  if (!prices || input == null || output == null) return null;
  const beijing = new Date(time + UTC8);
  const weekday = beijing.getUTCDay();
  const hour = beijing.getUTCHours();
  const possiblePeak = weekday > 0 && weekday < 6 && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18));
  return Object.fromEntries(Object.entries(prices).map(([currency, rates]) => {
    const [hit, miss, out] = rates;
    const minCached = cached ?? input;
    const maxCached = cached ?? 0;
    return [currency, {
      min: (minCached * hit + (input - minCached) * miss + output * out) / 1_000_000,
      max: (maxCached * hit + (input - maxCached) * miss + output * out) / 1_000_000 * (possiblePeak ? 2 : 1),
    }];
  }));
}

// Keep request accounting independent from the caller's review/translation success.
// Only numeric usage and the model ID are saved, with no prompts or credentials.
export function recordDeepSeekUsage(apiBase, model, usage, time = Date.now()) {
  if (!/^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(apiBase) || typeof model !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,119}$/.test(model)) return Promise.resolve();
  const input = number(usage?.prompt_tokens ?? usage?.input_tokens);
  const output = number(usage?.completion_tokens ?? usage?.output_tokens);
  const cacheCount = number(usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens ??
    usage?.input_tokens_details?.cached_tokens);
  const cached = cacheCount == null || input == null ? null : Math.min(input, cacheCount);
  const costs = estimateDeepSeek(model, input, output, cached, time);
  const day = dayOf(time);
  const hour = Math.floor((time + UTC8) / HOUR_MS) % 24;
  writes = writes.catch(() => {}).then(async () => {
    const ledger = await readLedger();
    ledger.startedAt ??= time;
    ledger.rows = ledger.rows.filter((row) => row.day >= day - 34);
    let row = ledger.rows.find((item) => item.day === day && item.hour === hour && item.model === model);
    if (!row) {
      row = { day, hour, model, requests: 0, input: 0, output: 0, tokensMissing: 0, costsMissing: 0, costs: {} };
      ledger.rows.push(row);
    }
    row.requests++;
    row.input += input ?? 0;
    row.output += output ?? 0;
    if (input == null || output == null) row.tokensMissing++;
    if (costs) {
      for (const [currency, value] of Object.entries(costs)) {
        const total = row.costs[currency] ||= { min: 0, max: 0 };
        total.min += value.min;
        total.max += value.max;
      }
    } else row.costsMissing++;
    await writeJsonAtomic(ledgerFile(), ledger);
  });
  return writes.catch(() => { console.warn('[model-usage] Unable to save DeepSeek usage.'); });
}

const emptyUsage = Object.freeze({ requests: 0, input: 0, output: 0, tokensMissing: 0, costsMissing: 0, min: 0, max: 0 });

function aggregate(rows, period) {
  const models = new Map();
  const buckets = new Map();
  const summary = { ...emptyUsage };
  const { start, step, count } = period;
  let unplaced = 0;
  for (const row of rows) {
    if (!models.has(row.model)) models.set(row.model, { model: row.model, ...emptyUsage });
    const model = models.get(row.model);
    const index = row.time == null ? -1 : Math.floor((row.time - start) / step);
    let bucket;
    if (index >= 0 && index < count) {
      const key = `${index}\u0000${row.model}`;
      if (!buckets.has(key)) buckets.set(key, { model: row.model, index, ...emptyUsage });
      bucket = buckets.get(key);
    } else unplaced += row.requests;
    for (const field of Object.keys(emptyUsage)) {
      model[field] += row[field] ?? 0;
      summary[field] += row[field] ?? 0;
      if (bucket) bucket[field] += row[field] ?? 0;
    }
  }
  return { summary, models: [...models.values()], trend: { start, step, count, buckets: [...buckets.values()], unplaced } };
}

async function providerJson(url, headers, signal) {
  let response;
  try {
    response = await fetch(url, { headers, redirect: 'error', signal });
    if (!response.ok) throw usageError(`USAGE_HTTP_${response.status}`);
    return await response.json();
  } catch (error) {
    if (error.code?.startsWith?.('USAGE_')) throw error;
    throw usageError(signal.aborted ? 'USAGE_TIMEOUT' : 'USAGE_NETWORK');
  }
}

function dmxAuth(settings) {
  const userId = process.env.DMXAPI_USER_ID?.trim();
  const token = process.env.DMXAPI_SYSTEM_TOKEN?.trim().replace(/^Bearer\s+/i, '');
  return settings.dmxUsageAuth || (userId && token ? { userId, token } : null);
}

async function dmxJson(route, headers, signal, params) {
  const url = new URL(route, DMX);
  if (params) url.search = new URLSearchParams(params);
  const body = await providerJson(url, headers, signal);
  if (body?.success !== true) throw usageError('USAGE_DMX_PERMISSION');
  return body.data;
}

async function dmxUsage(headers, signal, period) {
  const batches = [];
  let partial = true;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await dmxJson('/api/log/self', headers, signal, {
      p: page, page_size: PAGE_SIZE, type: 0,
      start_timestamp: Math.floor(period.start / 1000), end_timestamp: Math.floor(period.end / 1000),
    });
    if (!Array.isArray(data?.items)) throw usageError('USAGE_RESPONSE');
    const total = number(data.total);
    const firstId = data.items[0]?.id;
    if (page > 1 && firstId != null && firstId === batches.at(-1)?.[0]?.id) throw usageError('USAGE_RESPONSE');
    batches.push(data.items);
    const returned = (page - 1) * batches[0].length + data.items.length;
    if (!data.items.length || (total === null ? data.items.length < PAGE_SIZE : returned >= total)) {
      partial = false;
      break;
    }
  }
  const rows = batches.flatMap((items) => items.flatMap((item) => {
    const model = typeof item?.model_name === 'string' && item.model_name.trim();
    if (!model) return [];
    const input = number(item.prompt_tokens);
    const output = number(item.completion_tokens);
    const quota = number(item.quota);
    const cost = (quota ?? 0) / 500_000;
    const timestamp = number(item.created_at);
    return [{ model, time: timestamp == null ? null : timestamp * 1000, requests: 1, input, output, tokensMissing: Number(input == null || output == null),
      costsMissing: Number(quota == null), min: cost, max: cost }];
  }));
  return { ...aggregate(rows, period), partial };
}

function cacheStatus(period, ...parts) {
  const expiresAt = Math.min((dayOf(period.end) + 1) * DAY_MS - UTC8, ...parts.map((part) => part.expiresAt || 0));
  return { expiresAt, fresh: expiresAt > Date.now() };
}

async function getDmxUsage(settings, period, mode) {
  const auth = dmxAuth(settings);
  const config = { configured: !!auth, stored: !!settings.dmxUsageAuth };
  if (!auth) return { ...config, currency: 'CNY', cache: { fresh: true, expiresAt: null } };
  const scope = 'dmx:' + usageCacheScope(auth.userId, auth.token);
  const headers = { Accept: 'application/json', Authorization: `Bearer ${auth.token}`, 'Dmx-Api-User': auth.userId };
  const [balance, usage] = await Promise.all([
    cachedUsage(scope + ':balance', mode, async () => {
      const data = await dmxJson('/api/user/self', headers, AbortSignal.timeout(12_000));
      const quota = number(data?.quota, true);
      if (quota == null) throw usageError('USAGE_RESPONSE');
      return [{ currency: 'CNY', amount: quota / 500_000 }];
    }),
    cachedUsage(`${scope}:${period.start}:${period.step}`, mode, () => dmxUsage(headers, AbortSignal.timeout(40_000), period)),
  ]);
  return { ...config, currency: 'CNY', balances: balance.value || [], balanceError: balance.error,
    ...(usage.value || {}), usageError: usage.error, cache: cacheStatus(period, balance, usage) };
}

async function deepSeekBillingKey(settings) {
  if (settings.deepSeekUsageKey) return settings.deepSeekUsageKey;
  const keyInfo = await resolveApiKeyInfo({ ...settings, apiBase: DEFAULT_SETTINGS.apiBase });
  const eligible = keyInfo.source !== 'settings' || /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(settings.apiBase);
  return eligible ? keyInfo.key : null;
}

async function getDeepSeekUsage(settings, period, mode) {
  const key = await deepSeekBillingKey(settings);
  const firstDay = dayOf(period.start);
  const lastDay = dayOf(period.end);
  const ledgerPromise = cachedUsage(`deepseek:local:${period.start}:${period.step}`, mode, async () => {
    await writes.catch(() => {});
    const { rows, startedAt } = await readLedger();
    return { rows: rows.filter((row) => row.day >= firstDay && row.day <= lastDay), startedAt };
  });
  const balancePromise = key ? cachedUsage('deepseek:balance:' + usageCacheScope(key), mode, async () => {
    const data = await providerJson(`${DEEPSEEK}/user/balance`, { Authorization: `Bearer ${key}` }, AbortSignal.timeout(12_000));
    if (!Array.isArray(data?.balance_infos)) throw usageError('USAGE_RESPONSE');
    return data.balance_infos.flatMap((item) => {
      const amount = number(item?.total_balance, true);
      return ['CNY', 'USD'].includes(item?.currency) && amount != null ? [{ currency: item.currency, amount }] : [];
    });
  }) : Promise.resolve({ value: [] });
  const [balance, ledger] = await Promise.all([balancePromise, ledgerPromise]);
  const balances = balance.value || [];
  const currency = balances.some((item) => item.currency === 'CNY') || !balances.some((item) => item.currency === 'USD') ? 'CNY' : 'USD';
  const rows = ledger.value?.rows.map((row) => ({
    ...row, ...(row.costs[currency] || {}),
    time: row.hour == null && period.step === HOUR_MS ? null : row.day * DAY_MS - UTC8 + (row.hour ?? 0) * HOUR_MS,
  }));
  const sampledAt = Math.min(period.end, ledger.updatedAt ?? period.end);
  const sampledPeriod = { ...period, count: Math.floor((sampledAt - period.start) / period.step) + 1 };
  return { configured: !!key, stored: !!settings.deepSeekUsageKey, balances, balanceError: balance.error, currency,
    startedAt: ledger.value?.startedAt, usageError: ledger.error, cache: key ? cacheStatus(period, balance, ledger) : cacheStatus(period, ledger),
    ...(rows ? aggregate(rows, sampledPeriod) : {}) };
}

export async function getModelUsage(params = {}) {
  const days = PERIODS.has(params.days) ? params.days : 1;
  const end = Date.now();
  const start = (dayOf(end) - days + 1) * DAY_MS - UTC8;
  const step = days === 1 ? HOUR_MS : DAY_MS;
  const period = { start, end, step, count: Math.floor((end - start) / step) + 1 };
  const settings = await loadSettings();
  const mode = ['cache', 'refresh'].includes(params.mode) ? params.mode : 'auto';
  return params.provider === 'dmx' ? getDmxUsage(settings, period, mode) : getDeepSeekUsage(settings, period, mode);
}

export async function getModelUsageConnections() {
  const settings = await loadSettings();
  const dmx = { configured: !!dmxAuth(settings), stored: !!settings.dmxUsageAuth };
  const deepseek = { configured: !!(await deepSeekBillingKey(settings)), stored: !!settings.deepSeekUsageKey };
  const usesDmx = dmxApiSite(settings.apiBase) === 'www.dmxapi.cn';
  const preferred = dmx.configured === deepseek.configured ? (usesDmx ? 'dmx' : 'deepseek') : dmx.configured ? 'dmx' : 'deepseek';
  return { dmx, deepseek, preferred };
}

export async function saveModelUsageConnection(params = {}) {
  if (params.provider === 'deepseek') {
    const token = params.clear === true ? '' : String(params.token ?? '').trim();
    if (!token && params.clear !== true) throw usageError('USAGE_BAD_AUTH');
    const settings = await saveSettings({ deepSeekUsageKey: token });
    return { stored: !!settings.deepSeekUsageKey };
  }
  const settings = await saveSettings({ dmxUsageAuth: params.clear === true ? null : { userId: params.userId, token: params.token } });
  return { configured: !!dmxAuth(settings), stored: !!settings.dmxUsageAuth };
}
