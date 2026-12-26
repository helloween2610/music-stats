import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/listening-milestones.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('F27: baseline 98 + 1 on 01/01 + 2 on 02/01 -> 100th play on 02/01/2025; adding play on 01/01 shifts to 01/01 once', async () => {
  const mod = await loadModule();

  const r1 = mod.computeListeningMilestones({
    entityKind: 'song',
    entityKey: 's1',
    cutoffDate: '2025-01-01',
    baselinePlays: 98,
    dailyPlays: [
      { date: '2025-01-01', plays: 1, durationSec: 300 },
      { date: '2025-01-02', plays: 2, durationSec: 600 },
    ],
  });

  const m100 = r1.dated.find(m => m.kind === 'play_count' && m.threshold === 100);
  assert.ok(m100);
  assert.equal(m100.date, '2025-01-02');
  // 10 and 50 were already exceeded by baseline 98 -> must be in undated, NOT dated
  assert.equal(r1.dated.some(m => m.kind === 'play_count' && m.threshold === 50), false);
  assert.equal(r1.undated.some(m => m.kind === 'play_count' && m.threshold === 50), true);

  // Adding 1 valid play on 2025-01-01 shifts 100th play to 2025-01-01 and appears only once
  const r2 = mod.computeListeningMilestones({
    entityKind: 'song',
    entityKey: 's1',
    cutoffDate: '2025-01-01',
    baselinePlays: 98,
    dailyPlays: [
      { date: '2025-01-01', plays: 2, durationSec: 600 },
      { date: '2025-01-02', plays: 2, durationSec: 600 },
    ],
  });
  const hits100 = r2.dated.filter(m => m.kind === 'play_count' && m.threshold === 100);
  assert.equal(hits100.length, 1);
  assert.equal(hits100[0].date, '2025-01-01');
});

test('F27: baseline 120 puts 100th play in undated; tied peak days keep earliest; boardSize 24 skips Top 100', async () => {
  const mod = await loadModule();

  const r = mod.computeListeningMilestones({
    entityKind: 'artist',
    entityKey: 'Aephanemer',
    cutoffDate: '2024-12-02',
    baselinePlays: 120,
    dailyPlays: [
      { date: '2025-02-10', plays: 8, durationSec: 0 },
      { date: '2025-03-15', plays: 8, durationSec: 0 },
    ],
    rankSnapshots: [
      { period: 'T01/25', rank: 8, boardSize: 24 },
      { period: 'T02/25', rank: 1, boardSize: 24 },
    ],
  });

  // 100th play must be undated (never assigned cutoff date)
  assert.equal(r.dated.some(m => m.kind === 'play_count' && m.threshold === 100), false);
  assert.equal(r.undated.some(m => m.kind === 'play_count' && m.threshold === 100), true);

  // Missing duration -> no duration milestones
  assert.equal(r.dated.some(m => m.kind === 'duration_hours'), false);

  // Peak day tie keeps earliest date (2025-02-10) and mentions tie
  const peak = r.dated.find(m => m.kind === 'peak_day');
  assert.ok(peak);
  assert.equal(peak.date, '2025-02-10');
  assert.ok(peak.detail.includes('1 ngày khác'));

  // Board size 24 -> Top 10 & #1 allowed, Top 100 NOT inferred
  assert.equal(r.dated.some(m => m.kind === 'rank' && m.threshold === 100), false);
  assert.equal(r.dated.some(m => m.kind === 'rank' && m.threshold === 10), true);
  assert.equal(r.dated.some(m => m.kind === 'rank' && m.threshold === 1), true);
});

test('F27: longest_streak detects consecutive VN days, keeps earliest tie, skips single isolated days', async () => {
  const mod = await loadModule();

  const r = mod.computeListeningMilestones({
    entityKind: 'song',
    entityKey: 's2',
    cutoffDate: '2024-12-02',
    dailyPlays: [
      { date: '2025-01-10', plays: 1, durationSec: 200 },
      { date: '2025-01-11', plays: 2, durationSec: 400 },
      { date: '2025-01-12', plays: 1, durationSec: 200 },
      { date: '2025-02-01', plays: 3, durationSec: 600 },
      { date: '2025-02-02', plays: 1, durationSec: 200 },
      { date: '2025-02-03', plays: 1, durationSec: 200 },
    ],
  });
  const streak = r.dated.find(m => m.kind === 'longest_streak');
  assert.ok(streak);
  assert.equal(streak.threshold, 3);
  assert.equal(streak.date, '2025-01-12');
  assert.equal(streak.dateLabel, '10/1–12/1/25');
  assert.ok(streak.detail.includes('1 chuỗi khác'));

  const isolated = mod.computeListeningMilestones({
    entityKind: 'song',
    entityKey: 's3',
    cutoffDate: '2024-12-02',
    dailyPlays: [
      { date: '2025-01-10', plays: 2, durationSec: 400 },
      { date: '2025-01-15', plays: 3, durationSec: 600 },
    ],
  });
  assert.equal(isolated.dated.some(m => m.kind === 'longest_streak'), false);
});
