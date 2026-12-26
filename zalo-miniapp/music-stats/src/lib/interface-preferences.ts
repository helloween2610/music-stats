export type InterfaceVersion = 2 | 3;
export type InterfaceDensity = 'compact' | 'standard' | 'relaxed';
export type TodaySectionId = 'overview' | 'artists' | 'playlists' | 'albums' | 'topSongs' | 'recent';
export type OverviewSectionId = 'summary' | 'charts' | 'artists' | 'albums' | 'songs' | 'playlists' | 'genres';
export type PlaylistDetailSectionId = 'header' | 'tracks' | 'info';
export type AlbumDetailSectionId = 'header' | 'tracks' | 'info' | 'similar';
export type ArtistDetailSectionId = 'header' | 'songs' | 'albums';
export type NowPlayingSectionId = 'systemHistory' | 'playlistHistory' | 'current' | 'queue';
export type NavigationSectionId = 'today' | 'trend' | 'overview' | 'releases' | 'playlists' | 'settings';
export type ListItemKind = 'song' | 'album' | 'artist' | 'playlist';
export type SongListVariantId = '1' | '2' | '3' | '4' | '5';
export type AlbumListVariantId = 'standard' | 'ranking';
export type AlbumMetadataRows = ListMetadataKey[][];
export type SongMetadataZone = 'row1' | 'row2' | 'row3' | 'right';
export type SongMetadataZones = Record<SongMetadataZone,ListMetadataKey[]>;
export type ListMetadataKey = 'title' | 'rankingStatus' | 'index' | 'trackNumber' | 'duration' | 'artist' | 'album' | 'year' | 'plays' | 'listening' | 'rank' | 'rankHistory' | 'lastPlayed' | 'added' | 'rankChange' | 'score' | 'recency' | 'tracks' | 'other';
export type ListDisplayPreference = {
  metadata: ListMetadataKey[];
  maxMetadataLines: number;
  titleSize: number;
  metadataSize: number;
  rowHeight: number;
  rowGap: number;
};
export type SectionDisplayMode = 'default' | 'compact' | 'comfortable';
export type SectionSortMode = 'default' | 'title' | 'plays' | 'recent';
export type SectionDisplayOverride = Partial<ListDisplayPreference> & {
  count?: number;
  display?: SectionDisplayMode;
  sort?: SectionSortMode;
  songVariant?: SongListVariantId;
  albumVariant?: AlbumListVariantId;
  albumRows?: AlbumMetadataRows;
  songZones?: SongMetadataZones;
};

export type TodaySectionPreference = {
  id: TodaySectionId;
  label: string;
  visible: boolean;
};
export type OverviewSectionPreference = { id: OverviewSectionId; label: string; visible: boolean };
export type DetailSectionPreference<T extends string> = { id: T; label: string; visible: boolean };
export type InterfaceLimitKey = 'todayTopSongs' | 'todayRecent' | 'overviewArtists' | 'overviewAlbums' | 'overviewSongs' | 'overviewPlaylists' | 'overviewGenres';

export type InterfacePreferences = {
  version: InterfaceVersion;
  density: InterfaceDensity;
  today: TodaySectionPreference[];
  overview: OverviewSectionPreference[];
  details: {
    playlist: DetailSectionPreference<PlaylistDetailSectionId>[];
    album: DetailSectionPreference<AlbumDetailSectionId>[];
    artist: DetailSectionPreference<ArtistDetailSectionId>[];
  };
  nowPlaying: DetailSectionPreference<NowPlayingSectionId>[];
  nowPlayingVariants: Record<NowPlayingSectionId,SongListVariantId>;
  navigation: DetailSectionPreference<NavigationSectionId>[];
  listDefaults: Record<ListItemKind, ListDisplayPreference>;
  albumVariantSchema: number;
  albumVariants: Record<AlbumListVariantId, ListDisplayPreference>;
  songVariantSchema: number;
  songVariants: Record<SongListVariantId, ListDisplayPreference>;
  songVariantZones: Record<SongListVariantId,SongMetadataZones>;
  sectionOverrides: Record<string, SectionDisplayOverride>;
  limits: Record<InterfaceLimitKey, number>;
};

