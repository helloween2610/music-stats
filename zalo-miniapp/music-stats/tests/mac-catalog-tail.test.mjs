import test from 'node:test';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('catalog append verifies exact identity, unchanged prefix and exactly one tail insertion',()=>{
 const source=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
 const start=source.indexOf('enum CatalogQueueTailEvidence');
 const end=source.indexOf('// Catalogue insertion',start);
 const dir=mkdtempSync(join(tmpdir(),'catalog-tail-'));
 try {
  const path=join(dir,'test.swift');
  writeFileSync(path,source.slice(start,end)+readFileSync('tests/mac-catalog-tail-fixture.swift','utf8'));
  execFileSync('swift',[path],{stdio:'pipe'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('mixed queue display parses catalog metadata without requiring a library identity',()=>{
 const source=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
 const start=source.indexOf('enum MusicQueueDisplayEvidence');
 const end=source.indexOf('enum CatalogQueueTailEvidence',start);
 const dir=mkdtempSync(join(tmpdir(),'queue-display-'));
 try {
  const path=join(dir,'test.swift');
  writeFileSync(path,'import Foundation\n'+source.slice(start,end)+`
let row = ["Song", "Artist — Album", "7:17"]
let parsed = MusicQueueDisplayEvidence.parse(row)!
precondition(parsed.title == "Song" && parsed.artist == "Artist" && parsed.album == "Album" && parsed.duration == 437)
precondition(MusicQueueDisplayEvidence.parse(["Song", "Artist", "7:17"]) == nil)
precondition(MusicQueueDisplayEvidence.parse(["Song", "Artist — Album", "7:99"]) == nil)
precondition(MusicQueueDisplayEvidence.parse(["Song", "Artist — Album", "bad"]) == nil)
precondition(MusicQueueDisplayEvidence.parse(["Manually Added"]) == nil)
`);
  execFileSync('swift',[path],{stdio:'pipe'});
 } finally {rmSync(dir,{recursive:true,force:true});}
});
