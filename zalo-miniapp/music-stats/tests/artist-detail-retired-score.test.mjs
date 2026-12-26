import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');
test('artist detail no longer invokes score computation on native or server',()=>{
 const native=read('ios/App/App/CloudPlayStore.swift').split('func localArtistDetail(')[1].split('func localAllTime(')[0];
 const server=read('../../server/src/artists.ts').split('export async function artistDetail(')[1];
 assert.doesNotMatch(native,/localArtistPoints|result\["points"\]/);
 assert.doesNotMatch(server,/artistPointsMemo|points: p/);
 assert.match(read('ios/App/App/CloudPlayStore.swift'),/func localArtistPointsResponse/);
});
test('retired card and preference cannot reappear from cached artist detail',()=>{
 assert.doesNotMatch(read('src/screens/detail.tsx'),/a\.hasPts|a\.ptsRank|a\.parts/);
 assert.doesNotMatch(read('src/vm.ts'),/A\.points|hasPts:/);
 assert.doesNotMatch(read('src/lib/interface-preferences.ts'),/label: 'Điểm nghệ sĩ'/);
});