export const DEFAULT_TODAY_SECTIONS: TodaySectionPreference[] = [
  { id: 'overview', label: 'Tổng quan tuần', visible: true },
  { id: 'artists', label: 'Top nghệ sĩ tuần này', visible: true },
  { id: 'playlists', label: 'Loved playlist', visible: true },
  { id: 'albums', label: 'Best album', visible: true },
  { id: 'topSongs', label: 'Top bài hát', visible: true },
  { id: 'recent', label: 'Vừa nghe', visible: true },
];
export const DEFAULT_OVERVIEW_SECTIONS: OverviewSectionPreference[] = [
  { id: 'summary', label: 'Tổng kết', visible: true },
  { id: 'charts', label: 'Biểu đồ thời gian', visible: true },
  { id: 'artists', label: 'Top nghệ sĩ', visible: true },
  { id: 'albums', label: 'Top album', visible: true },
  { id: 'songs', label: 'Top bài hát', visible: true },
  { id: 'playlists', label: 'Top playlist', visible: true },
  { id: 'genres', label: 'Top thể loại', visible: true },
];
export const DEFAULT_DETAIL_SECTIONS = {
  playlist: [
    { id: 'header', label: 'Thông tin playlist', visible: true },
    { id: 'tracks', label: 'Danh sách bài hát', visible: true },
    { id: 'info', label: 'Chi tiết playlist', visible: true },
  ] as DetailSectionPreference<PlaylistDetailSectionId>[],
  album: [
    { id: 'header', label: 'Thông tin album', visible: true },
    { id: 'tracks', label: 'Danh sách bài hát', visible: true },
    { id: 'info', label: 'Chi tiết album', visible: true },
    { id: 'similar', label: 'Album tương tự', visible: true },
  ] as DetailSectionPreference<AlbumDetailSectionId>[],
  artist: [
    { id: 'header', label: 'Thông tin nghệ sĩ', visible: true },
    { id: 'songs', label: 'Bài hát', visible: true },
    { id: 'albums', label: 'Album', visible: true },
  ] as DetailSectionPreference<ArtistDetailSectionId>[],
};
export const DEFAULT_INTERFACE_LIMITS: Record<InterfaceLimitKey, number> = {
  todayTopSongs: 0, todayRecent: 0, overviewArtists: 0, overviewAlbums: 0,
  overviewSongs: 0, overviewPlaylists: 0, overviewGenres: 0,
};
export const DEFAULT_NOW_PLAYING_SECTIONS: DetailSectionPreference<NowPlayingSectionId>[] = [
  { id: 'systemHistory', label: 'Lịch sử hệ thống', visible: true },
  { id: 'playlistHistory', label: 'Lịch sử danh sách phát', visible: true },
  { id: 'current', label: 'Bài đang phát', visible: true },
  { id: 'queue', label: 'Đang phát tiếp', visible: true },
];
export const DEFAULT_NOW_PLAYING_VARIANTS:Record<NowPlayingSectionId,SongListVariantId>={systemHistory:'1',playlistHistory:'1',current:'1',queue:'1'};
export const DEFAULT_NAVIGATION_SECTIONS: DetailSectionPreference<NavigationSectionId>[] = [
  { id: 'today', label: 'Hôm nay', visible: true },
  { id: 'trend', label: 'Diễn biến', visible: true },
  { id: 'overview', label: 'Thống kê', visible: true },
  { id: 'releases', label: 'Phát hành', visible: true },
  { id: 'playlists', label: 'Playlist', visible: true },
  { id: 'settings', label: 'Cài đặt', visible: true },
];
export const LIST_METADATA_OPTIONS: Record<ListItemKind, Array<{ id: ListMetadataKey; label: string }>> = {
  song: [
    { id: 'title', label: 'Tên bài hát' }, { id: 'rankingStatus', label: 'No rating / Stop / Nghe kèm' }, { id: 'index', label: 'Số thứ tự' }, { id: 'trackNumber', label: 'Track number' }, { id: 'duration', label: 'Thời lượng' }, { id: 'artist', label: 'Nghệ sĩ' }, { id: 'album', label: 'Album' },
    { id: 'year', label: 'Năm' }, { id: 'added', label: 'Ngày thêm vào thư viện' }, { id: 'lastPlayed', label: 'Lần nghe cuối' },
    { id: 'plays', label: 'Lượt nghe' }, { id: 'listening', label: 'Giờ nghe' }, { id: 'rank', label: 'Hạng' }, {id:'rankHistory',label:'Line lịch sử hạng'},
    { id: 'rankChange', label: 'Biến động hạng' }, { id: 'other', label: 'Metadata khác' },
  ],
  album: [
    { id: 'index', label: 'Số thứ tự' }, { id: 'title', label: 'Tên album' }, { id: 'artist', label: 'Nghệ sĩ' }, { id: 'tracks', label: 'Số track' }, { id: 'year', label: 'Năm' }, { id: 'plays', label: 'Lượt nghe' },
    { id: 'listening', label: 'Giờ nghe' }, { id: 'rank', label: 'Hạng' }, { id: 'lastPlayed', label: 'Lần nghe cuối' },
    { id: 'added', label: 'Ngày thêm vào thư viện' }, { id: 'rankChange', label: 'Biến động hạng' }, { id: 'other', label: 'Metadata khác' },
  ],
  artist: [
    { id: 'plays', label: 'Lượt nghe' }, { id: 'listening', label: 'Giờ nghe' }, { id: 'rank', label: 'Hạng' },
    { id: 'lastPlayed', label: 'Lần nghe cuối' }, { id: 'added', label: 'Ngày thêm vào thư viện' },
    { id: 'rankChange', label: 'Biến động hạng' }, { id: 'tracks', label: 'Số bài' }, { id: 'other', label: 'Metadata khác' },
  ],
  playlist: [
    { id: 'score', label: 'Điểm' }, { id: 'recency', label: 'Recency' }, { id: 'tracks', label: 'Số bài' },
    { id: 'plays', label: 'Lượt nghe' }, { id: 'listening', label: 'Giờ nghe' }, { id: 'rank', label: 'Hạng' },
    { id: 'lastPlayed', label: 'Lần nghe cuối' }, { id: 'rankChange', label: 'Biến động hạng' }, { id: 'other', label: 'Metadata khác' },
  ],
};
const defaultListPreference = (kind: ListItemKind): ListDisplayPreference => ({
  metadata: LIST_METADATA_OPTIONS[kind].map(item => item.id),
  maxMetadataLines: kind === 'playlist' ? 2 : 1,
  titleSize: kind === 'playlist' ? 14 : 14,
  metadataSize: 10,
  rowHeight: kind === 'song' ? 54 : kind === 'playlist' ? 78 : 0,
  rowGap: kind === 'song' ? 0 : 8,
});
export const DEFAULT_LIST_DISPLAY: Record<ListItemKind, ListDisplayPreference> = {
  song: defaultListPreference('song'), album: defaultListPreference('album'), artist: defaultListPreference('artist'), playlist: defaultListPreference('playlist'),
};
export const ALBUM_LIST_VARIANTS: Array<{id:AlbumListVariantId;name:string;usage:string}> = [
  {id:'standard',name:'Album chuẩn',usage:'Album trong thư viện, nghệ sĩ và các section album thông thường'},
  {id:'ranking',name:'Album Rank',usage:'Top album theo kỳ và bảng xếp hạng album'},
];
const albumVariantDefault=(id:AlbumListVariantId):ListDisplayPreference=>({
  ...DEFAULT_LIST_DISPLAY.album,
  metadata:id==='standard'
    ? ['index','title','tracks','year','added','lastPlayed']
    : ['index','title','tracks','artist','year','added','listening','plays'],
  maxMetadataLines:id==='ranking'?2:1,
});
export const DEFAULT_ALBUM_LIST_VARIANTS:Record<AlbumListVariantId,ListDisplayPreference>={
  standard:albumVariantDefault('standard'),
  ranking:albumVariantDefault('ranking'),
};
export const albumMetadataRows=(variant:AlbumListVariantId,metadata:ListMetadataKey[]):AlbumMetadataRows=>{
  const titleKeys=new Set<ListMetadataKey>(['index','title']);
  const metricKeys=new Set<ListMetadataKey>(['listening','plays']);
  return variant==='ranking'
    ? [metadata.filter(key=>titleKeys.has(key)),metadata.filter(key=>!titleKeys.has(key)&&!metricKeys.has(key)),metadata.filter(key=>metricKeys.has(key))]
    : [metadata.filter(key=>titleKeys.has(key)),metadata.filter(key=>!titleKeys.has(key))];
};
export const SONG_LIST_VARIANTS: Array<{id:SongListVariantId;name:string;usage:string}> = [
  {id:'1',name:'Standard',usage:'Playlist và danh sách bài hát chuẩn'},
  {id:'2',name:'Artist',usage:'Danh sách bài hát trong nghệ sĩ'},
  {id:'3',name:'Top',usage:'Top bài hát theo kỳ'},
  {id:'4',name:'Ranking',usage:'Top 100 và danh sách xếp hạng'},
  {id:'5',name:'Album',usage:'Danh sách bài hát trong chi tiết album'},
];
export const DEFAULT_SECTION_SONG_VARIANTS:Record<string,SongListVariantId>={
  'today.topSongs':'3','today.recent':'1','overview.songs':'3',
  'details.playlist.tracks':'1','details.album.tracks':'5','details.artist.songs':'2',
  'standalone.recent':'1','rankings.periodTop':'3','rankings.top100':'4',
};
export const SONG_VARIANT_METADATA:Record<SongListVariantId,ListMetadataKey[]>={
  '1':['title','duration','rankingStatus','artist','year','added','lastPlayed'],
  '2':['title','duration','rankingStatus','trackNumber','album','year','added','lastPlayed'],
  '3':['title','duration','rankingStatus','artist','year','added','lastPlayed','plays','listening'],
  '4':['artist','title','duration','rankingStatus','album','year','added','lastPlayed','plays','listening','rankHistory'],
  '5':['index','title','duration','rankingStatus','lastPlayed'],
};
export const SONG_VARIANT_DEFAULT_ZONES:Record<SongListVariantId,SongMetadataZones>={
  '1':{row1:['title','duration','rankingStatus'],row2:['artist','year','added'],row3:[],right:['lastPlayed']},
  '2':{row1:['title','duration','rankingStatus'],row2:['trackNumber','album','year','added'],row3:[],right:['lastPlayed']},
  '3':{row1:['title','duration','rankingStatus'],row2:['artist','year','added','lastPlayed'],row3:[],right:['plays','listening']},
  '4':{row1:['artist'],row2:['title','duration','rankingStatus'],row3:['album','year','added','lastPlayed'],right:['plays','listening','rankHistory']},
  '5':{row1:['index','title','duration','rankingStatus'],row2:[],row3:[],right:['lastPlayed']},
};
export const defaultSongMetadataZone=(variant:SongListVariantId,key:ListMetadataKey):SongMetadataZone=>{
  for(const zone of ['row1','row2','row3','right'] as SongMetadataZone[])if(SONG_VARIANT_DEFAULT_ZONES[variant][zone].includes(key))return zone;
  return key==='plays'||key==='listening'||key==='rankHistory'?'right':'row2';
};
const songVariantDefault=(id:SongListVariantId):ListDisplayPreference=>({
  ...DEFAULT_LIST_DISPLAY.song,
  metadata:[...SONG_VARIANT_METADATA[id]],
  rowHeight:id==='4'?55:48,
});
export const DEFAULT_SONG_LIST_VARIANTS:Record<SongListVariantId,ListDisplayPreference>={
  '1':songVariantDefault('1'),'2':songVariantDefault('2'),'3':songVariantDefault('3'),'4':songVariantDefault('4'),'5':songVariantDefault('5'),
};

