import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [plugin, server, app] = await Promise.all([
  readFile('ios/App/App/AppBridgeViewController.swift', 'utf8'),
  readFile('ios/App/App/LocalMusicServer.swift', 'utf8'),
  readFile('src/app.ts', 'utf8'),
]);

test('non-roster SQLite bridge work runs on a serial background queue and resolves once on main', () => {
  assert.match(plugin, /private let localStatsQueue = DispatchQueue\([\s\S]*label: "com\.minlab\.musicstats\.local-stats\.bridge"/);
  assert.match(plugin, /if path == "\/local-stats", !action\.hasPrefix\("playlist-roster-"\), !asynchronousLocalAction \{[\s\S]*localStatsQueue\.async \{ \[self\] in[\s\S]*LocalMusicServer\.localStatsResponse\(query: query\)[\s\S]*DispatchQueue\.main\.async \{[\s\S]*self\.finish\(/);
  assert.doesNotMatch(plugin, /localStatsQueue\.async \{ \[weak self\]/);
});

test('iOS foreground lifecycle does not queue every hidden page ahead of Home', () => {
  assert.doesNotMatch(app, /prepareOfflinePages/);
  assert.match(app, /window\.addEventListener\('online',\(\)=>\{rosterStartup\.online\(\);\}\)/);
  assert.match(app, /else rosterStartup\.resume\(\)/);
});

test('the native worker is nonisolated and media plus mutable roster operations stay on MainActor', () => {
  assert.match(server, /extension LocalMusicServer \{\s+nonisolated static func localStatsResponse/);
  assert.match(server, /case "\/local-stats":\s+let action[\s\S]*if !action\.hasPrefix\("playlist-roster-"\) \{\s+return Self\.localStatsResponse/);
  const worker = server.slice(server.indexOf('extension LocalMusicServer {'));
  assert.doesNotMatch(worker, /PebbleMusicBridge|playlistRosterStore|playlist-roster-/);
  for (const action of ['summary', 'daily', 'recent', 'overview', 'song-detail', 'artists-week', 'snapshot-begin', 'snapshot-finalize', 'delta', 'readiness']) {
    assert.match(worker, new RegExp(`"${action}"`), `missing ${action} from background worker`);
  }
  for (const action of ['playlist-roster-read', 'playlist-roster-write-begin', 'playlist-roster-write-chunk', 'playlist-roster-write-commit', 'playlist-roster-write-abort']) {
    assert.match(server.slice(server.indexOf('case "/local-stats":'), server.indexOf('case "/widget-playlists":')), new RegExp(`"${action}"`));
  }
});

test('network command drains bypass synchronous SQLite dispatch',()=>{
 assert.match(plugin,/let asynchronousLocalAction = action == "playlist-preference-command-sync" \|\| action == "bonus-command-sync"/);
 assert.match(plugin,/await handler.response\(path: path, query: query\)/);
});
