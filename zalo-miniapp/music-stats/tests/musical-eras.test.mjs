import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/musical-eras.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const mkMonth = (month, artists, extra = {}) => {
  const totalPlays = extra.totalPlays ?? artists.reduce((s, a) => s + a.plays, 0);
  return {
    month,
    totalPlays,
    activeDays: extra.activeDays ?? 12,
    durationSeconds: extra.durationSeconds ?? totalPlays * 240,
    unknownArtistPlays: extra.unknownArtistPlays ?? 0,
    artists,
    provisional: extra.provisional ?? false,
  };
};

test('spec example 1: Jan/Feb A=80%/B=20%, Mar/Apr A=10%/C=90% => TVD ~0.9, confirmed boundary at March', async () => {
  const mod = await loadModule();
  const months = [
    mkMonth('2025-01', [{ artist: 'A', plays: 80 }, { artist: 'B', plays: 20 }]),
    mkMonth('2025-02', [{ artist: 'A', plays: 80 }, { artist: 'B', plays: 20 }]),
    mkMonth('2025-03', [{ artist: 'A', plays: 10 }, { artist: 'C', plays: 90 }]),
    mkMonth('2025-04', [{ artist: 'A', plays: 10 }, { artist: 'C', plays: 90 }]),
  ];

  const res = mod.segmentMusicalEras(months);
  assert.equal(res.eraCount, 2);
  const eras = res.segments.filter(s => s.kind === 'era');
  assert.equal(eras[0].startMonth, '2025-01');
  assert.equal(eras[0].endMonth, '2025-02');
  assert.equal(eras[0].totalPlays, 200);
  assert.equal(eras[1].startMonth, '2025-03');
  assert.equal(eras[1].endMonth, '2025-04');
  assert.equal(eras[1].totalPlays, 200);
  assert.ok(eras[1].newArtists.includes('C'));
});

test('spec example 2: transient 1-month spike in March followed by return in April stays one era', async () => {
  const mod = await loadModule();
  const months = [
    mkMonth('2025-01', [{ artist: 'A', plays: 80 }, { artist: 'B', plays: 20 }]),
    mkMonth('2025-02', [{ artist: 'A', plays: 80 }, { artist: 'B', plays: 20 }]),
    mkMonth('2025-03', [{ artist: 'C', plays: 95 }, { artist: 'A', plays: 5 }]),
    mkMonth('2025-04', [{ artist: 'A', plays: 82 }, { artist: 'B', plays: 18 }]),
  ];

  const res = mod.segmentMusicalEras(months);
  assert.equal(res.eraCount, 1);
  assert.equal(res.segments[0].startMonth, '2025-01');
  assert.equal(res.segments[0].endMonth, '2025-04');
  assert.equal(res.segments[0].totalPlays, 400);
});

test('spec example 3: insufficient data month (<20 plays or <5 active days or low coverage) becomes gap, never fake era', async () => {
  const mod = await loadModule();
  const months = [
    mkMonth('2025-01', [{ artist: 'A', plays: 50 }]),
    mkMonth('2025-02', [{ artist: 'A', plays: 50 }]),
    mkMonth('2025-03', [{ artist: 'Z', plays: 3 }], { totalPlays: 3, activeDays: 2 }),
    mkMonth('2025-04', [{ artist: 'B', plays: 50 }]),
    mkMonth('2025-05', [{ artist: 'B', plays: 50 }]),
    mkMonth('2025-06', [{ artist: 'C', plays: 40 }], { provisional: true }),
  ];

  const res = mod.segmentMusicalEras(months);
  assert.deepEqual(res.segments.map(s => s.kind), ['era', 'gap', 'era', 'provisional']);
  assert.equal(res.segments[1].startMonth, '2025-03');
  assert.equal(res.segments[3].startMonth, '2025-06');
  // Non-overlapping check
  for (let i = 1; i < res.segments.length; i++) {
    assert.ok(res.segments[i].startMonth > res.segments[i - 1].endMonth);
  }
});

