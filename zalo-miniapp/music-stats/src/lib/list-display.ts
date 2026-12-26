import { createContext, createElement, useContext, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { MetaItem } from '@/lib/metadata';
import {
  DEFAULT_LIST_DISPLAY,
  DEFAULT_SECTION_SONG_VARIANTS,
  albumMetadataRows,
  defaultSongMetadataZone,
  readInterfacePreferences,
  subscribeInterfacePreferences,
  type ListDisplayPreference,
  type ListItemKind,
  type ListMetadataKey,
  type AlbumListVariantId,
  type SongListVariantId,
  type SectionDisplayOverride,
} from '@/lib/interface-preferences';

const folded = (value: unknown) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function listMetadataKey(item: MetaItem): ListMetadataKey {
  const title = folded(item.title);
  if (title.includes('track number') || title.includes('vi tri bai')) return 'trackNumber';
  if (title.includes('do dai') || title.includes('thoi luong')) return 'duration';
  if (title.includes('nghe si')) return 'artist';
  if (title.includes('so bai') || title.includes('bai hop le') || title.includes('trong playlist')) return 'tracks';
  if (title.includes('album')) return 'album';
  if (title.includes('nam phat hanh') || title.includes('ngay phat hanh')) return 'year';
  // Playlist membership is deliberately colocated immediately after the
  // library-added age in song rows instead of becoming a global layout field.
  if (title.includes('playlist chua bai')) return 'added';
  if (title.includes('them vao thu vien')) return 'added';
  if (title.includes('lan nghe cuoi') || title.includes('last played')) return 'lastPlayed';
  if (title.includes('bien dong') || title.includes('thay doi hang')) return 'rankChange';
  if (title.includes('hang')) return 'rank';
  if (title.includes('recency')) return 'recency';
  if (title.includes('diem')) return 'score';
  if (title.includes('gio nghe') || title.includes('thoi gian nghe')) return 'listening';
  if (title.includes('luot') || title.includes('play average')) return 'plays';
  return 'other';
}

export function prepareListMetadata(items: MetaItem[] | undefined, preference: ListDisplayPreference) {
  if (!items?.length) return items;
  const order = new Map(preference.metadata.map((key, index) => [key, index]));
  return items.filter(item => order.has(listMetadataKey(item))).sort((a, b) => (order.get(listMetadataKey(a)) ?? 999) - (order.get(listMetadataKey(b)) ?? 999));
}

export function orderSongTemporalMetadata(items: MetaItem[] | undefined) {
  if (!items?.length) return items;
  const playlistMembership=items.filter(item=>folded(item.title).includes('playlist chua bai'));
  const source=items.filter(item=>!folded(item.title).includes('playlist chua bai'));
  const temporalOrder: ListMetadataKey[] = ['year', 'added', 'lastPlayed'];
  const temporalKeys = new Set<ListMetadataKey>(temporalOrder);
  const temporalItems = source
    .filter(item => temporalKeys.has(listMetadataKey(item)))
    .sort((a, b) => temporalOrder.indexOf(listMetadataKey(a)) - temporalOrder.indexOf(listMetadataKey(b)));
  let temporalIndex = 0;
  const ordered=source.map(item => temporalKeys.has(listMetadataKey(item)) ? temporalItems[temporalIndex++] : item);
  if(!playlistMembership.length)return ordered;
  const lastPlayedIndex=ordered.findIndex(item=>listMetadataKey(item)==='lastPlayed');
  const addedIndex=ordered.findIndex(item=>listMetadataKey(item)==='added');
  const anchor=lastPlayedIndex>=0?lastPlayedIndex:addedIndex;
  ordered.splice(anchor>=0?anchor+1:ordered.length,0,...playlistMembership);
  return ordered;
}

const SectionDisplayContext = createContext<SectionDisplayOverride | null>(null);
const SongListVariantContext = createContext<SongListVariantId | null>(null);
const ListSectionKeyContext = createContext<string | null>(null);

export function ListSectionScope({ sectionKey, songVariant = null, forceSongVariant = false, children }: { sectionKey: string; songVariant?:SongListVariantId|null; forceSongVariant?:boolean; children: ReactNode }) {
  const preferences = useSyncExternalStore(subscribeInterfacePreferences, readInterfacePreferences, readInterfacePreferences);
  const value = preferences.version === 3 ? preferences.sectionOverrides[sectionKey] || null : null;
  const scopedValue=forceSongVariant?null:value;
  const effectiveVariant=preferences.version===3?(forceSongVariant?songVariant:(value?.songVariant||songVariant||DEFAULT_SECTION_SONG_VARIANTS[sectionKey]||null)):songVariant;
  return createElement(ListSectionKeyContext.Provider,{value:sectionKey},createElement(SectionDisplayContext.Provider,{value:scopedValue},createElement(SongListVariantContext.Provider,{value:effectiveVariant},children)));
}

export function useListSectionKey(){return useContext(ListSectionKeyContext);}

export function useListDisplayPreference(kind: ListItemKind, albumVariant?:AlbumListVariantId) {
  const preferences = useSyncExternalStore(subscribeInterfacePreferences, readInterfacePreferences, readInterfacePreferences);
  const override = useContext(SectionDisplayContext);
  const songVariant=useContext(SongListVariantContext);
  const effectiveAlbumVariant=override?.albumVariant||albumVariant;
  const base = preferences.version === 3
    ? kind==='song'&&songVariant
      ? preferences.songVariants[songVariant]
      : kind==='album'&&effectiveAlbumVariant
        ? preferences.albumVariants[effectiveAlbumVariant]
        : preferences.listDefaults[kind]
    : DEFAULT_LIST_DISPLAY[kind];
  if (preferences.version !== 3 || !override) return base;
  const density = override.display === 'compact'
    ? { rowHeight: base.rowHeight ? Math.max(36, base.rowHeight - 8) : 0, rowGap: 0, maxMetadataLines: 1 }
    : override.display === 'comfortable'
      ? { rowHeight: base.rowHeight ? Math.min(120, base.rowHeight + 8) : 0, rowGap: Math.min(24, base.rowGap + 4) }
      : {};
  return { ...base, ...density, ...override, metadata: override.metadata ?? base.metadata };
}

export function useSongListVariant(){return useContext(SongListVariantContext);}

export function useAlbumMetadataRows(variant:AlbumListVariantId,metadata:ListMetadataKey[]){
  const override=useContext(SectionDisplayContext);
  const rows=override?.albumRows||albumMetadataRows(variant,metadata);
  const active=new Set(metadata),seen=new Set<ListMetadataKey>();
  const normalized=rows.map(row=>row.filter(key=>active.has(key)&&!seen.has(key)&&!!seen.add(key)));
  while(normalized.length<(variant==='ranking'?3:2))normalized.push([]);
  for(const key of metadata)if(!seen.has(key))normalized[Math.min(normalized.length-1,variant==='ranking'&&(key==='listening'||key==='plays')?2:1)].push(key);
  return normalized;
}

export function useSongMetadataZones(){
  const preferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const variant=useContext(SongListVariantContext);
  const override=useContext(SectionDisplayContext);
  if(preferences.version!==3||!variant)return null;
  const base=preferences.songVariantZones[variant];
  if(!override?.metadata&&!override?.songZones)return base;
  const metadata=override?.metadata||[...base.row1,...base.row2,...base.row3,...base.right];
  const active=new Set(metadata);
  const source=override?.songZones||base;
  const next=Object.fromEntries((['row1','row2','row3','right'] as const).map(zone=>[zone,source[zone].filter(key=>active.has(key))])) as typeof base;
  for(const key of metadata){
    if((['row1','row2','row3','right'] as const).some(zone=>next[zone].includes(key)))continue;
    next[defaultSongMetadataZone(variant,key)].push(key);
  }
  return next;
}

export function sortSectionRows<T extends Record<string, any>>(rows: T[], override?: SectionDisplayOverride) {
  const result = [...rows];
  if (override?.sort === 'title') result.sort((a, b) => String(a.title || a.name || a.label || '').localeCompare(String(b.title || b.name || b.label || ''), 'vi', { sensitivity: 'base' }));
  if (override?.sort === 'plays') result.sort((a, b) => Number(b.plays ?? b.allPlays ?? b.v ?? b.total ?? 0) - Number(a.plays ?? a.allPlays ?? a.v ?? a.total ?? 0));
  if (override?.sort === 'recent') result.sort((a, b) => Number(b.lastPlayedAt ?? b.last_played ?? b.ts ?? 0) - Number(a.lastPlayedAt ?? a.last_played ?? a.ts ?? 0));
  return override?.count ? result.slice(0, override.count) : result;
}

export function listDisplayStyle(preference: ListDisplayPreference): CSSProperties {
  return {
    '--list-title-size': `${preference.titleSize}px`,
    '--list-metadata-size': `${preference.metadataSize}px`,
    '--list-row-height': preference.rowHeight ? `${preference.rowHeight}px` : 'auto',
    '--list-row-gap': `${preference.rowGap}px`,
    '--list-metadata-lines': preference.maxMetadataLines,
  } as CSSProperties;
}
