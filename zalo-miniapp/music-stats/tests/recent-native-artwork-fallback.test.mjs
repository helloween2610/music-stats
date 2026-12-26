import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const [main,vm]=await Promise.all([
  readFile('src/screens/main.tsx','utf8'),
  readFile('src/vm.ts','utf8'),
]);

test('recent library rows inherit their Apple persistent ID for native artwork fallback',()=>{
  assert.match(vm,/const recentMetadataById = new Map/);
  assert.match(vm,/metadata\?\.apple_pid\|\|metadata\?\.applePid\|\|metadata\?\.persistentId/);
  assert.match(vm,/applePid, apple_pid:applePid, persistentId:applePid/);
});

test('song rows reuse native artwork when the cached server image is absent',()=>{
  assert.match(main,/const nativeArtworkId=String\(r\.applePid\|\|r\.apple_pid\|\|r\.persistentId/);
  assert.match(main,/<NativeArtworkThumb[^>]*img=\{r.img\}[^>]*nativeId=\{nativeArtworkId\}/);
});
