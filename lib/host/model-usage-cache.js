import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { settingsFilePath, writeJsonAtomic } from './settings.js';

const TEN_MINUTES = 10 * 60_000;
const RETENTION = 24 * 60 * 60_000;
const CACHE_LIMIT = 32;
const stores = new Map();

export function usageCacheScope(...values) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

async function loadEntries(file) {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    if (parsed.v === 1 && Array.isArray(parsed.entries)) {
      return new Map(parsed.entries.filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' &&
        Number.isFinite(entry[1]?.updatedAt) && entry[1].value != null));
    }
  } catch { /* The cache can be rebuilt if the file is missing or corrupt. */ }
  return new Map();
}

function getStore() {
  const file = path.join(path.dirname(settingsFilePath()), 'model-usage-cache.json');
  if (!stores.has(file)) stores.set(file, { file, entries: loadEntries(file), pending: new Map(), writes: Promise.resolve() });
  return stores.get(file);
}

export async function cachedUsage(key, mode, load) {
  const store = getStore();
  const entries = await store.entries;
  const now = Date.now();
  const saved = entries.get(key);
  const previous = saved && now - saved.updatedAt < RETENTION ? saved : null;
  const expires = (entry) => ({ ...entry, expiresAt: entry.updatedAt + TEN_MINUTES });
  if (mode === 'cache') return previous ? expires(previous) : {};
  if (mode !== 'refresh' && previous && previous.updatedAt + TEN_MINUTES > now) return expires(previous);

  if (!store.pending.has(key)) {
    const request = Promise.resolve().then(load).then((value) => {
      const entry = { value, updatedAt: Date.now() };
      entries.set(key, entry);
      const latest = [...entries].filter(([, item]) => entry.updatedAt - item.updatedAt < RETENTION)
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, CACHE_LIMIT);
      const retained = new Set(latest.map(([id]) => id));
      for (const id of entries.keys()) if (!retained.has(id)) entries.delete(id);
      store.writes = store.writes.then(() => writeJsonAtomic(store.file, { v: 1, entries: latest })).catch(() => {});
      return store.writes.then(() => expires(entry));
    }, (error) => ({ ...(previous ? expires(previous) : {}), error: error.code || 'USAGE_NETWORK' }))
      .finally(() => store.pending.delete(key));
    store.pending.set(key, request);
  }
  return store.pending.get(key);
}
