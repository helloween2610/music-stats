import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path)=>readFileSync(new URL(path,import.meta.url),'utf8');
const appStyles=read('../src/css/app.scss');
const desktopStyles=read('../src/css/desktop.scss');
const preferences=read('../src/lib/appearance-preferences.ts');

test('Metadata size controls song-row metadata and last-played age on every layout',()=>{
  assert.match(preferences,/setProperty\('--rule-metadata-size', `\$\{value\.sizes\.metadata\}px`\)/);
  assert.match(appStyles,/\.song-album-track-position \{[^}]*font-size:var\(--rule-metadata-size, var\(--type-caption, 10px\)\)/);
  assert.match(appStyles,/\.song-album-line \.song-album \{[^}]*font-size: var\(--rule-metadata-size/);
  assert.match(appStyles,/\.song-album-line \.music-metadata \{[^}]*font-size: var\(--rule-metadata-size/);
  assert.match(appStyles,/\.song-play-next-metric > \.song-metrics > span \{ font-size:var\(--rule-metadata-size/);
});

test('Desktop does not override adjustable song metadata with its caption size',()=>{
  assert.match(desktopStyles,/\.shortcut-song-album-line \.music-metadata \{ font-size: var\(--rule-metadata-size, var\(--type-caption\)\)/);
  assert.match(desktopStyles,/\.song-album-line \.song-album \{[^}]*font-size: var\(--rule-metadata-size, var\(--type-caption\)\)/);
  assert.doesNotMatch(desktopStyles,/\.song-album-line \.song-album \{[^}]*font-size: var\(--type-caption\)/);
});

test('Outside-library song titles use a muted light red distinct from disliked rows',()=>{
  assert.match(appStyles,/--meta-outside-library: #b98488;/);
  assert.match(appStyles,/\.tone-outside-library \{ color:var\(--meta-outside-library\); \}/);
  assert.match(appStyles,/\.song-row\.song-disliked[\s\S]*?color:#62626b!important/);
});

test('Semantic color controls follow the requested four-column order',()=>{
  assert.match(preferences,/APPEARANCE_TONES = \[[\s\S]*?'gray', 'white', 'cyan', 'blue',[\s\S]*?'sage', 'green', 'gold', 'amber',[\s\S]*?'purple', 'violet', 'yellow', 'red',[\s\S]*?'muted'/);
});
