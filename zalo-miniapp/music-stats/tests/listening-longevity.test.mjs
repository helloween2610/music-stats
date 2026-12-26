import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/listening-longevity.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

function makeMonths(startYm, count, playsFn, mod) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const m = mod.shiftYm(startYm, i);
    const p = playsFn(i, m);
    if (p > 0) out.push({ month: m, plays: p });
  }
  return out;
}

function makeDaysFromMonths(months) {
  return months.map(m => ({ day: `${m.month}-15`, plays: m.plays }));
}

function coveredRange(fromYm, toYm, mod) {
  return new Set(mod.listMonthsInclusive(fromYm, toYm));
}

function labelOf(res, id) {
  return res.labels.find(l => l.id === id);
}

test('F19 basic coverage, unknown months, VN timezone 17:00 UTC rollover, and 120-play distribution', async () => {
  const mod = await loadModule();

  // 17:00 UTC on last day of month -> next month in Asia/Ho_Chi_Minh (UTC+7)
  assert.equal(mod.vnDateOfUtcMs(Date.parse('2026-01-31T17:00:00Z')), '2026-02-01');
  assert.equal(mod.vnMonthOfUtcMs(Date.parse('2026-01-31T17:00:00Z')), '2026-02');
  assert.equal(mod.vnMonthOfUtcMs(Date.parse('2026-01-31T16:59:59Z')), '2026-01');

  // A=18, Z=6, U=0 -> 75%
  const covered24 = coveredRange('2024-12', '2026-11', mod);
  const m18 = makeMonths('2024-12', 24, i => (i < 18 ? 2 : 0), mod);
  const r18 = mod.computeListeningLongevity({
    days: makeDaysFromMonths(m18),
    currentMonth: '2026-12',
    coveredMonths: covered24,
  });
  assert.equal(r18.activeMonths, 18);
  assert.equal(r18.zeroMonths, 6);
  assert.equal(r18.unknownMonths, 0);
  assert.equal(r18.activeRatio, 0.75);
  assert.ok(r18.summaryText.includes('18/24') && r18.summaryText.includes('75%'));

  // A=3, Z=0, U=21 -> shows 3 active and 21 unknown, NOT Evergreen
  const r3u = mod.computeListeningLongevity({
    days: [
      { day: '2024-12-10', plays: 10 },
      { day: '2025-06-10', plays: 10 },
      { day: '2026-11-10', plays: 10 },
    ],
    currentMonth: '2026-12',
    coveredMonths: new Set(['2024-12', '2025-06', '2026-11']),
  });
  assert.equal(r3u.activeMonths, 3);
  assert.equal(r3u.unknownMonths, 21);
  assert.ok(r3u.summaryText.includes('21 tháng chưa rõ'));
  assert.equal(labelOf(r3u, 'Evergreen').status, 'insufficient_evidence');

  // Two 120-play songs: 3/24 months vs 24/24 months
  const binge120 = mod.computeListeningLongevity({
    days: [
      { day: '2025-01-10', plays: 40 },
      { day: '2025-02-10', plays: 40 },
      { day: '2025-03-10', plays: 40 },
    ],
    currentMonth: '2026-12',
    coveredMonths: covered24,
  });
  const steady120 = mod.computeListeningLongevity({
    days: makeDaysFromMonths(makeMonths('2024-12', 24, () => 5, mod)),
    currentMonth: '2026-12',
    coveredMonths: covered24,
  });
  assert.equal(labelOf(binge120, 'Obsession').status, 'met');
  assert.equal(labelOf(binge120, 'Evergreen').status, 'not_met');
  assert.equal(labelOf(steady120, 'Evergreen').status, 'met');
  assert.equal(labelOf(steady120, 'Obsession').status, 'not_met');
});

test('Evergreen: 18/24 with recent play passes; 17/24 or no play in last 3 months fails', async () => {
  const mod = await loadModule();
  const cov = coveredRange('2024-12', '2026-11', mod);

  // 18/24 (first play at month 0, 6 zeros in middle, played last month) -> met
  const passDays = makeDaysFromMonths(makeMonths('2024-12', 24, i => (i === 0 || i >= 7 ? 2 : 0), mod));
  const passRes = mod.computeListeningLongevity({ days: passDays, currentMonth: '2026-12', coveredMonths: cov });
  assert.equal(labelOf(passRes, 'Evergreen').status, 'met');
  assert.equal(labelOf(passRes, 'Evergreen').icon, '∞');

  // 17/24 (first play at month 0, 7 zeros in middle, played last month) -> not_met
  const fail17 = makeDaysFromMonths(makeMonths('2024-12', 24, i => (i === 0 || i >= 8 ? 2 : 0), mod));
  const res17 = mod.computeListeningLongevity({ days: fail17, currentMonth: '2026-12', coveredMonths: cov });
  assert.equal(labelOf(res17, 'Evergreen').status, 'not_met');

  // 18/24 but zero in all 3 most recent months (indices 21, 22, 23) -> not_met
  const failRecent = makeDaysFromMonths(makeMonths('2024-12', 24, i => (i < 18 ? 2 : 0), mod));
  const resRecent = mod.computeListeningLongevity({ days: failRecent, currentMonth: '2026-12', coveredMonths: cov });
  assert.equal(labelOf(resRecent, 'Evergreen').status, 'not_met');
});