export const DEFAULT_INTERFACE_PREFERENCES: InterfacePreferences = {
  version: 3,
  density: 'compact',
  today: DEFAULT_TODAY_SECTIONS,
  overview: DEFAULT_OVERVIEW_SECTIONS,
  details: DEFAULT_DETAIL_SECTIONS,
  nowPlaying: DEFAULT_NOW_PLAYING_SECTIONS,
  nowPlayingVariants:DEFAULT_NOW_PLAYING_VARIANTS,
  navigation: DEFAULT_NAVIGATION_SECTIONS,
  listDefaults: DEFAULT_LIST_DISPLAY,
  albumVariantSchema: 4,
  albumVariants: DEFAULT_ALBUM_LIST_VARIANTS,
  songVariantSchema: 12,
  songVariants: DEFAULT_SONG_LIST_VARIANTS,
  songVariantZones: SONG_VARIANT_DEFAULT_ZONES,
  sectionOverrides: {},
  limits: DEFAULT_INTERFACE_LIMITS,
};

const KEY = 'music-stats:interface-preferences:v1';
const listeners = new Set<() => void>();
const sectionIds = new Set<TodaySectionId>(DEFAULT_TODAY_SECTIONS.map(section => section.id));
const overviewSectionIds = new Set<OverviewSectionId>(DEFAULT_OVERVIEW_SECTIONS.map(section => section.id));
const playlistDetailSectionIds = new Set<PlaylistDetailSectionId>(DEFAULT_DETAIL_SECTIONS.playlist.map(section => section.id));
const albumDetailSectionIds = new Set<AlbumDetailSectionId>(DEFAULT_DETAIL_SECTIONS.album.map(section => section.id));
const artistDetailSectionIds = new Set<ArtistDetailSectionId>(DEFAULT_DETAIL_SECTIONS.artist.map(section => section.id));
const nowPlayingSectionIds = new Set<NowPlayingSectionId>(DEFAULT_NOW_PLAYING_SECTIONS.map(section => section.id));
const navigationSectionIds = new Set<NavigationSectionId>(DEFAULT_NAVIGATION_SECTIONS.map(section => section.id));