test('returning artist detection, single artist, empty history, and boundary-key custom label safety', async () => {
  const mod = await loadModule();
  const empty = mod.segmentMusicalEras([]);
  assert.equal(empty.eraCount, 0);
  assert.equal(empty.segments.length, 0);

  // Era 1: A, Era 2: B, Era 3: A returns
  const months = [
    mkMonth('2025-01', [{ artist: 'A', plays: 80 }]),
    mkMonth('2025-02', [{ artist: 'A', plays: 80 }]),
    mkMonth('2025-03', [{ artist: 'B', plays: 80 }]),
    mkMonth('2025-04', [{ artist: 'B', plays: 80 }]),
    mkMonth('2025-05', [{ artist: 'A', plays: 80 }]),
    mkMonth('2025-06', [{ artist: 'A', plays: 80 }]),
  ];
  const res = mod.segmentMusicalEras(months);
  const eras = res.segments.filter(s => s.kind === 'era');
  assert.equal(eras.length, 3);
  assert.ok(eras[2].returningArtists.includes('A'));
  assert.ok(!eras[2].newArtists.includes('A'));

  // Label only attaches when boundaryKey + algorithmVersion match
  const saved = {
    [eras[0].boundaryKey]: {
      boundaryKey: eras[0].boundaryKey,
      startMonth: eras[0].startMonth,
      endMonth: eras[0].endMonth,
      algorithmVersion: mod.ERA_ALGORITHM_VERSION,
      label: 'My First Era',
      updatedAt: 1,
    },
  };
  assert.deepEqual(mod.resolveEraDisplayLabel(eras[0], saved), { label: 'My First Era', isCustom: true });
  assert.deepEqual(mod.resolveEraDisplayLabel(eras[0], saved, 'tvd-v99'), { label: eras[0].defaultLabel, isCustom: false });
  assert.deepEqual(mod.resolveEraDisplayLabel(eras[1], saved), { label: eras[1].defaultLabel, isCustom: false });
});

test('consecutive eras with same dominant #1 artist (even across 1-month transitions) merge into one continuous era, but never across gaps', async () => {
  const mod = await loadModule();
  const months = [
    mkMonth('2025-10', [{ artist: 'Aephanemer', plays: 40 }, { artist: 'Band1a', plays: 30 }, { artist: 'Band1b', plays: 30 }]),
    mkMonth('2025-11', [{ artist: 'Aephanemer', plays: 40 }, { artist: 'Band1a', plays: 30 }, { artist: 'Band1b', plays: 30 }]),
    // Transition month with rotating tail artists
    mkMonth('2025-12', [{ artist: 'Aephanemer', plays: 25 }, { artist: 'BandX1', plays: 40 }, { artist: 'BandX2', plays: 35 }]),
    mkMonth('2026-01', [{ artist: 'Aephanemer', plays: 40 }, { artist: 'Band2a', plays: 30 }, { artist: 'Band2b', plays: 30 }]),
    mkMonth('2026-02', [{ artist: 'Aephanemer', plays: 40 }, { artist: 'Band2a', plays: 30 }, { artist: 'Band2b', plays: 30 }]),
    // Insufficient-data gap should NOT be merged across
    mkMonth('2026-03', [{ artist: 'Aephanemer', plays: 3 }], { totalPlays: 3, activeDays: 2 }),
    mkMonth('2026-04', [{ artist: 'Aephanemer', plays: 40 }, { artist: 'Band3a', plays: 30 }, { artist: 'Band3b', plays: 30 }]),
    mkMonth('2026-05', [{ artist: 'Aephanemer', plays: 40 }, { artist: 'Band3a', plays: 30 }, { artist: 'Band3b', plays: 30 }]),
  ];
  const res = mod.segmentMusicalEras(months);
  assert.deepEqual(res.segments.map(s => s.kind), ['era', 'gap', 'era']);
  assert.equal(res.segments[0].startMonth, '2025-10');
  assert.equal(res.segments[0].endMonth, '2026-02');
  assert.equal(res.segments[0].monthCount, 5);
  assert.equal(res.segments[0].totalPlays, 500);
  assert.equal(res.segments[2].startMonth, '2026-04');
  assert.equal(res.segments[2].endMonth, '2026-05');
});

