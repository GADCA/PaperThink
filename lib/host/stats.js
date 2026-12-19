/**
 * PaperThink foreground usage-time & activity statistics store (host side).
 *
 * Stored globally at `~/.paperthink/usage-stats.json` (overridable via
 * `PAPERREAD_STATS_FILE` or `PAPERREAD_HOME`) so the landing home page can
 * display today / rolling week / rolling month / all-time reading and writing duration and the 52-week
 * activity heatmap even before a specific paper project is opened.
 *
 * Foreground-only counting is enforced by the client (`visibilityState === 'visible'`
 * and active interaction), while this module safely clamps per-heartbeat deltas,
 * serializes atomic writes, and computes streaks + period summaries in local time.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { paperThinkHome } from './settings.js';
import { isDemoProject } from './demo.js';

const STATS_VERSION = 2;
const STATS_FILENAME = 'usage-stats.json';
const MAX_HEARTBEAT_SECONDS = 300;
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const fileLocks = new Map();

function withLock(key, task) {
  const prev = fileLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const cleanup = next.catch(() => {}).finally(() => {
    if (fileLocks.get(key) === cleanup) fileLocks.delete(key);
  });
  fileLocks.set(key, cleanup);
  return next;
}

export function statsFilePath() {
  const override = typeof process.env.PAPERREAD_STATS_FILE === 'string' ? process.env.PAPERREAD_STATS_FILE.trim() : '';
  if (override) return path.resolve(override);
  return path.join(paperThinkHome(), STATS_FILENAME);
}

export function formatLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(date, delta) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
  return next;
}

function emptyHours() {
  return new Array(24).fill(0);
}

function sanitizeHours(raw) {
  const out = emptyHours();
  if (!Array.isArray(raw)) return out;
  for (let h = 0; h < 24 && h < raw.length; h += 1) {
    const v = Number(raw[h]);
    if (Number.isFinite(v) && v > 0) out[h] = Math.round(v);
  }
  return out;
}

function emptyDay() {
  return {
    seconds: 0, readingSeconds: 0, writingSeconds: 0, papers: {},
    annotationsCreated: 0,
    patchesApplied: 0,
    manualEdits: 0,
    hours: emptyHours(), readingHours: emptyHours(),
    projects: {},
  };
}

function sanitizeDay(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyDay();
  const projects = {};
  if (raw.projects && typeof raw.projects === 'object' && !Array.isArray(raw.projects)) {
    for (const [k, v] of Object.entries(raw.projects)) {
      const sec = Number(v);
      if (k && Number.isFinite(sec) && sec > 0) projects[String(k).slice(0, 500)] = Math.round(sec);
    }
  }
  // v1 had no reading mode. Derive writing from the historic total, never from the hourly bins.
  const seconds = Math.max(0, Math.round(Number(raw.seconds) || 0));
  const readingSeconds = Math.min(seconds, Math.max(0, Math.round(Number(raw.readingSeconds) || 0)));
  const papers = Object.fromEntries(Object.entries(raw.papers || {}).filter(([id,value]) =>
    /^[a-f0-9]{32}$/.test(id) && Number.isSafeInteger(value) && value > 0));
  return {
    seconds, readingSeconds, writingSeconds: seconds - readingSeconds, papers,
    annotationsCreated: Math.max(0, Math.floor(Number(raw.annotationsCreated) || 0)),
    patchesApplied: Math.max(0, Math.floor(Number(raw.patchesApplied) || 0)),
    manualEdits: Math.max(0, Math.floor(Number(raw.manualEdits) || 0)),
    hours: sanitizeHours(raw.hours), readingHours: sanitizeHours(raw.readingHours),
    projects,
  };
}

async function readStore(filePath) {
  let rawText = '';
  try {
    rawText = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { v: STATS_VERSION, days: {} };
    throw error;
  }
  const parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  if (!parsed?.days || typeof parsed.days !== 'object' || Array.isArray(parsed.days)) {
    throw new Error('Invalid usage statistics store');
  }
  const days = {};
  for (const [key, val] of Object.entries(parsed.days)) {
    if (!DAY_KEY_RE.test(key)) continue;
    days[key] = sanitizeDay(val);
  }
  return { v: STATS_VERSION, days };
}

async function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  await fs.writeFile(tmp, content, 'utf8');
  try {
    await fs.rename(tmp, filePath);
  } catch (error) {
    await fs.unlink(tmp).catch(() => {});
    throw error;
  }
}

function isDayActive(day) {
  if (!day) return false;
  return day.seconds > 0 || day.annotationsCreated > 0 || day.patchesApplied > 0 || day.manualEdits > 0;
}

function emptyPeriod(startKey, endKey) {
  return { startKey, endKey, seconds: 0, readingSeconds: 0, writingSeconds: 0, annotationsCreated: 0, patchesApplied: 0,
    manualEdits: 0, activeDays: 0, hourly: emptyHours(), readingHourly: emptyHours() };
}

function accumulateDay(period, day) {
  period.seconds += day.seconds;
  period.readingSeconds += day.readingSeconds;
  period.writingSeconds += day.writingSeconds;
  period.annotationsCreated += day.annotationsCreated;
  period.patchesApplied += day.patchesApplied;
  period.manualEdits += day.manualEdits;
  period.activeDays += Number(isDayActive(day));
  for (let hour = 0; hour < 24; hour += 1) {
    period.hourly[hour] += day.hours[hour];
    period.readingHourly[hour] += Math.min(day.hours[hour],day.readingHours[hour]);
  }
}

function summarizeStats(store, nowDate = new Date()) {
  const todayKey = formatLocalDateKey(nowDate);
  const weekStart = formatLocalDateKey(addDays(nowDate, -6));
  const monthStart = formatLocalDateKey(addDays(nowDate, -29));
  const daysMap = store.days || {};

  const todayRaw = daysMap[todayKey] || emptyDay();
  const today = {
    dateKey: todayKey,
    seconds: todayRaw.seconds, readingSeconds: todayRaw.readingSeconds, writingSeconds: todayRaw.writingSeconds,
    annotationsCreated: todayRaw.annotationsCreated,
    patchesApplied: todayRaw.patchesApplied,
    manualEdits: todayRaw.manualEdits,
    hourly: sanitizeHours(todayRaw.hours), readingHourly: sanitizeHours(todayRaw.readingHours),
  };

  const week = emptyPeriod(weekStart, todayKey);
  const month = emptyPeriod(monthStart, todayKey);
  const all = emptyPeriod(null, null);
  const projects = new Map(), papers = new Map(), daily = {};

  for (const [key, day] of Object.entries(daysMap)) {
    if (!day) continue;
    accumulateDay(all, day);
    if (key >= monthStart && key <= todayKey) accumulateDay(month, day);
    if (key >= weekStart && key <= todayKey) accumulateDay(week, day);
    daily[key] = {readingSeconds:day.readingSeconds, writingSeconds:day.writingSeconds};
    for (const [totals,entries] of [[projects,day.projects],[papers,day.papers]]) {
      for (const [root,seconds] of Object.entries(entries)) {
        const usage = totals.get(root) || { seconds: 0, todaySeconds: 0, weekSeconds: 0 };
        usage.seconds += seconds;
        if (key === todayKey) usage.todaySeconds += seconds;
        if (key >= weekStart && key <= todayKey) usage.weekSeconds += seconds;
        totals.set(root, usage);
      }
    }
  }

  // Last 365 days activity (rolling year ending today, inclusive)
  const activityDays = {};
  let yearActiveDays = 0;
  let longestStreak = 0;
  let runningStreak = 0;
  const startDate = addDays(nowDate, -364);
  for (let offset = 0; offset < 365; offset += 1) {
    const d = addDays(startDate, offset);
    const key = formatLocalDateKey(d);
    const rec = daysMap[key];
    if (rec && isDayActive(rec)) {
      yearActiveDays += 1;
      runningStreak += 1;
      if (runningStreak > longestStreak) longestStreak = runningStreak;
      activityDays[key] = {
        seconds: rec.seconds,
        annotationsCreated: rec.annotationsCreated,
        patchesApplied: rec.patchesApplied,
        manualEdits: rec.manualEdits,
      };
    } else {
      runningStreak = 0;
    }
  }

  // Current streak: count backwards from today (or yesterday if today has no activity yet)
  let currentStreak = 0;
  let cursor = nowDate;
  if (!isDayActive(daysMap[todayKey])) {
    cursor = addDays(nowDate, -1);
  }
  for (let i = 0; i < 3650; i += 1) {
    const key = formatLocalDateKey(addDays(cursor, -i));
    if (isDayActive(daysMap[key])) currentStreak += 1;
    else break;
  }

  return {
    todayKey,
    today,
    week,
    month,
    all,
    daily, papers: Object.fromEntries(papers),
    projects: Object.fromEntries(projects),
    activity: {
      activeDays: yearActiveDays,
      currentStreak,
      longestStreak,
      days: activityDays,
    },
  };
}

/**
 * getUsageStats() -> { todayKey, today, week, month, all, projects, activity }
 */
