import test from 'node:test';
import assert from 'node:assert/strict';
import { recognizeDrawGesture } from '../src/lib/draw-gesture.ts';

function arcPoints(start, end, steps, radius = 70, centerX = 100, centerY = 100) {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const angle = start + (end - start) * index / steps;
    return { x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius };
  });
}

function linePoints(anchors, stepsPerLine = 8) {
  return anchors.flatMap((point, index) => {
    if (index === anchors.length - 1) return [point];
    const next = anchors[index + 1];
    return Array.from({ length: stepsPerLine }, (_, step) => ({
      x: point.x + (next.x - point.x) * step / stepsPerLine,
      y: point.y + (next.y - point.y) * step / stepsPerLine,
    }));
  });
}

test('recognizes C in either drawing direction', () => {
  const clockwiseC = arcPoints(-Math.PI / 4, -Math.PI * 7 / 4, 36);
  assert.equal(recognizeDrawGesture(clockwiseC), 'draw_c');
  assert.equal(recognizeDrawGesture([...clockwiseC].reverse()), 'draw_c');
});

test('recognizes a closed O in either drawing direction', () => {
  const clockwiseO = arcPoints(0, Math.PI * 2, 48);
  assert.equal(recognizeDrawGesture(clockwiseO), 'draw_o');
  assert.equal(recognizeDrawGesture([...clockwiseO].reverse()), 'draw_o');
});

test('recognizes S in either drawing direction', () => {
  const s = linePoints([
    { x: 170, y: 20 }, { x: 45, y: 45 }, { x: 42, y: 85 },
    { x: 160, y: 118 }, { x: 166, y: 158 }, { x: 35, y: 190 },
  ]);
  assert.equal(recognizeDrawGesture(s), 'draw_s');
  assert.equal(recognizeDrawGesture([...s].reverse()), 'draw_s');
});

test('recognizes a one-stroke P in either drawing direction', () => {
  const p = linePoints([
    { x: 45, y: 190 }, { x: 45, y: 20 }, { x: 145, y: 28 },
    { x: 158, y: 72 }, { x: 130, y: 108 }, { x: 45, y: 110 },
  ]);
  assert.equal(recognizeDrawGesture(p), 'draw_p');
  assert.equal(recognizeDrawGesture([...p].reverse()), 'draw_p');
});

test('recognizes Z in either drawing direction', () => {
  const z = linePoints([
    { x: 30, y: 25 }, { x: 170, y: 25 },
    { x: 35, y: 190 }, { x: 175, y: 190 },
  ]);
  assert.equal(recognizeDrawGesture(z), 'draw_z');
  assert.equal(recognizeDrawGesture([...z].reverse()), 'draw_z');
});

test('recognizes a one-stroke B in either drawing direction', () => {
  const b = linePoints([
    { x: 40, y: 190 }, { x: 40, y: 20 }, { x: 135, y: 25 },
    { x: 160, y: 55 }, { x: 130, y: 92 }, { x: 40, y: 100 },
    { x: 140, y: 108 }, { x: 165, y: 145 }, { x: 130, y: 185 },
    { x: 40, y: 190 },
  ]);
  assert.equal(recognizeDrawGesture(b), 'draw_b');
  assert.equal(recognizeDrawGesture([...b].reverse()), 'draw_b');
});

test('rejects straight and multiswipe-shaped paths', () => {
  const straight = Array.from({ length: 20 }, (_, index) => ({ x: 20 + index * 6, y: 100 }));
  const eastWest = [...straight, ...[...straight].reverse().map(point => ({ ...point, y: point.y + 4 }))];
  assert.equal(recognizeDrawGesture(straight), null);
  assert.equal(recognizeDrawGesture(eastWest), null);
});
