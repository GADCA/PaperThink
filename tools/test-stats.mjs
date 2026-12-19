import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { getUsageStats, recordUsage } from '../lib/host/stats.js';

function day(hourValues, annotationsCreated = 0, patchesApplied = 0) {
  const hours = Array.from({ length: 24 }, (_, hour) => hourValues[hour] || 0);
  return { hours, seconds: hours.reduce((total, seconds) => total + seconds, 0), annotationsCreated, patchesApplied };
}

test('rolling ranges sum clock slots across dates and a heartbeat preserves its original slots', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'paperthink-stats-'));
  const file = path.join(dir, 'usage.json');
  const previousFile = process.env.PAPERREAD_STATS_FILE;
  const RealDate = Date;
  const today = new RealDate(2026, 11, 3, 0, 0, 30);
  process.env.PAPERREAD_STATS_FILE = file;
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [today.getTime()])); }
  };
  try {
    await fs.writeFile(file, JSON.stringify({
      v: 1,
      days: {
        '2026-12-03': { ...day({ 21: 1800 }, 1, 1), projects: { 'F:/Papers/one': 1200 } },
        '2026-12-02': { ...day({ 9: 600, 21: 2100 }, 2, 1), projects: { 'F:/Papers/one': 1400, 'F:/Papers/two': 900 } },
        '2026-11-27': day({ 21: 1200 }, 3, 2),
        '2026-11-26': day({ 21: 450 }, 4, 3),
        '2026-11-04': day({ 21: 300 }, 5, 4),
        '2026-11-03': { ...day({ 21: 150 }, 6, 5), projects: { 'F:/Papers/one': 100 } },
      },
    }));
    const totals = await getUsageStats();
    assert.equal(totals.week.startKey, '2026-11-27');
    assert.equal(totals.month.startKey, '2026-11-04');
    assert.deepEqual([totals.today, totals.week, totals.month, totals.all].map(period => period.hourly[21]),
      [1800, 5100, 5850, 6000]);
    assert.deepEqual([totals.week, totals.month, totals.all].map(period => period.activeDays), [3, 5, 6]);
    assert.deepEqual([totals.week, totals.month].map(period => period.annotationsCreated), [6, 15]);
    assert.deepEqual([totals.week, totals.month].map(period => period.patchesApplied), [4, 11]);
    assert.deepEqual(totals.projects, {
      'F:/Papers/one': { seconds: 2700, todaySeconds: 1200, weekSeconds: 2600 },
      'F:/Papers/two': { seconds: 900, todaySeconds: 0, weekSeconds: 900 },
    });
    for (const period of [totals.today, totals.week, totals.month, totals.all]) {
      assert.equal(period.hourly.reduce((sum, seconds) => sum + seconds, 0), period.seconds);
    }

    const updated = await recordUsage({
      timeBuckets: [{ dateKey: '2026-12-02', hour: 23, seconds: 8 },
        { dateKey: '2026-12-03', hour: 0, seconds: 12, projectRoot: 'F:/Papers/two' }],
    });
    assert.equal(updated.today.hourly[23], 0);
    assert.equal(updated.today.hourly[0], 12);
    assert.equal(updated.week.hourly[23], 8);
    assert.deepEqual(updated.projects['F:/Papers/two'], { seconds: 912, todaySeconds: 12, weekSeconds: 912 });
    assert.deepEqual(updated.projects['F:/Papers/one'], totals.projects['F:/Papers/one']);
    assert.equal(updated.week.hourly[0], 12);
    const stored = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(stored.days['2026-12-02'].hours[23], 8);
    assert.equal(stored.days['2026-12-03'].hours[0], 12);

    assert.equal(stored.v,2);
    assert.equal(totals.all.readingSeconds,0);
    assert.equal(totals.all.writingSeconds,totals.all.seconds);
    const paperId='b'.repeat(32);
    const mixed=await recordUsage({timeBuckets:[
      {dateKey:'2026-12-02',hour:23,seconds:10,mode:'read',paperId,projectRoot:'F:/Papers/one'},
      {dateKey:'2026-12-03',hour:0,seconds:20,mode:'read',paperId},
      {dateKey:'2026-12-03',hour:0,seconds:30,mode:'write',projectRoot:'F:/Papers/two'}]});
    assert.deepEqual(mixed.papers[paperId],{seconds:30,weekSeconds:30,todaySeconds:20});
    assert.deepEqual(mixed.projects['F:/Papers/one'],updated.projects['F:/Papers/one']);
    assert.equal(mixed.today.readingHourly[0],20);
    assert.equal(mixed.today.hourly[0],62);
    assert.equal(mixed.all.seconds,updated.all.seconds+60);
    assert.equal(mixed.daily['2026-12-03'].writingSeconds,updated.today.seconds+30);
    assert.equal(mixed.daily['2026-12-02'].readingSeconds,10);
    for (const period of [mixed.today,mixed.week,mixed.month,mixed.all])
      assert.equal(period.readingSeconds+period.writingSeconds,period.seconds);
    assert.deepEqual((await getUsageStats()).daily,mixed.daily);

    const byHour=await recordUsage({timeBuckets:[
      {dateKey:'2026-12-02',hour:21,seconds:120,mode:'read',paperId},
      {dateKey:'2026-12-03',hour:21,seconds:180,mode:'read',paperId},
      {dateKey:'2026-11-26',hour:21,seconds:90,mode:'read',paperId},
      {dateKey:'2026-11-03',hour:21,seconds:75,mode:'read',paperId}
    ]});
    const periods=[byHour.today,byHour.week,byHour.month,byHour.all];
    assert.deepEqual(periods.map(p=>p.readingHourly[21]),[180,300,390,465]);
    assert.deepEqual(periods.map(p=>p.hourly[21]-p.readingHourly[21]),[1800,5100,5850,6000]);
    for(const period of periods)assert.equal(period.readingHourly.reduce((sum,n)=>sum+n,0),period.readingSeconds);
    const incomplete = '{"v":1,"days":';
    await fs.writeFile(file, incomplete);
    await assert.rejects(getUsageStats, SyntaxError);
    await assert.rejects(recordUsage({ seconds: 12 }), SyntaxError);
    assert.equal(await fs.readFile(file, 'utf8'), incomplete, 'a failed read must never overwrite the original file');
    await fs.writeFile(file, JSON.stringify(stored));
    await recordUsage({ seconds: 1 });
    assert.equal((await getUsageStats()).today.seconds, updated.today.seconds + 1);
  } finally {
    globalThis.Date = RealDate;
    if (previousFile == null) delete process.env.PAPERREAD_STATS_FILE;
    else process.env.PAPERREAD_STATS_FILE = previousFile;
    await fs.rm(file, { force: true });
    await fs.rmdir(dir);
  }
});
