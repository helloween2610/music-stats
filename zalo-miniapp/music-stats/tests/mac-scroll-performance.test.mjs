import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/mac-song-columns.ts'],bundle:true,write:false,format:'esm'});
const {balanceSongList,observeSongColumns,APP_SCROLL_OWNER_SELECTOR}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
let writes=0;
class Element {
  constructor(kind='row',children=[]){this.kind=kind;this.children=children;this.dataset={};this.parentElement=null;for(const c of children)c.parentElement=this;const values=new Map();this.style={getPropertyValue:k=>values.get(k)||'',setProperty:(k,v)=>{writes++;values.set(k,v);},removeProperty:k=>{writes++;values.delete(k);}};}
  matches(selector){if(selector===APP_SCROLL_OWNER_SELECTOR)return this.dataset.balancedSongColumns==='true'||this.kind==='page';return selector==='.row.song-row'?this.kind==='row':this.kind==='list';}
  closest(){return this.excluded?this:null;}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
  querySelectorAll(selector){return this.children.flatMap(c=>[...(c.matches(selector)?[c]:[]),...c.querySelectorAll(selector)]);}
  contains(node){return node===this||this.children.some(c=>c.contains(node));}
}
const list=n=>new Element('list',Array.from({length:n},()=>new Element()));
test('short and long lists retain placement; unchanged 500 rows make zero style writes',()=>{
  for(const n of [1,3,4,44,45,46,500]){
    const el=list(n);balanceSongList(el);const rows=n>45?15:Math.ceil(n/3);
    el.children.forEach((c,i)=>{assert.equal(c.style.getPropertyValue('--song-grid-row'),String(i%rows+1));assert.equal(c.style.getPropertyValue('--song-grid-column'),String(Math.floor(i/rows)+1));});
    writes=0;balanceSongList(el);assert.equal(writes,0);
  }
});
test('reordering, removals, empty lists and excluded screens clear or update positions',()=>{
  const el=list(46);balanceSongList(el);el.children.reverse();el.children.pop();balanceSongList(el);
  assert.equal(el.children[0].style.getPropertyValue('--song-grid-row'),'1');
  el.children[0].kind='other';balanceSongList(el);assert.equal(el.children[0].style.getPropertyValue('--song-grid-row'),'');
  el.excluded=true;balanceSongList(el);assert.equal(el.dataset.balancedSongColumns,undefined);assert.ok(el.children.every(c=>c.style.getPropertyValue('--song-grid-row')===''));
  el.children=[];balanceSongList(el);assert.equal(el.style.getPropertyValue('--song-grid-rows'),'');
});
test('observer coalesces affected lists, handles navigation and cancels pending work',()=>{
  globalThis.Element=Element;let callback;let disconnected=false;const frames=new Map();let id=0;
  globalThis.MutationObserver=class{constructor(fn){callback=fn;}observe(){}disconnect(){disconnected=true;}};
  globalThis.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};globalThis.cancelAnimationFrame=id=>frames.delete(id);
  const a=list(500),b=list(500),root=new Element('root',[a,b]);const stop=observeSongColumns(root);writes=0;
  b.querySelectorAll=()=>{assert.fail('unrelated list must not be scanned');};
  callback([{target:a.children[0],addedNodes:[]}]);callback([{target:a.children[1],addedNodes:[]}]);assert.equal(frames.size,1);
  const run=()=>{const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn());};run();assert.equal(writes,0);
  const next=list(46);root.children=[next];next.parentElement=root;callback([{target:root,addedNodes:[next]}]);run();assert.equal(next.dataset.balancedSongColumns,'true');
  callback([{target:next,addedNodes:[]}]);stop();assert.equal(frames.size,0);assert.equal(disconnected,true);
});
test('balanced horizontal list is a scroll owner',()=>{
  const el=list(50);assert.equal(el.matches(APP_SCROLL_OWNER_SELECTOR),false);balanceSongList(el);assert.equal(el.matches(APP_SCROLL_OWNER_SELECTOR),true);
});
