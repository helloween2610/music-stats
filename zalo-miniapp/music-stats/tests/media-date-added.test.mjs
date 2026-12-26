import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';

test('date-added bridge tolerates missing metadata and preserves real NSDate evidence', () => {
  const source = readFileSync('ios/App/App/PebbleMusicBridge.swift', 'utf8');
  const helper = source.match(/    nonisolated private static func safeDateAdded[\s\S]*?\n    }/)[0];
  const dir = mkdtempSync(join(tmpdir(), 'stats-date-added-'));
  try {
    writeFileSync(join(dir, 'main.swift'), `import Foundation
let MPMediaItemPropertyDateAdded = "dateAdded"
final class MPMediaItem {
    var raw: Any?
    init(_ raw: Any?) { self.raw = raw }
    var dateAdded: Date { fatalError("unsafe nonnull getter must never be called") }
    func value(forProperty key: String) -> Any? {
        precondition(key == MPMediaItemPropertyDateAdded)
        return raw
    }
}
enum Harness {
${helper.replace('private static', 'static')}
}
precondition(Harness.safeDateAdded(nil) == nil)
let song = MPMediaItem(nil)
precondition(Harness.safeDateAdded(song) == nil)
song.raw = NSNull()
precondition(Harness.safeDateAdded(song) == nil)
song.raw = "invalid date"
precondition(Harness.safeDateAdded(song) == nil)
let evidence = NSDate(timeIntervalSince1970: 1234567890)
song.raw = evidence
precondition(Harness.safeDateAdded(song) == evidence as Date)
song.raw = nil
precondition(Harness.safeDateAdded(song) == nil)
print("PASS")
`);
    execFileSync('xcrun', ['swiftc', join(dir, 'main.swift'), '-o', join(dir, 'check')]);
    assert.match(execFileSync(join(dir, 'check'), {encoding: 'utf8'}), /PASS/);
    assert.doesNotMatch(source, /\b(?:item|libraryItem)\??\.dateAdded/);
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
