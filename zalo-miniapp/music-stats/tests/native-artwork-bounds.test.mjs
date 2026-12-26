import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {execFileSync} from 'node:child_process';
const source=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
test('native artwork respects pixel bounds, preserves aspect ratio, never upscales and rejects invalid source sizes',()=>{
 const helper=source.slice(source.indexOf('private enum StatsArtworkPixelSize'),source.indexOf('extension Notification.Name'));
 const folder=mkdtempSync(join(tmpdir(),'stats-artwork-size-'));
 try{
  const file=join(folder,'main.swift'),binary=join(folder,'test');
  writeFileSync(file,'import Foundation\n'+helper+`
func check(_ w:CGFloat,_ h:CGFloat,_ limit:CGFloat,_ ew:CGFloat,_ eh:CGFloat){let s=StatsArtworkPixelSize.target(width:w,height:h,requested:limit)!;precondition(s.width==ew && s.height==eh)}
check(1290,1290,96,96,96)
check(1290,1290,360,360,360)
check(3000,2000,720,720,480)
check(2000,3000,720,480,720)
check(32,24,96,32,24)
check(3000,2000,10000,720,480)
check(1290,1290,.nan,360,360)
precondition(StatsArtworkPixelSize.target(width:0,height:100,requested:96)==nil)
precondition(StatsArtworkPixelSize.target(width:.infinity,height:100,requested:96)==nil)
print("PASS pixel bounds")
`);execFileSync('swiftc',[file,'-o',binary]);assert.match(execFileSync(binary,{encoding:'utf8'}),/PASS/);
 }finally{rmSync(folder,{recursive:true,force:true})}
});
test('native JPEG transport uses scale-one bounded raster with orientation-aware drawing and scoped temporary images',()=>{
 const body=source.slice(source.indexOf('    func artworkData('),source.indexOf('    func play(',source.indexOf('    func artworkData(')));
 assert.match(body,/autoreleasepool/);assert.match(body,/format\.scale = 1/);assert.match(body,/UIGraphicsImageRenderer\(size: target/);assert.match(body,/image\.draw\(in: rect\)/);assert.match(body,/output\.jpegData/);
});
