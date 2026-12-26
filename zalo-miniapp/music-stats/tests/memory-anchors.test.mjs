import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterMemoryAnchors,
  mergeMemoryAnchorsState,
  normalizeMemoryAnchor,
} from '../../../shared/memory-anchors.ts';

test('F85 acceptance: 3-day reading memory linked to album & session is searchable by book, date, or album', () => {
  const anchor = normalizeMemoryAnchor({
    id: 'mem-1',
    title: 'Đọc Dune bên cửa sổ mưa',
    body: 'Nghe xuyên suốt 3 ngày cuối tuần.',
    startDay: '2026-12-18',
    endDay: '2026-12-20',
    links: [
      { kind: 'book', labelSnapshot: 'Dune' },
      { kind: 'album', targetId: 'Wintersun\u001fTime I', labelSnapshot: 'Time I' },
      { kind: 'session', targetId: '2026-12-19', labelSnapshot: 'Phiên 19/12/2026' },
    ],
    queueSnapshot: [
      { order: 0, trackId: 't1', titleSnapshot: 'Sons of Winter and Stars' },
      { order: 1, trackId: 't1', titleSnapshot: 'Sons of Winter and Stars' },
    ],
    revision: 1,
    updatedAt: '2026-12-20T10:00:00Z',
    deletedAt: null,
  });

  assert.ok(anchor);
  assert.equal(anchor.queueSnapshot?.length, 2); // preserves repeats
  assert.equal(filterMemoryAnchors([anchor], { query: 'dune' })[0].id, 'mem-1');
  assert.equal(filterMemoryAnchors([anchor], { query: 'time i' })[0].id, 'mem-1');
  assert.equal(filterMemoryAnchors([anchor], { linkKind: 'book' })[0].id, 'mem-1');
});

test('F85 acceptance: two offline devices editing same memory preserve BOTH versions via conflictCopies', () => {
  const devA = {
    version: 1,
    byId: {
      'mem-1': normalizeMemoryAnchor({
        id: 'mem-1',
        title: 'Chuyến đi Đà Lạt',
        body: 'Bản ghi trên iPhone',
        startDay: '2026-11-01',
        endDay: '2026-11-03',
        links: [{ kind: 'place', labelSnapshot: 'Đà Lạt' }],
        revision: 2,
        updatedAt: '2026-11-03T12:00:00Z',
        deletedAt: null,
      }),
    },
  };
  const devB = {
    version: 1,
    byId: {
      'mem-1': normalizeMemoryAnchor({
        id: 'mem-1',
        title: 'Chuyến đi Đà Lạt',
        body: 'Bản ghi trên Mac',
        startDay: '2026-11-01',
        endDay: '2026-11-03',
        links: [{ kind: 'place', labelSnapshot: 'Đà Lạt' }],
        revision: 2,
        updatedAt: '2026-11-03T11:30:00Z',
        deletedAt: null,
      }),
    },
  };

  const merged = mergeMemoryAnchorsState(devA, devB);
  assert.equal(merged.byId['mem-1'].body, 'Bản ghi trên iPhone');
  assert.equal(merged.byId['mem-1'].conflictCopies?.length, 1);
  assert.equal(merged.byId['mem-1'].conflictCopies?.[0].body, 'Bản ghi trên Mac');
});