test('Obsession: 14/20 in 90d passes; 13/20, scattered bursts, exact 90d boundary fail; 5m new song gets provisional', async () => {
  const mod = await loadModule();
  const cov = coveredRange('2024-12', '2026-11', mod);

  // 14/20 within 89 days -> met
  const pass14 = mod.computeListeningLongevity({
    days: [
      { day: '2025-01-01', plays: 6 },
      { day: '2025-06-01', plays: 7 },
      { day: '2025-08-29', plays: 7 }, // 89 days after 2025-06-01 -> inside [d, d+90)
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(pass14, 'Obsession').status, 'met');
  assert.equal(labelOf(pass14, 'Obsession').icon, '✦');

  // Exact 90 days apart -> NOT in same [d, d+90) window!
  const exact90 = mod.computeListeningLongevity({
    days: [
      { day: '2025-01-01', plays: 6 },
      { day: '2025-06-01', plays: 7 },
      { day: '2025-08-30', plays: 7 }, // 90 days after 2025-06-01 -> outside!
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(exact90, 'Obsession').status, 'not_met');

  // 13/20 -> not_met
  const fail13 = mod.computeListeningLongevity({
    days: [
      { day: '2025-01-01', plays: 7 },
      { day: '2025-06-01', plays: 13 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(fail13, 'Obsession').status, 'not_met');

  // 3 scattered bursts totaling 14 out of 20 -> not_met
  const scattered = mod.computeListeningLongevity({
    days: [
      { day: '2025-01-01', plays: 5 },
      { day: '2025-06-01', plays: 5 },
      { day: '2025-11-01', plays: 4 },
      { day: '2026-04-01', plays: 6 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(scattered, 'Obsession').status, 'not_met');

  // New song added 5 months ago with >=90 completed days -> Obsession · Tạm thời
  const newSong = mod.computeListeningLongevity({
    days: [
      { day: '2026-07-10', plays: 15 },
      { day: '2026-11-10', plays: 5 },
    ],
    currentMonth: '2026-12',
    coveredMonths: coveredRange('2026-07', '2026-11', mod),
    addedAt: '2026-07-01',
    baselinePlays: 0,
  });
  assert.equal(labelOf(newSong, 'Obsession').status, 'met');
  assert.equal(labelOf(newSong, 'Obsession').provisional, true);
  assert.equal(labelOf(newSong, 'Obsession').icon, '✧');

  // Re-added / positive baseline -> disqualified from provisional
  const readded = mod.computeListeningLongevity({
    days: [
      { day: '2026-07-10', plays: 15 },
      { day: '2026-11-10', plays: 5 },
    ],
    currentMonth: '2026-12',
    coveredMonths: coveredRange('2026-07', '2026-11', mod),
    addedAt: '2026-07-01',
    baselinePlays: 12,
  });
  assert.equal(labelOf(readded, 'Obsession').status, 'insufficient_evidence');
});

test('Rediscovered: 6 zero months passes; 5 zero months fails; unknown month in gap returns insufficient_evidence', async () => {
  const mod = await loadModule();
  const cov = coveredRange('2025-01', '2026-11', mod);

  // Played 2026-04, 6 zero months (2026-05..2026-10), comeback 2026-11 -> met
  const pass = mod.computeListeningLongevity({
    days: [
      { day: '2026-04-10', plays: 3 },
      { day: '2026-11-10', plays: 2 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(pass, 'Rediscovered').status, 'met');
  assert.equal(labelOf(pass, 'Rediscovered').icon, '↺');

  // Only 5 zero months (2026-06..2026-10) -> not_met
  const fail5 = mod.computeListeningLongevity({
    days: [
      { day: '2026-05-10', plays: 3 },
      { day: '2026-11-10', plays: 2 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(fail5, 'Rediscovered').status, 'not_met');

  // Unknown month (2026-08 missing from coveredMonths) breaks the 6-month zero streak -> insufficient_evidence
  const covWithHole = new Set([...cov].filter(m => m !== '2026-08'));
  const hole = mod.computeListeningLongevity({
    days: [
      { day: '2026-04-10', plays: 3 },
      { day: '2026-11-10', plays: 2 },
    ],
    currentMonth: '2026-12',
    coveredMonths: covWithHole,
  });
  assert.equal(labelOf(hole, 'Rediscovered').status, 'insufficient_evidence');
});

test('Seasonal: wrap-around 11-1 with 6/10 and 12/20 passes; 11/20 or 9-play year or mismatched season fails', async () => {
  const mod = await loadModule();
  const cov = coveredRange('2024-02', '2026-11', mod);

  // Season 11-12-1: Year 1 (2024-02..2025-01) = 4 outside + 6 in 11-12-1 = 10 (60%); Year 2 (2025-02..2026-01) = 8 outside + 12 in 11-12-1 = 20 (60%)
  const pass = mod.computeListeningLongevity({
    days: [
      { day: '2024-05-10', plays: 4 },
      { day: '2024-11-10', plays: 3 },
      { day: '2025-01-10', plays: 3 },
      { day: '2025-05-10', plays: 8 },
      { day: '2025-12-10', plays: 6 },
      { day: '2026-01-10', plays: 6 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(pass, 'Seasonal').status, 'met');
  assert.equal(labelOf(pass, 'Seasonal').icon, '❖');
  assert.ok(labelOf(pass, 'Seasonal').reason.includes('Tháng 11–1'));

  // Year 2 has 11/20 (55%) -> not_met
  const fail11 = mod.computeListeningLongevity({
    days: [
      { day: '2024-05-10', plays: 4 },
      { day: '2024-11-10', plays: 3 },
      { day: '2025-01-10', plays: 3 },
      { day: '2025-05-10', plays: 9 },
      { day: '2025-12-10', plays: 5 },
      { day: '2026-01-10', plays: 6 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(fail11, 'Seasonal').status, 'not_met');

  // Year 1 only has 9 plays -> not_met
  const fail9 = mod.computeListeningLongevity({
    days: [
      { day: '2024-05-10', plays: 3 },
      { day: '2024-11-10', plays: 6 },
      { day: '2025-05-10', plays: 4 },
      { day: '2025-12-10', plays: 16 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(fail9, 'Seasonal').status, 'not_met');
});

test('Faded: P=50 R1=10 R2=8 passes; R1=11, P=19, or missing R2 coverage fail; chart filter never changes labels', async () => {
  const mod = await loadModule();
  const cov = coveredRange('2024-12', '2026-11', mod);

  // currentMonth = 2026-12 -> D = 2026-12-01, R2 = [2026-09-02, 2026-12-01), R1 = [2026-06-04, 2026-09-02)
  const passDays = [
    { day: '2025-03-10', plays: 50 }, // peak P=50 before R1
    { day: '2026-07-10', plays: 10 }, // R1=10 (20% of 50)
    { day: '2026-10-10', plays: 8 },  // R2=8 (16% of 50)
  ];
  const pass24 = mod.computeListeningLongevity({ days: passDays, currentMonth: '2026-12', coveredMonths: cov, window: 24 });
  const pass12 = mod.computeListeningLongevity({ days: passDays, currentMonth: '2026-12', coveredMonths: cov, window: 12 });
  assert.equal(labelOf(pass24, 'Faded').status, 'met');
  assert.equal(labelOf(pass24, 'Faded').icon, '↘');
  // Switching chart filter 24 -> 12 must NOT change any label!
  assert.deepEqual(
    pass24.matchedLabels.map(l => l.id),
    pass12.matchedLabels.map(l => l.id),
  );

  // R1 = 11 when P = 50 -> not_met
  const failR1 = mod.computeListeningLongevity({
    days: [
      { day: '2025-03-10', plays: 50 },
      { day: '2026-07-10', plays: 11 },
      { day: '2026-10-10', plays: 8 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(failR1, 'Faded').status, 'not_met');

  // P = 19 -> not_met
  const failP19 = mod.computeListeningLongevity({
    days: [
      { day: '2025-03-10', plays: 19 },
      { day: '2026-07-10', plays: 2 },
      { day: '2026-10-10', plays: 1 },
    ],
    currentMonth: '2026-12',
    coveredMonths: cov,
  });
  assert.equal(labelOf(failP19, 'Faded').status, 'not_met');

  // Missing coverage in R2 (2026-11) -> insufficient_evidence
  const covMissingR2 = new Set([...cov].filter(m => m !== '2026-11'));
  const missingR2 = mod.computeListeningLongevity({
    days: passDays,
    currentMonth: '2026-12',
    coveredMonths: covMissingR2,
  });
  assert.equal(labelOf(missingR2, 'Faded').status, 'insufficient_evidence');

  // Leap year check: 2024-02-29 is valid and shifts accurately
  assert.equal(mod.epochDayToYmd(mod.ymdToEpochDay('2024-02-29') + 1), '2024-03-01');
});
