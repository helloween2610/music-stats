import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
test('native matcher respects title, artist, album and edition boundaries',()=>{
 const source=fs.readFileSync(new URL('../ios/App/App/NASWaveformStore.swift',import.meta.url),'utf8');
 const helper=source.slice(source.indexOf('enum NASFilenameMatcher {'));
 const cases=[
 [true,'1-03 Land Of Snow And Sorrow 2.0.mp3','Land Of Snow And Sorrow 2.0','Wintersun','TIME'],
 [true,'1973 05.Money.mp3','Money','Pink Floyd','The Dark Side of the Moon'],
 [true,'2019 Prokopton - 04 Snowblind 1.1.mp3','Snowblind 1.1','Aephanemer','Prokopton'],
 [true,'For My Parents - 02 Nostalgia.mp3','Nostalgia','MONO','For My Parents'],
 [true,'Yuki Piano - Interstellar.mp3','Yuki Piano - Interstellar','Yuki Piano','Yuki Piano'],
 [false,'Alteration & The Word.mp3','Alteration','Kalmah',''],
 [false,'Fireborn 2.mp3','Fireborn','Atavistia',''],
 [false,'Gilgamesh 1.1 Remaster.mp3','Gilgamesh 1.1','Aephanemer',''],
 [true,'(02) [Estatic Fear] Chapter I.mp3','Chapter I','Estatic Fear','A sombre dance'],
 [false,'(03) [Estatic Fear] Chapter II.mp3','Chapter I','Estatic Fear',''],
 [false,'(07) [Estatic Fear] Chapter VI.mp3','Chapter V','Estatic Fear',''],
 [false,'(02) [Estatic Fear] Chapter I.mp3','Static','No Clear Mind',''],
 [true,'06. Everlost (Part II).mp3','Everlost, Pt. 2','In Flames',''],
 [false,'Everlost (Part I).mp3','Everlost, Pt. 2','In Flames',''],
 [true,'Dai Bac Ru Dem 1967 - Khanh Ly.mp3','Đại Bác Ru Đêm','Khánh Ly',''],
 [true,'Ru doi da mat 1973-74 - Khanh Ly (pre1975).mp3','Ru Đời Đã Mất','Khánh Ly',''],
 [true,'Diem Xua - Khanh Ly (pre1975) mua.mp3','Diễm Xưa','Khánh Ly',''],
 [true,'No Clear Mind - Dream is Destiny.mp3','Dream is Destiny','No Clear Mind','Dream is Destiny'],
 [false,'No Clear Mind - Dream is Destiny - 02 By Your Side.mp3','Dream is Destiny','No Clear Mind','Dream is Destiny'],
 [true,'No Clear Mind - Dream is Destiny - 02 By Your Side.mp3','By Your Side','No Clear Mind','Dream is Destiny'],
 [false,'In Flames Whoracle Gyroscope.mp3','Whoracle','In Flames','Whoracle'],
 [true,'11. Whoracle.mp3','Whoracle','In Flames','Whoracle'],
 [false,'Wintersun Beautiful Death.mp3','Beautiful Death 1.1','Wintersun',''],
 [false,'MONO - Are You there - Yearning.mp3','Are You There?','MONO',''],
 [true,'MONO Are You There.mp3','Are You There?','MONO',''],
 [true,'In Flames - Clayman - Only for the Weak.mp3','Only for the Weak','In Flames','Clayman'],
 [false,'In Flames - Clayman - Only for the Weak.mp3','Only for the Weak','In Flames','Clayman (20th Anniversary Edition)'],
 [true,'In Flames - Clayman (20th Anniversary Edition) - Only for the Weak.mp3','Only for the Weak','In Flames','Clayman (20th Anniversary Edition)'],
 [false,'3 Dark Earth.mp3','Earth','Other Artist',''],
 [true,'3 Dark Earth.mp3','Dark Earth','Aetherian',''],
 ];
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nas-matcher-'));
 try{
 const checks=cases.map(([yes,file,title,artist,album],i)=>`precondition((NASFilenameMatcher.score(path:${JSON.stringify(file)},title:${JSON.stringify(title)},artist:${JSON.stringify(artist)},album:${JSON.stringify(album)}) != nil) == ${yes}, "case ${i}")`).join('\n');
 fs.writeFileSync(path.join(dir,'main.swift'),'import Foundation\n'+helper+'\n'+checks);
 execFileSync('xcrun',['swift',path.join(dir,'main.swift')],{stdio:'pipe'});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
