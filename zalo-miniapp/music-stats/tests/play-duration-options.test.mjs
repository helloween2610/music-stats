import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const src=readFileSync('src/components/shortcuts.tsx','utf8');
const choices=src.slice(src.indexOf('function PlayPresentationChoices'),src.indexOf('async function enqueueShortcutTrack'));
const button=src.slice(src.indexOf('function PlayOptionsButton'),src.indexOf('export function PlayNextMetricButton'));
const result=await build({stdin:{contents:`
import {longPress} from './src/lib/long-press';
let slots=[],cursor=0,cleanups=[];
const useState=initial=>{const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],v=>slots[i]=v];};
const useRef=v=>({current:v}),useMemo=f=>f(),useEffect=f=>{const c=f();if(c)cleanups.push(c);};
const React={createElement:(type,props,...children)=>({type,props:props||{},children}),Fragment:'fragment'};
const ShortcutIconLabel=()=>null,nativePlayerSnapshot=()=>({state:{}}),runQueueReplacement=(_s,fn)=>fn();
${choices}
${button}
export {PlayOptionsButton,PlayPresentationChoices};
export function reset(){cleanups.forEach(f=>f());cleanups=[];slots=[];cursor=0;}
export function render(component,props){cursor=0;return component(props);}
`,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'node'});
const app=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const nodes=n=>!n?[]:Array.isArray(n)?n.flatMap(nodes):typeof n==='object'?[n,...nodes(n.children)]:[];
test('shuffle hold opens options without dispatching play; release click is swallowed',async()=>{
 app.reset();let plays=0,opens=0;
 const b=app.PlayOptionsButton({disabled:false,label:'Xáo trộn phát từ đây',onPlay:()=>plays++,onOptions:()=>opens++}).props;
 const event={button:0,isPrimary:true,clientX:5,clientY:5,pointerId:1,stopPropagation(){},currentTarget:{setPointerCapture(){}}};
 b.onPointerDown(event);await new Promise(r=>setTimeout(r,530));b.onPointerUp();b.onClick(event);
 assert.equal(opens,1);assert.equal(plays,0);app.reset();
});
test('shuffle expansion preserves the action and forwards minutes and presentation',()=>{
 app.reset();let actual;
 const props={disabled:false,onShuffle:(...args)=>actual=args,onPlay:()=>assert.fail('wrong action'),onLast(){}};
 let tree=app.render(app.FromHereActions,props);
 nodes(tree).find(n=>n.props.label==='Xáo trộn phát từ đây').props.onOptions();
 tree=app.render(app.FromHereActions,props);
 nodes(tree).find(n=>n.props.onSelect).props.onSelect('lyrics',30);
 assert.deepEqual(actual,['lyrics',30]);app.reset();
});
test('duration editor validates before dispatch and retains minutes for lyrics/meter',()=>{
 app.reset();let actual;
 const props={disabled:false,onBack(){},onSelect:(...args)=>actual=args};
 let tree=app.render(app.PlayPresentationChoices,props);
 nodes(tree).find(n=>n.props['aria-label']==='Giới hạn số phút nghe').props.onClick();
 tree=app.render(app.PlayPresentationChoices,props);
 nodes(tree).find(n=>n.type==='input').props.onChange({target:{value:'30'}});
 tree=app.render(app.PlayPresentationChoices,props);
 nodes(tree).find(n=>n.props['aria-label']==='Phát và mở VU / Spectrum').props.onClick();
 assert.deepEqual(actual,['meter',30]);
 nodes(tree).find(n=>n.type==='input').props.onChange({target:{value:'0'}});
 tree=app.render(app.PlayPresentationChoices,props);
 assert.equal(nodes(tree).find(n=>n.props['aria-label']==='Phát và mở VU / Spectrum').props.disabled,true);
 app.reset();
});
test('only Shuffle hold substitutes oldest-played for lyrics and forwards cap without presentation',()=>{
 app.reset();let actual;
 const props={disabled:false,onShuffle:(...args)=>actual=args,onPlay(){},onLast(){}};
 let tree=app.render(app.FromHereActions,props);
 nodes(tree).find(n=>n.props.label==='Xáo trộn phát từ đây').props.onOptions();
 tree=app.render(app.FromHereActions,props);
 const choices=nodes(tree).find(n=>n.props.onSelect);
 assert.equal(typeof choices.props.onOldest,'function');
 choices.props.onOldest(25);assert.deepEqual(actual,['normal',25,true]);
 app.reset();
 tree=app.render(app.PlayPresentationChoices,{disabled:false,onSelect(){},onBack(){},onOldest(){}});
 assert.ok(nodes(tree).some(n=>n.props['aria-label']==='Ưu tiên bài lâu chưa nghe'));
 assert.ok(!nodes(tree).some(n=>n.props['aria-label']==='Phát và mở Now Playing + lyrics'));
 app.reset();
 tree=app.render(app.PlayPresentationChoices,{disabled:false,onSelect(){},onBack(){}});
 assert.ok(nodes(tree).some(n=>n.props['aria-label']==='Phát và mở Now Playing + lyrics'));
 app.reset();
});