export async function getUsageStats() {
  const filePath = statsFilePath();
  const store = await readStore(filePath);
  return summarizeStats(store, new Date());
}

/**
 * recordUsage({ seconds?, hour?, projectRoot?, annotationsCreated?, patchesApplied?, manualEdits?, dateKey?, timeBuckets? })
 * -> updated summary
 */
export async function recordUsage(params = {}) {
  const filePath = statsFilePath();
  const annotationsCreated = Math.max(-100, Math.min(100, Math.trunc(Number(params.annotationsCreated) || 0)));
  const patchesApplied = Math.max(-100, Math.min(100, Math.trunc(Number(params.patchesApplied) || 0)));
  const manualEdits = Math.max(-100, Math.min(100, Math.trunc(Number(params.manualEdits) || 0)));
  const projectRoot = typeof params.projectRoot === 'string' ? params.projectRoot.trim().slice(0, 500) : '';
  if (isDemoProject(projectRoot)) return getUsageStats();
  const requestedDate = typeof params.dateKey === 'string' && DAY_KEY_RE.test(params.dateKey) ? params.dateKey : '';
  const now = new Date();
  const dateKey = requestedDate || formatLocalDateKey(now);
  const entries = Array.isArray(params.timeBuckets) ? params.timeBuckets : [params];
  const timeBuckets = [];
  for (const entry of entries) {
    const rawSeconds = Number(entry?.seconds);
    if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) continue;
    const seconds = Math.min(MAX_HEARTBEAT_SECONDS, Math.round(rawSeconds));
    if (!seconds) continue;
    const root = typeof entry.projectRoot === 'string' ? entry.projectRoot.trim().slice(0, 500) : '';
    if (isDemoProject(root)) continue;
    const day = DAY_KEY_RE.test(entry.dateKey || '') ? entry.dateKey : dateKey;
    const hour = Number(entry.hour);
    timeBuckets.push({ dateKey: day, hour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : now.getHours(),
      seconds, projectRoot: root, reading: entry.mode === 'read',
      paperId: typeof entry.paperId === 'string' && /^[a-f0-9]{32}$/.test(entry.paperId) ? entry.paperId : '' });
  }

  return withLock(filePath, async () => {
    const store = await readStore(filePath);
    if (timeBuckets.length === 0 && annotationsCreated === 0 && patchesApplied === 0 && manualEdits === 0) {
      return summarizeStats(store, new Date());
    }
    for (const bucket of timeBuckets) {
      const day = store.days[bucket.dateKey] ||= emptyDay();
      day.seconds += bucket.seconds;
      day.hours[bucket.hour] += bucket.seconds;
      if (bucket.reading) day.readingHours[bucket.hour] += bucket.seconds;
      day[bucket.reading ? 'readingSeconds' : 'writingSeconds'] += bucket.seconds;
      if (bucket.reading && bucket.paperId) {
        day.papers[bucket.paperId] = (day.papers[bucket.paperId] || 0) + bucket.seconds;
      } else if (!bucket.reading && bucket.projectRoot) {
        day.projects[bucket.projectRoot] = (day.projects[bucket.projectRoot] || 0) + bucket.seconds;
      }
    }
    if (annotationsCreated || patchesApplied || manualEdits) {
      const day = store.days[dateKey] ||= emptyDay();
      day.annotationsCreated = Math.max(0, day.annotationsCreated + annotationsCreated);
      day.patchesApplied = Math.max(0, day.patchesApplied + patchesApplied);
      day.manualEdits = Math.max(0, day.manualEdits + manualEdits);
    }
    await writeFileAtomic(filePath, `${JSON.stringify(store, null, 2)}\n`);
    return summarizeStats(store, new Date());
  });
}
