import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';

globalThis.window={
  location:{pathname:'/mac',search:''},
  localStorage:{getItem:()=>null,setItem:()=>{}},
  addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>true,
};
globalThis.document={
  documentElement:{dataset:{},style:{setProperty:()=>{},removeProperty:()=>{}},classList:{add:()=>{},remove:()=>{},toggle:()=>{}}},
  body:{dataset:{},style:{setProperty:()=>{},removeProperty:()=>{}},classList:{add:()=>{},remove:()=>{},toggle:()=>{}}},
  addEventListener:()=>{},removeEventListener:()=>{},
};

const bundle=await build({
  stdin:{
    contents:`export {SongListRow} from './src/screens/main'; export {ListSectionScope} from './src/lib/list-display'; export {createElement} from 'react'; export {renderToStaticMarkup} from 'react-dom/server';`,
    resolveDir:process.cwd(),loader:'ts',
  },
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{"VITE_BROWSER_PREVIEW":"true"}','process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('mac configured song rows keep duration inside the title line',()=>{
  const row=app.createElement(app.SongListRow,{r:{
    title:'A very long song title that still needs room to truncate safely',
    artist:'In Flames',album:'The Jester Race',duration_s:304,
    metadata:[
      {title:'Độ dài bài hát',text:'5:04',tone:'gray'},
      {title:'Năm phát hành',text:'1996',tone:'gold'},
    ],
  }});
  const html=app.renderToStaticMarkup(app.createElement(app.ListSectionScope,{sectionKey:'details.artist.songs'},row));
  const titleIndex=html.indexOf('A very long song title');
  const durationIndex=html.indexOf('>5:04<');
  const row2Index=html.indexOf('song-config-row song-config-row2');
  assert.ok(titleIndex>=0);
  assert.ok(durationIndex>titleIndex,'duration follows the title in the same primary row');
  assert.ok(row2Index<0||durationIndex<row2Index,'duration is not left in a later configured row');
  assert.equal((html.match(/>5:04</g)||[]).length,1,'duration must not remain in its old configured zone');
});

test('desktop title line can shrink while duration remains fixed beside it',()=>{
  const css=readFileSync(new URL('../src/css/desktop.scss',import.meta.url),'utf8');
  assert.match(css,/\.song-config-row > \.song-title-line \{ width:auto; max-width:100%; \}/);
  assert.match(css,/\.song-title-line > \.title15 \{[^}]*flex: 0 1 auto;[^}]*text-overflow: ellipsis;/);
  assert.match(css,/\.song-duration \{ margin-left: 0; \}/);
});