test('cumulative artist history fallback computes exact monthly deltas without leaking baseline into month 0', async () => {
  const mod = await loadModule();
  const ahist = {
    periods: ['2024-12', '2025-01', '2025-02'],
    rows: [
      { artist: 'A', rawPlays: [500, 560, 620], rawDurationMs: [100000000, 112000000, 124000000] },
      { artist: 'B', rawPlays: [300, 310, 320], rawDurationMs: [60000000, 62000000, 64000000] },
    ],
  };
  const daily = {
    rows: [
      ...Array.from({ length: 10 }, (_, i) => ({ play_date: `2025-01-${String(i + 1).padStart(2, '0')}`, plays: 7 })),
      ...Array.from({ length: 10 }, (_, i) => ({ play_date: `2025-02-${String(i + 1).padStart(2, '0')}`, plays: 7 })),
    ],
  };
  const derived = mod.buildEraMonthsFromCumulativeArtistHistory(ahist, daily, '2025-03');
  assert.equal(derived.length, 2);
  assert.equal(derived[0].month, '2025-01');
  assert.equal(derived[0].totalPlays, 70);
  assert.equal(derived[0].activeDays, 10);
  const res = mod.segmentMusicalEras(derived);
  assert.equal(res.eraCount, 1);
  assert.equal(res.segments[0].totalPlays, 140);
});

test('real /history/artists row.history shape (TMM/YY) parses monthly rawPlays and skips legacy rank-only null months', async () => {
  const mod = await loadModule();
  const ahist = {
    periods: ['T12/24', 'T01/25', 'T02/25', 'T03/25', 'T04/25'],
    rows: [
      {
        artist: 'Aephanemer',
        history: [
          { period: 'T12/24', rank: 1, monthPlays: null },
          { period: 'T01/25', rank: 1, monthPlays: 60, rawPlays: 60, rawDurationMs: 14400000 },
          { period: 'T02/25', rank: 1, monthPlays: 55, rawPlays: 55, rawDurationMs: 13200000 },
          { period: 'T03/25', rank: 1, monthPlays: 5, rawPlays: 5, rawDurationMs: 1200000 },
          { period: 'T04/25', rank: 1, monthPlays: 5, rawPlays: 5, rawDurationMs: 1200000 },
        ],
      },
      {
        artist: 'Pain of Salvation',
        history: [
          { period: 'T12/24', rank: 5, monthPlays: null },
          { period: 'T01/25', rank: 5, monthPlays: 5, rawPlays: 5, rawDurationMs: 1500000 },
          { period: 'T02/25', rank: 5, monthPlays: 5, rawPlays: 5, rawDurationMs: 1500000 },
          { period: 'T03/25', rank: 3, monthPlays: 70, rawPlays: 70, rawDurationMs: 21000000 },
          { period: 'T04/25', rank: 2, monthPlays: 65, rawPlays: 65, rawDurationMs: 19500000 },
        ],
      },
    ],
  };
  const derived = mod.buildEraMonthsFromCumulativeArtistHistory(ahist, null, '2025-05');
  assert.deepEqual(derived.map(m => m.month), ['2025-01', '2025-02', '2025-03', '2025-04']);
  const res = mod.segmentMusicalEras(derived);
  assert.equal(res.eraCount, 2);
  assert.equal(res.segments[0].topArtists[0].artist, 'Aephanemer');
  assert.equal(res.segments[1].topArtists[0].artist, 'Pain of Salvation');
});
