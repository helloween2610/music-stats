import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
test('reminders stay available for Play but are hidden from notification rows and badge',async()=>{
 const source=readFileSync('src/lib/notifications.ts','utf8');
 const code=(await transform(source.slice(source.indexOf('let displaySource:')).replace('export function','function'),{loader:'ts'})).code;
 const rows=['artist_overdue','artist_forgotten','song_top_10'].map((type,id)=>({type,id,read_at:null}));
 const feed={rows,unread:3};
 const read=new Function('feed',code+';return notificationDisplaySnapshot;')(feed);
 assert.deepEqual(read().rows,[rows[2]]);assert.equal(read().unread,1);
 assert.equal(feed.rows.length,3);assert.equal(feed.unread,3);
 assert.equal(read(),read(),'stable snapshot avoids subscription rerender loops');
 const play=readFileSync('src/components/random-favorite-play.tsx','utf8');
 assert.match(play,/loadCurrentOverdueArtists\(getSavedData,vnToday\(\)\)/);
});
