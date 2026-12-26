import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const compiled=await build({
  stdin:{contents:"export {normalizeGestureSettings} from './server/src/gestureSettings';",resolveDir:process.cwd()},
  bundle:true,write:false,format:'esm',platform:'node',
});
const {normalizeGestureSettings}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('gesture sync accepts only known gesture/action pairs',()=>{
  assert.deepEqual(normalizeGestureSettings({preferences:{
    two_finger_pinch:'today',
    multiswipe_east_north:'item-play-next',
    multiswipe_east_south:'player',
    unknown_gesture:'next',
  }}).preferences,{
    two_finger_pinch:'today',
    multiswipe_east_north:'item-play-next',
  });
});

test('configurable gestures are disabled without disabling iPhone edge-back navigation',()=>{
  const client=read('../src/lib/gesture-preferences.ts');
  const settings=read('../src/components/gesture-settings.tsx');
  const layout=read('../src/components/layout.tsx');
  assert.match(client,/CONFIGURABLE_GESTURES_ENABLED = false/);
  assert.match(settings,/disabled=\{!CONFIGURABLE_GESTURES_ENABLED\}/);
  assert.match(settings,/các thiết lập đã gán vẫn được giữ lại/);
  assert.doesNotMatch(layout,/<GlobalGestureHandler/);
  assert.doesNotMatch(layout,/<MacTrackpadHandler/);
  assert.match(layout,/const canBack=historyDepth>0\|\|!isTab/);
  assert.match(layout,/useSwipeBack\(location\.key, back, IOS_APP && !IPAD_LAYOUT && !MAC_DESKTOP && canBack\)/);
});

test('gesture preferences sync through the shared settings route without iPad seeding defaults',()=>{
  const client=read('../src/lib/gesture-preferences.ts');
  const settings=read('../src/components/gesture-settings.tsx');
  const server=read('../server/src/index.ts');
  assert.match(client,/const SYNC_PATH = '\/settings\/gesture'/);
  assert.match(client,/if \(!IPAD_LAYOUT\) void pushGesturePreferences\(revision\)/);
  assert.match(client,/subscribeAppForeground\(.*syncGesturePreferences/);
  assert.match(client,/deferMs: IOS_APP \? 1200 : 0/);
  assert.match(settings,/syncGesturePreferences\(\)\.then\(setPreferences\)/);
  assert.match(server,/USER_POSTS[\s\S]*?"\/settings\/gesture"/);
  assert.match(server,/url\.pathname === "\/settings\/gesture"/);
});
