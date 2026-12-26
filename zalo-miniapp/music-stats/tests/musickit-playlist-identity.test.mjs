import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('MusicKit signed and unsigned decimal identities retain all 64 bits and reject non-identities',()=>{
 const source=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 const helper=source.slice(source.indexOf('private enum StatsMusicKitIdentity'),source.indexOf('// The bridge size parameter')).replace('private enum','enum');
 const dir=mkdtempSync(join(tmpdir(),'stats-musickit-'));
 try {
  writeFileSync(join(dir,'main.swift'),`import Foundation
${helper}
precondition(StatsMusicKitIdentity.persistentID("-6464404622382237368") == 11982339451327314248)
precondition(StatsMusicKitIdentity.persistentID("18446744073709551615") == UInt64.max)
precondition(StatsMusicKitIdentity.persistentID("29231118") == 29231118)
for bad in ["", "0", "-0", "p.rXAqqGasMEr5LWO", "i.WmYrBRBS6OABY25", "0x123", "1.5", "18446744073709551616", "-9223372036854775809"] {
 precondition(StatsMusicKitIdentity.persistentID(bad) == nil)
}
print("PASS")`);
  execFileSync('xcrun',['swiftc',join(dir,'main.swift'),'-o',join(dir,'test')]);
  assert.match(execFileSync(join(dir,'test'),{encoding:'utf8'}),/PASS/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
