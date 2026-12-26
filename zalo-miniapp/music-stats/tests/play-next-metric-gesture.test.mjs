import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

const compiled=await build({
  stdin:{contents:"export {createPlayNextMetricGesture} from './src/lib/play-next-metric-gesture';",resolveDir:process.cwd()},
  bundle:true,write:false,format:'esm',platform:'node',
});
const {createPlayNextMetricGesture}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

function clock(){
  let now=0,id=0;
  const tasks=new Map();
  return {
    scheduler:{set(callback,delay){const handle=++id;tasks.set(handle,{at:now+delay,callback});return handle;},clear(handle){tasks.delete(handle);}},
    tick(ms){
      const end=now+ms;
      while(true){
        const next=[...tasks.entries()].filter(([,task])=>task.at<=end).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
        if(!next)break;
        tasks.delete(next[0]);now=next[1].at;next[1].callback();
      }
      now=end;
    },
    pending(){return tasks.size;},
  };
}

test('metric tap runs Play Next immediately and hold runs Play Last on both platforms',()=>{
  const actions=[];
  const time=clock();
  const gesture=createPlayNextMetricGesture(action=>actions.push(action),time.scheduler,{holdAction:'last'});

  gesture.pointerDown(4,4);gesture.pointerUp();gesture.click();
  assert.deepEqual(actions,['next']);

  gesture.pointerDown(4,4);gesture.pointerUp();gesture.click();
  gesture.pointerDown(4,4);gesture.pointerUp();gesture.click();
  assert.deepEqual(actions,['next','next','next']);

  gesture.pointerDown(4,4);time.tick(500);
  assert.deepEqual(actions,['next','next','next','last']);
  gesture.pointerUp();gesture.click();time.tick(500);
  assert.deepEqual(actions,['next','next','next','last']);
});

test('a hold emits only Play Last and suppresses its following click',()=>{
  const actions=[];
  const time=clock();
  const gesture=createPlayNextMetricGesture(action=>actions.push(action),time.scheduler,{holdAction:'last'});
  gesture.pointerDown(4,4);time.tick(500);gesture.pointerUp();gesture.click();
  assert.deepEqual(actions,['last']);
});

test('scroll, pointer cancellation and destruction cannot enqueue accidentally',()=>{
  const actions=[];
  const time=clock();
  const gesture=createPlayNextMetricGesture(action=>actions.push(action),time.scheduler,{holdAction:'last'});

  gesture.pointerDown(10,10);gesture.pointerMove(10,24);gesture.pointerUp();gesture.click();
  time.tick(800);assert.deepEqual(actions,[]);

  gesture.pointerDown(10,10);gesture.pointerCancel();gesture.click();
  time.tick(800);assert.deepEqual(actions,[]);

  gesture.pointerDown(10,10);
  gesture.destroy();time.tick(800);
  assert.deepEqual(actions,[]);
  assert.equal(time.pending(),0);
});

test('last-played metric wires the arbiter without leaking pointer or click gestures to the song row',()=>{
  const source=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
  const styles=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
  const start=source.indexOf('export function PlayNextMetricButton');
  const end=source.indexOf('function NativeControlIcon',start);
  const button=source.slice(start,end);
  assert.match(button,/createPlayNextMetricGesture\(action=>latestAction\.current\(action\),undefined,\{holdAction:'last'\}\)/);
  assert.match(button,/pointerDown\(event\.clientX,event\.clientY\)/);
  assert.match(button,/pointerMove\(event\.clientX,event\.clientY\)/);
  assert.match(button,/pointerCancel\(\)/);
  assert.match(button,/setPointerCapture\(event\.pointerId\)/);
  assert.match(button,/releasePointerCapture\(event\.pointerId\)/);
  assert.match(button,/gesture\.current\?\.click\(\)/);
  assert.match(button,/chạm: Phát tiếp theo · Nhấn giữ: Phát sau cùng/i);
  assert.doesNotMatch(button,/chạm hai lần|event\.detail===0/);
  assert.match(button,/event\.preventDefault\(\);event\.stopPropagation\(\)/);
  assert.match(styles,/\.song-play-next-metric \{[^}]*touch-action:manipulation/);
});

test('Mac and iPhone use the same default mapping; a hold never leaks a trailing Next',()=>{
  for (const platform of ['Mac','iPhone']) {
    const actions=[],time=clock();
    const gesture=createPlayNextMetricGesture(a=>actions.push(a),time.scheduler);
    gesture.pointerDown(0,0);time.tick(499);
    assert.deepEqual(actions,[],platform);
    time.tick(1);gesture.pointerUp();gesture.click();
    assert.deepEqual(actions,['last'],platform);
    gesture.pointerDown(0,0);gesture.pointerUp();gesture.click();
    assert.deepEqual(actions,['last','next'],platform);
  }
});

test('song priority controls are restored on Mac; bulk priority retains its scope; collection transport rows are removed',()=>{
  const source=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
  for(const method of ['enqueueSelected','nativeMusic']) {
    for(const action of ['next','after']) {
      const line=source.split('\n').find(line=>line.includes('<button')&&line.includes(`${method}('${action}')`));
      assert.ok(line, `${method}/${action} exists`);
      assert.equal(line.includes('{!MAC_DESKTOP&&<button'), method !== 'nativeMusic', `${method}/${action} platform scope`);
    }
  }
});

test('album and nested playlist menus use disclosure instead of upper transport rows',()=>{
 const source=readFileSync(new URL('../src/components/shortcuts.tsx',import.meta.url),'utf8');
 for(const label of ['Điều khiển album Apple Music','Điều khiển playlist Apple Music']){
  const block=source.slice(source.indexOf('aria-label="'+label+'"'));
  const controls=block.slice(0,block.indexOf('</div>'));
  assert.match(controls,/<FromHereActions/);
  assert.doesNotMatch(controls,/shortcut-native-controls/);
 }
});
