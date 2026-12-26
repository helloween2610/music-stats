import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appCss = await readFile('src/css/app.scss', 'utf8');
const desktopCss = await readFile('src/css/desktop.scss', 'utf8');

test('all rank badges share the same current and previous rank typography', () => {
  assert.match(appCss, /--rank-current-size:\s*11px/);
  assert.match(appCss, /--rank-current-line-height:\s*12px/);
  assert.match(appCss, /--rank-previous-size:\s*7px/);

  for (const selector of [
    '.artwork-rank {',
    '.playlist-rank-badge {',
    '.widget-preview-artwork-rank {',
    '.native-art-rank.artwork-rank {',
  ]) {
    const rule = appCss.slice(appCss.indexOf(selector), appCss.indexOf('}', appCss.indexOf(selector)) + 1);
    assert.match(rule, /font-size:var\(--rank-current-size\)/, selector);
    assert.match(rule, /line-height:var\(--rank-current-line-height\)/, selector);
  }

  assert.match(appCss, /\.artwork-rank-change \{[^}]*font-size:var\(--rank-previous-size\)[^}]*line-height:var\(--rank-previous-line-height\)/);
  assert.match(appCss, /\.playlist-rank-change \{[^}]*font-size:var\(--rank-previous-size\)[^}]*line-height:var\(--rank-previous-line-height\)/);
  assert.match(appCss, /\.native-art-rank\.artwork-rank \.artwork-rank-current \{ font-weight:400; \}/);
  assert.match(desktopCss, /\.artwork-rank \{ font-size:var\(--rank-current-size\); line-height:var\(--rank-current-line-height\); \}/);
  assert.doesNotMatch(appCss, /(?:native-art-rank|artist-rank-avatar|month-summary-thumb)[^{}]*\{[^}]*font-size:\s*(?:8|9|10)px/);
});
