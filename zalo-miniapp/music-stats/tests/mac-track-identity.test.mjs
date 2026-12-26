import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('Mac resolves exact artist/album and refuses unrelated or ambiguous Intro tracks',()=>{
 const source=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
 const method=source.slice(source.indexOf('    func item(id rawID:'),source.indexOf('    func playlist(id rawID:'));
 const dir=mkdtempSync(join(tmpdir(),'stats-track-'));
 const fixture=`import Foundation
struct Artist { let name:String }
struct Album { let title:String?; let albumArtist:String? }
struct ITLibMediaItem { let persistentID:String; let title:String; let artist:Artist?; let album:Album }
struct Library { let allMediaItems:[ITLibMediaItem] }
func normalizedText(_ s:String)->String {s.lowercased()}
func persistentID(_ id:String)->String {id}
func persistentIDMatches(_ id:String,raw:String)->Bool {!raw.isEmpty && id==raw}
func albumTitleMatches(_ s:String,wanted:String,artist:String,resolver:Int)->Bool {s==wanted}
struct CloudPlayStore {static let shared=CloudPlayStore();func localAlbumGroupResolver()->Int{0}}
struct Lookup {let items:[ITLibMediaItem];func loadedLibrary() throws -> Library {Library(allMediaItems:items)}
${method}
}
let winter=ITLibMediaItem(persistentID:"winter",title:"Intro",artist:Artist(name:"Wintersun"),album:Album(title:"Wintersun",albumArtist:"Wintersun"))
let live=ITLibMediaItem(persistentID:"live",title:"Intro",artist:Artist(name:"Visions of Atlantis"),album:Album(title:"Live",albumArtist:"Visions of Atlantis"))
let a=Lookup(items:[winter])
precondition(try a.item(id:"",artist:"Visions of Atlantis",title:"Intro",album:"Live") == nil)
precondition(try a.item(id:"winter",artist:"Visions of Atlantis",title:"Intro",album:"Live") == nil)
let b=Lookup(items:[winter,live])
precondition(try b.item(id:"",artist:"Visions of Atlantis",title:"Intro",album:"Live")?.persistentID == "live")
precondition(try b.item(id:"",artist:"Visions of Atlantis",title:"Intro",album:"Other") == nil)
precondition(try b.item(id:"",title:"Intro") == nil)
precondition(try b.item(id:"winter")?.persistentID == "winter")
print("PASS")`;
 // precondition's autoclosure is nonthrowing; evaluate throwing lookups first.
 let n=0;const swift=fixture.replace(/precondition\(try (.*)\)/g,(_m,expr)=>`let check${n} = try ${expr}\nprecondition(check${n++})`);
 try {const path=join(dir,'test.swift');writeFileSync(path,swift);assert.match(execFileSync('swift',[path],{encoding:'utf8'}),/PASS/);}finally{rmSync(dir,{recursive:true,force:true});}
});
