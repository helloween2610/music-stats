import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:"export {playlistNameTone,PlaylistName} from './src/components/playlist-name'; export {PlaylistNameAverages} from './src/components/playlist-name-context'; export {publishPlaylistTitleAverages} from './src/lib/playlist-title-averages'; export {readAppearancePreferences,updateAppearancePreferences,replaceAppearancePreferences} from './src/lib/appearance-preferences';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',packages:'external'});
// Import beside node_modules so React resolves normally.
const {writeFile,unlink}=await import('node:fs/promises');
const path=new URL('../.playlist-title-test.mjs',import.meta.url);
await writeFile(path,outputFiles[0].text);
const api=await import(path.href);await unlink(path);
test('name rules win over averages, thresholds are strict, gray tokens use whole words',()=>{
 for(const name of ['Collect','02 Collect stuff','Best Rock','01.1 High','AA__Best_Rock'])assert.equal(api.playlistNameTone(name,100),'cyan');
 for(const [avg,color] of [[101,'purple'],[100,'gold'],[81,'gold'],[80,'sage'],[51,'sage'],[50,'cyan'],[31,'cyan'],[30,null],[11,null],[10,'gray'],[1,'gray'],[0,null]])assert.equal(api.playlistNameTone('Other',avg),color);
 for(const name of ['foo_bar','MP Rock','YY','MM','WW','BXH','reading list','ALL TIME'])assert.equal(api.playlistNameTone(name),'gray');
 for(const name of ['WTS','MONO','Wintersun','Spl','Plt','00 Metal','10. Rock','Other','SIMPLE'])assert.equal(api.playlistNameTone(name),null);
 assert.equal(api.playlistNameTone('MP Rock',101),'purple');
});
test('older preferences receive new defaults; edits apply and invalid colors fall back',()=>{
 api.replaceAppearancePreferences({colors:{gray:'#123456'}});
 assert.equal(api.playlistNameTone('Collect',100),'cyan');
 assert.equal(api.readAppearancePreferences().colors.gray,'#123456');
 api.updateAppearancePreferences({logic:{...api.readAppearancePreferences().logic,playlistName:{...api.readAppearancePreferences().logic.playlistName,collect:'sage',highAverage:90}}});
 assert.equal(api.playlistNameTone('Collect',100),'sage');
 assert.equal(api.playlistNameTone('Other',85),'gold');
 api.replaceAppearancePreferences({logic:{playlistName:{collect:'invalid'}}});
 assert.equal(api.playlistNameTone('Collect'),'cyan');
});

test('older three-level custom settings retain all choices and gain extra levels',()=>{
 api.replaceAppearancePreferences({logic:{playlistName:{collect:'amber',best:'blue',melodic:'green',high:'purple',medium:'gold',low:'sage',gray:'muted',fallback:'gray',highAverage:100,mediumAverage:80,lowAverage:50}}});
 assert.equal(api.playlistNameTone('Collect',200),'amber');
 assert.equal(api.playlistNameTone('Best Metal',200),'blue');
 assert.equal(api.playlistNameTone('01.1 High',200),'amber');
 for(const name of ['WTS','MONO','Wintersun','Spl','Plt','00 Metal','Other']) {
  assert.equal(api.playlistNameTone(name,40),'cyan');
  assert.equal(api.playlistNameTone(name,20),null);
  assert.equal(api.playlistNameTone(name,10),'gray');
 }
 assert.equal(api.playlistNameTone('MP',0),'muted');
});

test('Best matches anywhere; six customized levels survive normalization',()=>{
 api.replaceAppearancePreferences({logic:{playlistName:{best:'blue',melodic:'green',entry:'default',base:'gray',entryAverage:10,baseAverage:0}}});
 for(const name of ['MONO Best','AA__Best_','BEST songs']) assert.equal(api.playlistNameTone(name,500),'blue');
 assert.equal(api.playlistNameTone('01.7 High',500),'green');
 assert.equal(api.playlistNameTone('Other',40),'cyan');
 assert.equal(api.playlistNameTone('Other',10),'gray');
 assert.equal(api.playlistNameTone('Other',0),null);
});

test('Collect OR .1 excludes MONO only from first rule; .7 uses third rule',()=>{
 api.replaceAppearancePreferences({logic:{playlistName:{collect:'amber',best:'blue',melodic:'green'}}});
 for(const name of ['Collect','02.1 Dance','Best .1','COLLECT .7'])assert.equal(api.playlistNameTone(name,200),'amber');
 for(const name of ['MONO Collect','mono .1'])assert.equal(api.playlistNameTone(name,200),'purple');
 assert.equal(api.playlistNameTone('MONO Best .1',200),'blue');
 assert.equal(api.playlistNameTone('MONO .7',200),'green');
 assert.equal(api.playlistNameTone('02.7 Sirens',200),'green');
});

test('detail, menu and other title surfaces resolve identical averages by playlist ID',()=>{
 api.replaceAppearancePreferences({});
 const title=(id,average)=>React.createElement(api.PlaylistName,{playlistId:id,name:'03.5 WTS MELODEATH METAL',average});
 api.publishPlaylistTitleAverages(new Map([['wts',55],['same-title-other-id',5]]));
 assert.match(renderToStaticMarkup(title('wts')),/playlist-name-sage/);
 assert.match(renderToStaticMarkup(title('same-title-other-id')),/playlist-name-gray/);
 assert.doesNotMatch(renderToStaticMarkup(title('unknown')),/playlist-name-sage/);
 const detail=React.createElement(api.PlaylistNameAverages.Provider,{value:new Map([['wts',85]])},title('wts',55));
 assert.match(renderToStaticMarkup(detail),/playlist-name-gold/);
});