function normalizeSections<T extends string>(value: unknown, defaults: Array<{id:T;label:string;visible:boolean}>, ids: Set<T>) {
  const seen = new Set<T>();
  const result: Array<{id:T;label:string;visible:boolean}> = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as {id?:T;label?:string;visible?:boolean};
      if (!candidate.id || !ids.has(candidate.id) || seen.has(candidate.id)) continue;
      const fallback = defaults.find(section => section.id === candidate.id)!;
      result.push({
        id: candidate.id,
        label: typeof candidate.label === 'string' && candidate.label.trim() ? candidate.label.trim().slice(0, 48) : fallback.label,
        visible: candidate.visible !== false,
      });
      seen.add(candidate.id);
    }
  }
  for (const fallback of defaults) if (!seen.has(fallback.id)) result.push({ ...fallback });
  return result;
}

function normalize(value: unknown): InterfacePreferences {
  const source = value && typeof value === 'object' ? value as Partial<InterfacePreferences> : {};
  const today = normalizeSections(source.today, DEFAULT_TODAY_SECTIONS, sectionIds) as TodaySectionPreference[];
  const overview = normalizeSections(source.overview, DEFAULT_OVERVIEW_SECTIONS, overviewSectionIds) as OverviewSectionPreference[];
  const sourceDetails = source.details && typeof source.details === 'object' ? source.details : {} as Partial<InterfacePreferences['details']>;
  const artistDetailSource=Array.isArray(sourceDetails.artist)?sourceDetails.artist.flatMap(section=>String(section?.id)==='content'
    ? [{...section,id:'songs',label:section.label==='Bài hát và album'?'Bài hát':section.label},{...section,id:'albums',label:'Album'}]
    : [section]):sourceDetails.artist;
  const details = {
    playlist: normalizeSections(sourceDetails.playlist, DEFAULT_DETAIL_SECTIONS.playlist, playlistDetailSectionIds) as DetailSectionPreference<PlaylistDetailSectionId>[],
    album: normalizeSections(sourceDetails.album, DEFAULT_DETAIL_SECTIONS.album, albumDetailSectionIds) as DetailSectionPreference<AlbumDetailSectionId>[],
    artist: normalizeSections(artistDetailSource, DEFAULT_DETAIL_SECTIONS.artist, artistDetailSectionIds) as DetailSectionPreference<ArtistDetailSectionId>[],
  };
  const nowPlaying = normalizeSections(source.nowPlaying, DEFAULT_NOW_PLAYING_SECTIONS, nowPlayingSectionIds) as DetailSectionPreference<NowPlayingSectionId>[];
  const sourceNowPlayingVariants=source.nowPlayingVariants&&typeof source.nowPlayingVariants==='object'?source.nowPlayingVariants as Partial<Record<NowPlayingSectionId,SongListVariantId>>:{};
  const nowPlayingVariants={...DEFAULT_NOW_PLAYING_VARIANTS};
  for(const id of nowPlayingSectionIds){const variant=sourceNowPlayingVariants[id];if(variant==='1'||variant==='2'||variant==='3'||variant==='4'||variant==='5')nowPlayingVariants[id]=variant;}
  const navigation = normalizeSections(source.navigation, DEFAULT_NAVIGATION_SECTIONS, navigationSectionIds) as DetailSectionPreference<NavigationSectionId>[];
  const sourceListDefaults = source.listDefaults && typeof source.listDefaults === 'object' ? source.listDefaults as Partial<Record<ListItemKind, Partial<ListDisplayPreference>>> : {};
  const listDefaults = {} as Record<ListItemKind, ListDisplayPreference>;
  for (const kind of Object.keys(DEFAULT_LIST_DISPLAY) as ListItemKind[]) {
    const fallback = DEFAULT_LIST_DISPLAY[kind];
    const candidate = sourceListDefaults[kind] || {};
    const allowed = new Set(LIST_METADATA_OPTIONS[kind].map(item => item.id));
    const metadata = Array.isArray(candidate.metadata) ? candidate.metadata.filter((id): id is ListMetadataKey => allowed.has(id as ListMetadataKey)) : fallback.metadata;
    const number = (value: unknown, min: number, max: number, fallbackValue: number) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed >= min && parsed <= max ? Math.round(parsed) : fallbackValue;
    };
    listDefaults[kind] = {
      metadata: [...new Set(metadata)],
      maxMetadataLines: number(candidate.maxMetadataLines, 1, 4, fallback.maxMetadataLines),
      titleSize: number(candidate.titleSize, 11, 22, fallback.titleSize),
      metadataSize: number(candidate.metadataSize, 8, 16, fallback.metadataSize),
      rowHeight: number(candidate.rowHeight, 0, 120, fallback.rowHeight),
      rowGap: number(candidate.rowGap, 0, 24, fallback.rowGap),
    };
  }
  const sourceAlbumVariants=source.albumVariants&&typeof source.albumVariants==='object'?source.albumVariants as Partial<Record<AlbumListVariantId,Partial<ListDisplayPreference>>>:{};
  const albumVariants={} as Record<AlbumListVariantId,ListDisplayPreference>;
  for(const {id} of ALBUM_LIST_VARIANTS){
    const fallback=DEFAULT_ALBUM_LIST_VARIANTS[id];
    const legacy=sourceListDefaults.album||{};
    const candidate=sourceAlbumVariants[id]||{
      titleSize:legacy.titleSize,metadataSize:legacy.metadataSize,maxMetadataLines:id==='ranking'?2:legacy.maxMetadataLines,rowHeight:legacy.rowHeight,rowGap:legacy.rowGap,
    };
    const allowed=new Set(LIST_METADATA_OPTIONS.album.map(item=>item.id));
    let metadata=Number(source.albumVariantSchema||0)<1
      ? fallback.metadata
      : Array.isArray(candidate.metadata)?candidate.metadata.filter((key):key is ListMetadataKey=>allowed.has(key as ListMetadataKey)):fallback.metadata;
    if(Number(source.albumVariantSchema||0)<3)metadata=['index','title',...metadata.filter(key=>key!=='index'&&key!=='title')];
    if(id==='ranking'&&Number(source.albumVariantSchema||0)<4&&!metadata.includes('tracks')){
      const artistIndex=metadata.indexOf('artist');
      metadata.splice(artistIndex<0?Math.min(2,metadata.length):artistIndex,0,'tracks');
    }
    const number=(value:unknown,min:number,max:number,fallbackValue:number)=>{const parsed=Number(value);return Number.isFinite(parsed)&&parsed>=min&&parsed<=max?Math.round(parsed):fallbackValue;};
    albumVariants[id]={
      metadata:[...new Set(metadata)],
      maxMetadataLines:Number(source.albumVariantSchema||0)<2?fallback.maxMetadataLines:number(candidate.maxMetadataLines,1,4,fallback.maxMetadataLines),
      titleSize:number(candidate.titleSize,11,22,fallback.titleSize),
      metadataSize:number(candidate.metadataSize,8,16,fallback.metadataSize),
      rowHeight:number(candidate.rowHeight,0,120,fallback.rowHeight),
      rowGap:number(candidate.rowGap,0,24,fallback.rowGap),
    };
  }
  const sourceSongVariants=source.songVariants&&typeof source.songVariants==='object'?source.songVariants as Partial<Record<SongListVariantId,Partial<ListDisplayPreference>>>:{};
  const sourceSongVariantZones=source.songVariantZones&&typeof source.songVariantZones==='object'?source.songVariantZones as Partial<Record<SongListVariantId,Partial<SongMetadataZones>>>:{};
  const songVariants={} as Record<SongListVariantId,ListDisplayPreference>;
  const songVariantZones={} as Record<SongListVariantId,SongMetadataZones>;
  for(const {id} of SONG_LIST_VARIANTS){
    const fallback=DEFAULT_SONG_LIST_VARIANTS[id];
    const legacy=sourceListDefaults.song||{};
    const candidate=sourceSongVariants[id]||{
      titleSize:legacy.titleSize,metadataSize:legacy.metadataSize,maxMetadataLines:legacy.maxMetadataLines,rowGap:legacy.rowGap,
    };
    const allowed=new Set(LIST_METADATA_OPTIONS.song.map(item=>item.id));
    let metadata=Number(source.songVariantSchema||0)<3
      ? [...fallback.metadata]
      : Array.isArray(candidate.metadata)?candidate.metadata.filter((key):key is ListMetadataKey=>allowed.has(key as ListMetadataKey)):fallback.metadata;
    if(Number(source.songVariantSchema||0)<2&&(id==='1'||id==='2')&&!metadata.includes('lastPlayed'))metadata.push('lastPlayed');
    if(Number(source.songVariantSchema||0)<5&&!metadata.includes('title'))metadata.unshift('title');
    const sourceZones=sourceSongVariantZones[id];
    const zones=({row1:[],row2:[],row3:[],right:[]} as SongMetadataZones);
    if(Number(source.songVariantSchema||0)>=4&&sourceZones){
      const seen=new Set<ListMetadataKey>();
      for(const zone of ['row1','row2','row3','right'] as SongMetadataZone[]){
        const values=Array.isArray(sourceZones[zone])?sourceZones[zone]!:[];
        zones[zone]=values.filter((key):key is ListMetadataKey=>allowed.has(key as ListMetadataKey)&&!seen.has(key as ListMetadataKey)).map(key=>{seen.add(key);return key;});
      }
      for(const key of metadata)if(!seen.has(key)){const zone=defaultSongMetadataZone(id,key);key==='title'?zones[zone].unshift(key):zones[zone].push(key);seen.add(key);}
    }else{
      for(const key of metadata)zones[defaultSongMetadataZone(id,key)].push(key);
    }
    if(Number(source.songVariantSchema||0)<6&&id==='4'){
      const active=[...new Set(metadata)];
      for(const zone of ['row1','row2','row3','right'] as SongMetadataZone[])zones[zone]=[];
      for(const key of active)zones[defaultSongMetadataZone(id,key)].push(key);
    }
    if(Number(source.songVariantSchema||0)<8&&id==='4'&&!metadata.includes('rankHistory'))zones.right.push('rankHistory');
    if(Number(source.songVariantSchema||0)<10&&id==='2'&&!metadata.includes('trackNumber'))zones.row2.unshift('trackNumber');
    if(Number(source.songVariantSchema||0)<11&&!metadata.includes('rankingStatus')){
      const titleZone=(['row1','row2','row3','right'] as SongMetadataZone[]).find(zone=>zones[zone].includes('title'))||'row1';
      const titleIndex=zones[titleZone].indexOf('title');
      zones[titleZone].splice(titleIndex<0?0:titleIndex+1,0,'rankingStatus');
    }
    if(Number(source.songVariantSchema||0)<12){
      for(const zone of ['row1','row2','row3','right'] as SongMetadataZone[]){
        const statusIndex=zones[zone].indexOf('rankingStatus');
        const durationIndex=zones[zone].indexOf('duration');
        if(statusIndex<0||durationIndex<0||statusIndex===durationIndex+1)continue;
        zones[zone].splice(statusIndex,1);
        const nextDurationIndex=zones[zone].indexOf('duration');
        zones[zone].splice(nextDurationIndex+1,0,'rankingStatus');
      }
    }
    metadata=[...zones.row1,...zones.row2,...zones.row3,...zones.right];
    songVariantZones[id]=zones;
    const number=(value:unknown,min:number,max:number,fallbackValue:number)=>{const parsed=Number(value);return Number.isFinite(parsed)&&parsed>=min&&parsed<=max?Math.round(parsed):fallbackValue;};
    songVariants[id]={
      metadata:[...new Set(metadata)],
      maxMetadataLines:number(candidate.maxMetadataLines,1,4,fallback.maxMetadataLines),
      titleSize:number(candidate.titleSize,11,22,fallback.titleSize),
      metadataSize:number(candidate.metadataSize,8,16,fallback.metadataSize),
      rowHeight:number(candidate.rowHeight,0,120,fallback.rowHeight),
      rowGap:number(candidate.rowGap,0,24,fallback.rowGap),
    };
  }
  const sourceLimits = source.limits && typeof source.limits === 'object' ? source.limits as Partial<Record<InterfaceLimitKey, number>> : {};
  const limits = { ...DEFAULT_INTERFACE_LIMITS };
  for (const key of Object.keys(limits) as InterfaceLimitKey[]) {
    const number = Number(sourceLimits[key]);
    limits[key] = Number.isInteger(number) && number >= 0 && number <= 100 ? number : 0;
  }
  const sectionOverrides: Record<string, SectionDisplayOverride> = {};
  const sourceOverrides = source.sectionOverrides && typeof source.sectionOverrides === 'object' ? source.sectionOverrides : {};
  for (const [key, value] of Object.entries(sourceOverrides)) {
    if (!value || typeof value !== 'object') continue;
    const candidate = value as SectionDisplayOverride;
    const override: SectionDisplayOverride = {};
    if (Array.isArray(candidate.metadata)) override.metadata = [...new Set(candidate.metadata.filter(id => Object.values(LIST_METADATA_OPTIONS).some(options => options.some(option => option.id === id))))];
    const integer = (input: unknown, min: number, max: number) => {
      const parsed = Number(input);
      return Number.isFinite(parsed) && parsed >= min && parsed <= max ? Math.round(parsed) : undefined;
    };
    const count = integer(candidate.count, 0, 100); if (count != null) override.count = count;
    const lines = integer(candidate.maxMetadataLines, 1, 4); if (lines != null) override.maxMetadataLines = lines;
    const titleSize = integer(candidate.titleSize, 11, 22); if (titleSize != null) override.titleSize = titleSize;
    const metadataSize = integer(candidate.metadataSize, 8, 16); if (metadataSize != null) override.metadataSize = metadataSize;
    const rowHeight = integer(candidate.rowHeight, 0, 120); if (rowHeight != null) override.rowHeight = rowHeight;
    const rowGap = integer(candidate.rowGap, 0, 24); if (rowGap != null) override.rowGap = rowGap;
    if (candidate.display === 'compact' || candidate.display === 'comfortable' || candidate.display === 'default') override.display = candidate.display;
    if (candidate.sort === 'title' || candidate.sort === 'plays' || candidate.sort === 'recent' || candidate.sort === 'default') override.sort = candidate.sort;
    if (candidate.songVariant === '1' || candidate.songVariant === '2' || candidate.songVariant === '3' || candidate.songVariant === '4' || candidate.songVariant === '5') override.songVariant = candidate.songVariant;
    if (candidate.albumVariant === 'standard' || candidate.albumVariant === 'ranking') override.albumVariant = candidate.albumVariant;
    if(Array.isArray(candidate.albumRows)){
      const valid=new Set(LIST_METADATA_OPTIONS.album.map(item=>item.id));
      const seen=new Set<ListMetadataKey>();
      const rowLimit=candidate.albumVariant==='standard'?2:3;
      const rows=candidate.albumRows.slice(0,rowLimit).map(row=>Array.isArray(row)?row.filter((id):id is ListMetadataKey=>valid.has(id)&&!seen.has(id)&&!!seen.add(id)):[]);
      while(rows.length<rowLimit)rows.push([]);
      override.albumRows=rows;
    }
    if(candidate.songZones&&typeof candidate.songZones==='object'){
      const valid=new Set(LIST_METADATA_OPTIONS.song.map(item=>item.id));
      const seen=new Set<ListMetadataKey>();
      const zones={} as SongMetadataZones;
      for(const zone of ['row1','row2','row3','right'] as SongMetadataZone[])zones[zone]=Array.isArray(candidate.songZones[zone])?candidate.songZones[zone].filter((id):id is ListMetadataKey=>valid.has(id)&&!seen.has(id)&&!!seen.add(id)):[];
      override.songZones=zones;
    }
    if(Number(source.songVariantSchema||0)<8&&key==='rankings.top100'){
      override.metadata=[...new Set<ListMetadataKey>([...(override.metadata||DEFAULT_SONG_LIST_VARIANTS['4'].metadata),'rankHistory'])];
      const zones=override.songZones||Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,[...SONG_VARIANT_DEFAULT_ZONES['4'][zone]]])) as SongMetadataZones;
      if(!zones.right.includes('rankHistory'))zones.right.push('rankHistory');
      override.songZones=zones;
    }
    if(Number(source.songVariantSchema||0)<10&&(key==='details.artist.songs'||key==='details.artist.content')){
      override.metadata=[...new Set<ListMetadataKey>([...(override.metadata||DEFAULT_SONG_LIST_VARIANTS['2'].metadata),'trackNumber'])];
      const zones=override.songZones||Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,[...SONG_VARIANT_DEFAULT_ZONES['2'][zone]]])) as SongMetadataZones;
      if(!zones.row2.includes('trackNumber'))zones.row2.unshift('trackNumber');
      override.songZones=zones;
    }
    if(Number(source.songVariantSchema||0)<11&&override.songZones){
      const zones=override.songZones;
      const hasStatus=(['row1','row2','row3','right'] as SongMetadataZone[]).some(zone=>zones[zone].includes('rankingStatus'));
      if(!hasStatus){
        const titleZone=(['row1','row2','row3','right'] as SongMetadataZone[]).find(zone=>zones[zone].includes('title'))||'row1';
        const titleIndex=zones[titleZone].indexOf('title');
        zones[titleZone].splice(titleIndex<0?0:titleIndex+1,0,'rankingStatus');
        override.metadata=[...new Set<ListMetadataKey>([...(override.metadata||[]),'rankingStatus'])];
      }
    }
    if(Number(source.songVariantSchema||0)<12&&override.songZones){
      for(const zone of ['row1','row2','row3','right'] as SongMetadataZone[]){
        const statusIndex=override.songZones[zone].indexOf('rankingStatus');
        const durationIndex=override.songZones[zone].indexOf('duration');
        if(statusIndex<0||durationIndex<0||statusIndex===durationIndex+1)continue;
        override.songZones[zone].splice(statusIndex,1);
        const nextDurationIndex=override.songZones[zone].indexOf('duration');
        override.songZones[zone].splice(nextDurationIndex+1,0,'rankingStatus');
      }
    }
    if (Object.keys(override).length) sectionOverrides[key.slice(0, 80)] = override;
  }
  if(sourceOverrides['details.artist.content']&&!sectionOverrides['details.artist.songs'])sectionOverrides['details.artist.songs']={...sectionOverrides['details.artist.content']};
  delete sectionOverrides['details.artist.content'];
  if(Number(source.songVariantSchema||0)<9){
    const linkedPresentationGroups=[
      ['today.topSongs','overview.songs','rankings.periodTop'],
      ['today.recent','standalone.recent'],
    ] as const;
    for(const group of linkedPresentationGroups){
      const canonical=group.map(key=>sectionOverrides[key]).find(Boolean);
      if(!canonical)continue;
      const {count:ignoredCount,...presentation}=canonical;
      void ignoredCount;
      for(const key of group)sectionOverrides[key]={...(sectionOverrides[key]||{}),...presentation};
    }
  }
  return {
    version: 3,
    density: 'compact',
    today,
    overview,
    details,
    nowPlaying,
    nowPlayingVariants,
    navigation,
    listDefaults,
    albumVariantSchema:4,
    albumVariants,
    songVariantSchema:12,
    songVariants,
    songVariantZones,
    sectionOverrides,
    limits,
  };
}

