import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const layout=readFileSync(new URL('../src/components/layout.tsx',import.meta.url),'utf8');
const styles=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');

test('page switcher uses a compact two-column menu',()=>{
  assert.match(styles,/\.page-switcher-panel \{[^}]*width:min\(420px,calc\(100vw - var\(--screen-gutter\) - var\(--screen-gutter\)\)\)/);
  assert.match(styles,/\.page-switcher-panel \{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(styles,/\.page-switcher-column \{[^}]*flex-direction:column/);
  assert.match(layout,/PAGE_SWITCHER_COLUMNS=\[\[0,1,5\],\[2\]\]/);
  assert.doesNotMatch(layout.slice(layout.indexOf('function PageSwitcher(')),/screen:'savedReleases' as Screen/);
  assert.doesNotMatch(layout,/position\.x\+24-width\/2/);
  assert.doesNotMatch(layout,/position\.y>=348/);
});

test('page switcher stays fixed as a quiet fallback button',()=>{
  assert.doesNotMatch(layout,/PAGE_SWITCHER_POSITION_KEY/);
  assert.doesNotMatch(layout,/positionDragging|positionDrag/);
  assert.doesNotMatch(styles,/\.page-switcher-toggle\.is-position-dragging/);
  assert.match(styles,/\.page-switcher-toggle\.is-player \{[^}]*bottom:146px/);
  assert.match(styles,/touch-action:none/);
});

test('page switcher opens immediately, second tap returns Home, and long press refreshes',()=>{
  assert.doesNotMatch(layout,/PAGE_SWITCHER_SWIPE_UP_DISTANCE/);
  assert.doesNotMatch(layout,/swipeUp/);
  assert.doesNotMatch(layout,/lastTapAt|tapTimer|latestOpenTab\.current\(0,true\)/);
  assert.match(layout,/setExpanded\(true\)/);
  assert.match(layout,/if\(expanded\)\{[\s\S]*?setExpanded\(false\);[\s\S]*?openTab\(0,true\)/);
  assert.match(layout,/latestRefresh\.current\(\)/);
  assert.match(layout,/refreshServerData\(\)/);
  assert.match(layout,/const moved=pointerMoved\.current/);
  assert.match(layout,/if\(moved\)\{/);
  assert.match(layout,/Về Hôm nay và đóng menu trang; nhấn giữ để cập nhật dữ liệu/);
  assert.match(layout,/longPress\(\(\)=>\{longPressTriggered\.current=true;latestRefresh\.current\(\)/);
  assert.match(layout,/onContextMenu=\{\(event\)=>\{event\.preventDefault\(\);gesture\.current!\.blockClick\(\);\}\}/);
});

test('page switcher uses the transparent MONO mark over mini-player glass',()=>{
  assert.match(styles,/\.page-switcher-toggle \{[\s\S]*?width:52px; height:52px/);
  assert.match(styles,/\.page-switcher-toggle \{[\s\S]*?background:var\(--glass-bar\);[\s\S]*?backdrop-filter:blur\(18px\) saturate\(1\.12\)/);
  assert.match(styles,/\.page-switcher-toggle \{[\s\S]*?overflow:hidden/);
  assert.match(layout,/import monoLogo from '@\/assets\/mono-logo-transparent\.png'/);
  assert.match(layout,/className="page-switcher-mono-logo" src=\{monoLogo\}/);
  assert.match(styles,/\.page-switcher-mono-logo \{[^}]*position:absolute;[^}]*left:50%;[^}]*top:50%;[^}]*width:55\.8px;[^}]*min-width:55\.8px;[^}]*object-fit:contain;[^}]*object-position:50% 50%;[^}]*opacity:\.5;[^}]*transform:translate\(-50%,-50%\)/);
  assert.match(styles,/\.page-switcher-panel \{[^}]*bottom:calc\(var\(--mini-player-h\) \+ 67px\)/);
});
