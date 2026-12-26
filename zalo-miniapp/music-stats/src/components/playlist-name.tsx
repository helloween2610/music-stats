import {readPlaylistTitleAverages,subscribePlaylistTitleAverages} from '@/lib/playlist-title-averages';
import {PlaylistNameAverages} from './playlist-name-context';
import { useContext, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { readAppearancePreferences, subscribeAppearancePreferences, type AppearanceTone } from '@/lib/appearance-preferences';
import {RandomShuffleMark} from './random-shuffle-mark';
import {OldestFirstMark} from './oldest-first-mark';
import {OneSongPerArtistMark} from './one-song-per-artist-mark';

export type PlaylistRuleGroup='Collections'|'Playlists'|'Bands'|'Archive';
export type PlaylistNameTone=AppearanceTone|null;

// Title predicates from the four top-level groups in Playlistsrules.mRules.
export function playlistRuleGroup(name:string):PlaylistRuleGroup {
  const value=String(name || '').normalize('NFC').trim();
  if(/test|reading/i.test(value))return 'Archive';
  if(/\b(?:spl|plt)\b/i.test(value))return 'Bands';
  if(/collect/i.test(value)||(/\.1/i.test(value)&&(/best/i.test(value)||/MONO\s[DEHPRS]/i.test(value))))return 'Collections';
  return 'Playlists';
}

// First matching rule wins; average thresholds are strictly greater than.
export function playlistNameTone(name:string,average?:number):PlaylistNameTone {
  const value=String(name || '').normalize('NFC').trim();
  const rule=readAppearancePreferences().logic.playlistName;
  const color = (tone: typeof rule.collect): PlaylistNameTone => tone==='default'?null:tone;
  if(/collect|\.1/i.test(value)&&!/mono/i.test(value))return color(rule.collect);
  if(/best/i.test(value))return color(rule.best);
  if(/\.7/i.test(value))return color(rule.melodic);
  if(Number.isFinite(average)) {
    if(Number(average)>rule.highAverage)return color(rule.high);
    if(Number(average)>rule.mediumAverage)return color(rule.medium);
    if(Number(average)>rule.lowAverage)return color(rule.low);
    if(Number(average)>rule.middleAverage)return color(rule.middle);
    if(Number(average)>rule.entryAverage)return color(rule.entry);
    if(Number(average)>rule.baseAverage)return color(rule.base);
  }
  if(/_|\b(?:MP|YY|MM|WW|BXH)\b|reading|ALL TIME/i.test(value))return color(rule.gray);
  return null;
}

export function PlaylistModeMarks({name,playlistId,className}:{name:string;playlistId?:string;className?:string}) {
  return <span className={['playlist-name-mode-marks',className].filter(Boolean).join(' ')}><RandomShuffleMark item={{kind:'playlist',id:playlistId,title:name}}/><OldestFirstMark item={{kind:'playlist',id:playlistId,title:name}}/><OneSongPerArtistMark item={{kind:'playlist',id:playlistId,title:name}}/></span>;
}

export function PlaylistName({name,playlistId,average,label,wrap=true,showModeMarks=true,className,style}:{name:string;playlistId?:string;average?:number;label?:ReactNode;wrap?:boolean;showModeMarks?:boolean;className?:string;style?:CSSProperties}) {
  useSyncExternalStore(subscribeAppearancePreferences,readAppearancePreferences,readAppearancePreferences);
  const averages=useContext(PlaylistNameAverages);
  const shared=useSyncExternalStore(subscribePlaylistTitleAverages,readPlaylistTitleAverages,readPlaylistTitleAverages);
  const tone=playlistNameTone(name,playlistId?averages.get(playlistId)??shared.get(playlistId)??average:average);
  const content=label ?? (wrap
    ? name.split('_').map((part,index)=><span key={index}>{index>0&&<>_<wbr/></>}{part}</span>)
    : name);
  return <span className={['playlist-name-color',tone&&`playlist-name-${tone}`,className].filter(Boolean).join(' ')} style={{...style,color:style?.color??(tone?`var(--meta-${tone})`:'inherit')}}><span className="playlist-name-copy">{content}</span>{showModeMarks&&<PlaylistModeMarks playlistId={playlistId} name={name}/>}</span>;
}