function load() {
  try {
    const saved = normalize(JSON.parse(window.localStorage.getItem(KEY) || '{}'));
    return { ...saved, version: 3 as const, density: 'compact' as const };
  } catch {
    return { ...normalize(DEFAULT_INTERFACE_PREFERENCES), version: 3 as const, density: 'compact' as const };
  }
}

let current = load();

function apply(_value: InterfacePreferences) {
  if (typeof document === 'undefined') return;
  document.body.dataset.interfaceVersion = '3';
  document.body.dataset.interfaceDensity = 'compact';
}

function publish() {
  apply(current);
  for (const listener of listeners) listener();
  window.dispatchEvent(new CustomEvent('interface-preferences-changed'));
}

apply(current);

export function readInterfacePreferences() { return current; }

export function subscribeInterfacePreferences(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function replaceInterfacePreferences(value: unknown) {
  const normalized = normalize(value);
  current = { ...normalized, version: 3, density: 'compact' };
  try { window.localStorage.setItem(KEY, JSON.stringify(current)); } catch {}
  publish();
  return current;
}

export function updateInterfacePreferences(patch: Partial<InterfacePreferences>) {
  return replaceInterfacePreferences({ ...current, ...patch, today: patch.today ?? current.today, overview: patch.overview ?? current.overview, details: { ...current.details, ...(patch.details || {}) }, nowPlaying: patch.nowPlaying ?? current.nowPlaying, nowPlayingVariants:{...current.nowPlayingVariants,...(patch.nowPlayingVariants||{})}, navigation: patch.navigation ?? current.navigation, listDefaults: { ...current.listDefaults, ...(patch.listDefaults || {}) }, albumVariants:{...current.albumVariants,...(patch.albumVariants||{})}, songVariants:{...current.songVariants,...(patch.songVariants||{})}, sectionOverrides: patch.sectionOverrides ?? current.sectionOverrides, limits: { ...current.limits, ...(patch.limits || {}) } });
}

export function resetInterfacePreferences() {
  const version = current.version;
  return replaceInterfacePreferences({ ...DEFAULT_INTERFACE_PREFERENCES, version });
}

