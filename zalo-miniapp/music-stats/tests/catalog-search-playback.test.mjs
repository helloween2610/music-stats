import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{},dispatchEvent:()=>{},location:{pathname:'/',search:''}};
const compiled=await build({stdin:{contents:"export {buildAppleSearchItems,searchTextMatches,dedupeSearchLibrary} from './src/screens/playlists'; export {songShortcut} from './src/components/shortcuts';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'},define:{'import.meta.env':'{}'}});
const {buildAppleSearchItems,searchTextMatches,dedupeSearchLibrary,songShortcut}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('catalog search preserves exact playback identity through both row and menu actions',()=>{
 const song={id:'123456',title:'Example',artist:'Band',album:'Album',url:'https://music.apple.com/us/album/example/123?i=123456'};
 let opened;
 const result=buildAppleSearchItems('Example',null,{artists:[],songs:[song]},false,(_kind,value)=>{opened=value;});
 const row=result['Bài hát'][0];
 assert.equal(row.shortcut.primaryPlay,true);
 assert.equal(row.shortcut.storeId,song.id);
 assert.equal(row.shortcut.catalogUrl,song.url);
 row.open();
 assert.equal(opened.storeId,song.id);
 assert.equal(opened.catalogUrl,song.url);
 assert.equal(opened.outsideLibrary,true);
});

test('search requires every token regardless of order and preserves whole-word mode',()=>{
 const title='While Your Lips Are Still Red';
 for(const query of ['while red','red while'])for(const exact of [false,true])assert.equal(searchTextMatches(title,query,exact),true);
 assert.equal(searchTextMatches(title,'while blue'),false);
 assert.equal(searchTextMatches(title,'whi red'),true);
 assert.equal(searchTextMatches(title,'whi red',true),false);
 assert.equal(searchTextMatches(title,'',false),false);
});
test('search song menu exposes standard year, addition and last-played metadata',()=>{
 const data={tracks:{TR1:{title:'While Your Lips Are Still Red',artist:'Band',album:'Album',inLibrary:true,year:2009,dateAdded:'2026-12-06T11:46',lastPlayed:'2026-12-08T11:46',duration:240}}};
 const row=buildAppleSearchItems('red while',data,{artists:[],songs:[]},false,()=>{})['Bài hát'][0];
 assert.ok(row);
 for(const title of ['Năm phát hành','Thêm vào thư viện','Lần nghe cuối'])assert.ok(row.shortcut.metadata.some(m=>m.title===title),title);
 assert.equal(row.shortcut.primaryPlay,true);
});

test('search collapses legacy and current copies while preserving other editions',()=>{
 const old={id:'7337',title:'A Gentle Grieving Farewell Kiss',artist:'Empyrium',album:'A Wintersunset...',duration:119,year:1996};
 const current={...old,id:'35F3FF2A2BD40A2A',duration:120,dateAdded:'2021-08-03T16:22:23Z',lastPlayed:'2025-10-18T12:19:32Z'};
 const live={...old,id:'live',title:old.title+' (Live)'};
 const otherAlbum={...old,id:'other',album:'Compilation'};
 assert.deepEqual(dedupeSearchLibrary([old,current,live,otherAlbum]),[current,live,otherAlbum]);
 assert.deepEqual(dedupeSearchLibrary([current,old]),[current]);
 assert.equal(dedupeSearchLibrary([old,{...old,id:'long',duration:160}]).length,2);
});

 test('native search metadata objects do not become menu metadata arrays',()=>{
 const row={track_id:'TR123',title:'While Your Lips Are Still Red',artist:'Nightwish',album:'Album',year:2009,in_library:1,metadata:{source:'native'}};
 const result=buildAppleSearchItems('red while',null,{artists:[],songs:[]},false,()=>{},[row]);
 assert.ok(result['Bài hát'][0].shortcut.metadata.some(item=>item.title==='Năm phát hành'));
 });

test('catalog album song shortcuts keep playback identity with native metadata objects',()=>{
 const metadata=[{text:'4:17',title:'Độ dài bài hát',tone:'gray'}];
 for(const extra of [{metadata:{trackNumber:1}},{allTimeMetadata:{trackNumber:1},metadata}]){
  const row=songShortcut({title:'Outside library',artist:'Band',album:'Catalog album',storeId:'123456',outsideLibrary:true,duration_s:257,...extra});
  assert.equal(row.storeId,'123456');
  assert.equal(row.outsideLibrary,true);
  assert.equal(row.addToLibrary.kind,'song');
  assert.ok(Array.isArray(row.metadata));
  assert.equal(row.metadata.find(m=>m.title==='Độ dài bài hát').text,'4:17');
 }
});

test('smart apostrophe query retains the catalog artist and its songs',()=>{
 const result={status:'found',query:"valkyrie's fire",artists:[{id:'123',name:"Valkyrie's Fire",url:'https://music.apple.com/vn/artist/123'}],songs:[{id:'456',title:'Ride of the Valkyrie',artist:"Valkyrie's Fire",album:'Ascension - EP',url:'https://music.apple.com/vn/song/456'}]};
 for(const exact of [false,true]) {
  const rows=buildAppleSearchItems('valkyrie’s fire',null,result,exact,()=>{});
  assert.equal(rows['Nghệ sĩ'].length,1);
  assert.equal(rows['Nghệ sĩ'][0].title,"Valkyrie's Fire");
  assert.equal(rows['Bài hát'].length,1);
  assert.equal(searchTextMatches('Valkyrie’s Fire',"valkyrie's fire",exact),true);
 }
});
