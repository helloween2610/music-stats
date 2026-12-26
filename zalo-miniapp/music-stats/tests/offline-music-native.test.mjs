import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

test('native Music opener checks local membership and connectivity without changing playback',()=>{
  const source=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
  const start=source.indexOf('    func openLibraryMusic(');
  const method=source.slice(start,source.indexOf('    func resolvedLibraryTrackPersistentID(',start));
  assert.doesNotMatch(method,/player\.|managedQueue|\.play\(|setQueue|recordRecent/);
  const dir=mkdtempSync(join(tmpdir(),'offline-music-'));
  try{
    writeFileSync(join(dir,'main.swift'),`
import Foundation
class MPMediaLibrary { enum Status {case authorized, denied}; static var status=Status.authorized; static func authorizationStatus()->Status{status} }
class UIApplication {
 static let shared=UIApplication(); var urls=[String](); var result=true
 func open(_ url:URL,options:[String:String],completionHandler:(Bool)->Void){urls.append(url.absoluteString);completionHandler(result)}
}
class Fixture {
 var nativePlayerOnline=true; var member=true
 func resolvedLibraryTrackPersistentID(persistentID:String?,artist:String?,title:String?,album:String?)->String?{member ? "AA" : nil}
 ${method}
}
let f=Fixture()
func check(_ offlineOnly:Bool) async -> Bool {await f.openLibraryMusic(persistentID:"AA",artist:"In Flames",title:"Jotun",album:"Whoracle",offlineOnly:offlineOnly)}
precondition(await check(true)==false)
f.nativePlayerOnline=false
precondition(await check(true)==true)
precondition(UIApplication.shared.urls==["music://"])
f.member=false
precondition(await check(false)==false)
f.member=true;MPMediaLibrary.status = .denied
precondition(await check(false)==false)
MPMediaLibrary.status = .authorized;f.nativePlayerOnline=true
precondition(await check(false)==true)
UIApplication.shared.result=false
precondition(await check(false)==false)
print("offline-open-ok")
`.replaceAll('precondition(await check(true)==false)','let a = await check(true); precondition(a==false)')
 .replace('precondition(await check(true)==true)','let b = await check(true); precondition(b==true)')
 .replace('precondition(await check(false)==false)','let c = await check(false); precondition(c==false)')
 .replace('precondition(await check(false)==false)','let d = await check(false); precondition(d==false)')
 .replace('precondition(await check(false)==true)','let e = await check(false); precondition(e==true)')
 .replace('precondition(await check(false)==false)','let g = await check(false); precondition(g==false)'));
    execFileSync('swiftc',[join(dir,'main.swift'),'-o',join(dir,'check')],{timeout:60000});
    assert.match(execFileSync(join(dir,'check'),{encoding:'utf8',timeout:10000}),/offline-open-ok/);
  }finally{rmSync(dir,{recursive:true,force:true});}
  const plugin=readFileSync('ios/App/App/AppBridgeViewController.swift','utf8');
  assert.match(plugin,/"\/open-library-music"/);
});
