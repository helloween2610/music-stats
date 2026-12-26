import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadPersonal() {
  const res = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/era-personal-store.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
  });
  return import(`data:text/javascript;base64,${Buffer.from(res.outputFiles[0].text).toString('base64')}`);
}

function makeSeg(id, boundaryKey, eraNumber, artist, startDate, endDate) {
  return {
    kind: 'era',
    id,
    boundaryKey,
    eraNumber,
    startMonth: startDate.slice(0, 7),
    endMonth: endDate.slice(0, 7),
    startDate,
    endDate,
    months: [startDate.slice(0, 7)],
    monthCount: 1,
    defaultLabel: `${artist} · ${startDate}–${endDate}`,
    totalPlays: 100,
    totalDurationSeconds: 20000,
    activeDays: 10,
    knownArtistCoveragePct: 100,
    topArtists: [{ artist, plays: 100, durationSeconds: 20000, sharePct: 100 }],
    topAlbums: [],
    topSongs: [],
    newArtists: [],
    returningArtists: [],
  };
}

test('F43: renumbering #12 -> #13 keeps memory linked; splitting preserves memory in orphaned for relink', async () => {
  const { upsertEraMemory, resolveEraMemories, softDeleteEraMemory, restoreEraMemory } = await loadPersonal();
  let state = { memories: [], conflicts: [] };

  const segOld = makeSeg('era:2025-06-19:2025-07-06', 'v6:era:2025-06-19..2025-07-06', 6, 'Metallica', '2025-06-19', '2025-07-06');
  state = upsertEraMemory(state, {
    eraKey: segOld.boundaryKey,
    anchor: {
      sourceKind: 'auto',
      leadArtistKey: 'metallica',
      startDate: '2025-06-19',
      endDate: '2025-07-06',
      segmentIdAtSave: segOld.id,
    },
    title: 'Mùa hè Ride the Lightning',
    body: 'Dòng 1 tiếng Việt có dấu\nDòng 2 kỷ niệm',
    eventLabel: 'Chuyến đi Đà Lạt',
    place: 'Đà Lạt',
    pinnedAlbums: [{ artist: 'Metallica', album: 'Ride the Lightning' }],
    pinnedSongs: [{ trackId: 't1', artist: 'Metallica', title: 'Fade to Black' }],
  });

  // 1) Renumbered from eraNumber 6 to 7 -> still linked!
  const segRenumbered = makeSeg('era:2025-06-19:2025-07-06', 'v6:era:2025-06-19..2025-07-06', 7, 'Metallica', '2025-06-19', '2025-07-06');
  const r1 = resolveEraMemories(state.memories, [segRenumbered]);
  assert.equal(r1.byEraId.get(segRenumbered.id)?.length, 1);
  assert.equal(r1.orphaned.length, 0);

  // 2) Split into two overlapping Metallica eras -> preserved in orphaned with 2 suggestions!
  const splitA = makeSeg('era:2025-06-19:2025-06-27', 'v6:era:2025-06-19..2025-06-27', 6, 'Metallica', '2025-06-19', '2025-06-27');
  const splitB = makeSeg('era:2025-06-28:2025-07-06', 'v6:era:2025-06-28..2025-07-06', 7, 'Metallica', '2025-06-28', '2025-07-06');
  const r2 = resolveEraMemories(state.memories, [splitA, splitB]);
  assert.equal(r2.orphaned.length, 1);
  assert.equal(r2.orphaned[0].suggestedEras.length, 2);
  assert.equal(r2.orphaned[0].memory.body, 'Dòng 1 tiếng Việt có dấu\nDòng 2 kỷ niệm');

  // 3) Conflict preservation on concurrent revision edit
  const memId = state.memories[0].memoryId;
  state = upsertEraMemory(state, {
    memoryId: memId,
    expectedRevision: 99, // mismatch!
    eraKey: segOld.boundaryKey,
    anchor: state.memories[0].anchor,
    title: 'Bản máy 2',
    body: 'Nội dung máy 2',
    eventLabel: '',
    place: '',
    pinnedAlbums: [],
    pinnedSongs: [],
  });
  assert.equal(state.conflicts.length, 1);
  assert.equal(state.conflicts[0].local.title, 'Mùa hè Ride the Lightning');
  assert.equal(state.conflicts[0].incoming.title, 'Bản máy 2');

  // 4) Soft delete + Undo restore
  state = softDeleteEraMemory(state, memId);
  assert.equal(resolveEraMemories(state.memories, [segRenumbered]).byEraId.size, 0);
  state = restoreEraMemory(state, memId);
  assert.equal(resolveEraMemories(state.memories, [segRenumbered]).byEraId.get(segRenumbered.id)?.length, 1);
});

test('F44: split #1 -> #1a/#1b & undo, preserve reconstructed plays on date edit, block inverted dates', async () => {
  const {
    defaultLegacyEras,
    resolveEffectiveLegacyEras,
    splitLegacyEra,
    undoLegacyEditor,
    saveLegacyOverride,
    validateLegacyRecord,
  } = await loadPersonal();

  let state = { overrides: [], history: [] };
  const defaults = defaultLegacyEras(true);
  assert.equal(defaults.length, 6);

  // Split #1 into #1a (2000-2005) and #1b (2005-2010)
  const era1 = defaults[0];
  state = splitLegacyEra(
    state,
    era1,
    '2005',
    'year',
    ['Stratovarius', 'Helloween', 'Rhapsody'],
    ['Kamelot', 'Skid Row', "Guns N' Roses", 'Savatage', 'Sentenced', 'TCS'],
  );
  const afterSplit = resolveEffectiveLegacyEras(state, true);
  assert.ok(afterSplit.some(e => e.displayNumberLabel === '#1a'));
  assert.ok(afterSplit.some(e => e.displayNumberLabel === '#1b'));
  assert.ok(!afterSplit.some(e => e.displayNumberLabel === '#1'));

  // Undo split -> #1 is back
  state = undoLegacyEditor(state);
  const afterUndo = resolveEffectiveLegacyEras(state, true);
  assert.ok(afterUndo.some(e => e.displayNumberLabel === '#1'));
  assert.equal(afterUndo.length, 6);

  // Editing #4 MONO dates must NOT change reconstructed plays (1358)
  const mono = defaults.find(d => d.displayNumberLabel === '#4');
  state = saveLegacyOverride(state, { ...mono, startValue: '2019', plays: 9999 });
  const resolvedMono = resolveEffectiveLegacyEras(state, true).find(d => d.displayNumberLabel === '#4');
  assert.equal(resolvedMono?.startValue, '2019');
  assert.equal(resolvedMono?.plays, 1358);

  // Validation blocks inverted dates
  assert.ok(validateLegacyRecord({ startValue: '2022', endValue: '2019', artists: ['Test'] }));
  assert.equal(validateLegacyRecord({ startValue: '2020', endValue: '2023', artists: ['Test'] }), null);
});
