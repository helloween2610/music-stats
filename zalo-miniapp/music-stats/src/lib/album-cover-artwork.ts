// User-approved alternative sleeves. Match both artist and album, never song title.
const covers:Record<string,string>={
  'aephanemer\u001fprokopton':'aephanemer-prokopton-mac-v1.jpg',
  'aephanemer\u001fmemento mori':'aephanemer-memento-mori-v1.jpg',
  'aephanemer\u001fa dream of wilderness':'aephanemer-a-dream-of-wilderness-v1.jpg',
  'aephanemer\u001futopie':'aephanemer-utopie-v1.jpg',
  'in flames\u001fthe jester race':'in-flames-the-jester-race-v1.jpg',
  'atavistia\u001fold gods awaken':'atavistia-old-gods-awaken-v1.jpg',
};
export function fixedAlbumCover(artist?:string,title?:string):string {
  const normalize=(value:string)=>value.normalize('NFC').trim().toLocaleLowerCase('en');
  const file=covers[normalize(artist||'')+'\u001f'+normalize(title||'')];
  return file?'/album-covers/'+file:'';
}
