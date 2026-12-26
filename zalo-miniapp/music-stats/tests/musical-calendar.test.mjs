import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthGrid,
  buildYearCalendar,
  calendarHeatLevel,
} from '../../../shared/musical-calendar.ts';

test('F83: leap year Feb 2024 has 29 day cells; non-leap Feb 2025 has 28', () => {
  const feb2024 = buildMonthGrid(2024, 2, new Map(), '2026-12-24', 'plays');
  assert.equal(feb2024.daysInMonth, 29);
  assert.equal(feb2024.cells.filter(c => c.inMonth).length, 29);
  // 2024-02-01 is Thursday -> 3 leading padding cells (Mon, Tue, Wed)
  assert.equal(feb2024.cells[0].inMonth, false);
  assert.equal(feb2024.cells[3].date, '2024-02-01');
  assert.equal(feb2024.cells.length % 7, 0);

  const feb2025 = buildMonthGrid(2025, 2, new Map(), '2026-12-24', 'plays');
  assert.equal(feb2025.daysInMonth, 28);
  assert.equal(feb2025.cells.filter(c => c.inMonth).length, 28);
});

test('F83: exact 5-level heat thresholds for minutes and plays', () => {
  assert.equal(calendarHeatLevel('minutes', 0), 0);
  assert.equal(calendarHeatLevel('minutes', 1), 1);
  assert.equal(calendarHeatLevel('minutes', 30), 1);
  assert.equal(calendarHeatLevel('minutes', 31), 2);
  assert.equal(calendarHeatLevel('minutes', 60), 2);
  assert.equal(calendarHeatLevel('minutes', 61), 3);
  assert.equal(calendarHeatLevel('minutes', 120), 3);
  assert.equal(calendarHeatLevel('minutes', 121), 4);

  assert.equal(calendarHeatLevel('plays', 0), 0);
  assert.equal(calendarHeatLevel('plays', 1), 1);
  assert.equal(calendarHeatLevel('plays', 5), 1);
  assert.equal(calendarHeatLevel('plays', 6), 2);
  assert.equal(calendarHeatLevel('plays', 10), 2);
  assert.equal(calendarHeatLevel('plays', 11), 3);
  assert.equal(calendarHeatLevel('plays', 20), 3);
  assert.equal(calendarHeatLevel('plays', 21), 4);
});

test('F83: separates future, pre-history no-data, empty, and active days; year sum matches daily sum', () => {
  const days = [
    { date: '2026-12-22', plays: 12, durationSeconds: 3600, distinctTracks: 10 },
    { date: '2026-12-23', plays: 25, durationSeconds: 7800, distinctTracks: 20 },
    { date: '2026-12-24', plays: 4, durationSeconds: 1200, distinctTracks: 4 },
  ];
  const year = buildYearCalendar(2026, days, '2026-12-24', 'plays');
  assert.equal(year.totalPlays, 41);
  assert.equal(year.activeDays, 3);
  assert.equal(year.longestStreak, 3);
  assert.equal(year.peakDay?.date, '2026-12-23');

  const dec = year.months[11];
  const cell24 = dec.cells.find(c => c.date === '2026-12-24');
  const cell25 = dec.cells.find(c => c.date === '2026-12-25');
  const cell20 = dec.cells.find(c => c.date === '2026-12-20');
  assert.equal(cell24?.state, 'active');
  assert.equal(cell24?.level, 1);
  assert.equal(cell25?.state, 'future');
  assert.equal(cell25?.level, 0);
  assert.equal(cell20?.state, 'empty');

  const mar2024 = buildMonthGrid(2024, 3, new Map(), '2026-12-24', 'plays');
  const cellMar15 = mar2024.cells.find(c => c.date === '2024-03-15');
  assert.equal(cellMar15?.state, 'no-data');
});
