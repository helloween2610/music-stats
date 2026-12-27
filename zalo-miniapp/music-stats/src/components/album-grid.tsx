import {CurrentStreakBadge} from './current-streak-badge';
import { ShortcutTarget, albumShortcut } from './shortcuts';
import { ArtworkRank } from './artwork-rank';
import { useRankAttribution } from './rank-attribution-sheet';
import { compactPlays, MusicMetadata } from './music-metadata';
import {NativeArtworkThumb} from './native-artwork-thumb';
import { listDisplayStyle, listMetadataKey, prepareListMetadata, useAlbumMetadataRows, useListDisplayPreference } from '@/lib/list-display';
import type { AlbumListVariantId, ListMetadataKey } from '@/lib/interface-preferences';
import type { CSSProperties } from 'react';

const playCount = (value?: string) => /(?: lượt|x)$/.test(value || '');

export function AlbumGrid({albums,showRank=false,hideArtist=false,variant,metadataKeys,excludeMetadataKeys=[],forceTitle=false}:{albums:any[];showRank?:boolean;hideArtist?:boolean;inlineArtist?:boolean;variant?:AlbumListVariantId;metadataKeys?:ListMetadataKey[];excludeMetadataKeys?:ListMetadataKey[];forceTitle?:boolean}) {
  const openRankAttribution=useRankAttribution();
  const albumVariant=variant || (showRank?'ranking':'standard');
  const preference=useListDisplayPreference('album',albumVariant);
  const excludedMetadata=new Set(excludeMetadataKeys);
  const effectivePreference={...preference,metadata:(metadataKeys || preference.metadata).filter(key=>!excludedMetadata.has(key))};
  const preferredRows=useAlbumMetadataRows(albumVariant,effectivePreference.metadata);
  const configuredRows=forceTitle
    ? preferredRows.map((row,index)=>index===0?['title' as ListMetadataKey,...row.filter(key=>key!=='title')]:row.filter(key=>key!=='title'))
    : preferredRows;
  return <div className="album-grid list-display-grid" data-album-variant={albumVariant} style={{'--list-row-gap':`${effectivePreference.rowGap}px`} as CSSProperties}>{albums.map((r,k)=>{const hasAllTimeRank=Number.isInteger(r.allTimeRank);const rank=hasAllTimeRank?r.allTimeRank:(showRank?r.rank:undefined);const metadata=prepareListMetadata(r.metadata,effectivePreference) || [];const metricSource=[r.streakDays ? undefined : r.v,r.streakDays ? undefined : r.plays].filter(Boolean) as string[];const metricValue=(key:ListMetadataKey)=>metricSource.find(value=>key==='plays'?playCount(value):!playCount(value));const renderRow=(row:ListMetadataKey[],rowIndex:number)=>{
    const ordinary=metadata.filter(item=>row.includes(listMetadataKey(item))&&!['artist','plays','listening'].includes(listMetadataKey(item)));
    const showArtist=row.includes('artist')&&!hideArtist;
    const showIndex=row.includes('index'),showTitle=row.includes('title');
    const listening=row.includes('listening')?metricValue('listening'):undefined,plays=row.includes('plays')?metricValue('plays'):undefined;
    return <div className={`album-config-row album-config-row-${rowIndex+1}`} key={rowIndex}>
      {(showIndex||showTitle)&&<div className={`${rowIndex>0&&!showTitle?'album-row-index':'album-title'} tone-${r.albumTone || 'gray'}`}>{showIndex&&<span className="t3">{showRank?(r.rank??k+1):k+1}. </span>}{showTitle&&r.title}</div>}{showTitle&&!configuredRows.some(keys=>keys.includes('duration'))&&<CurrentStreakBadge days={r.currentStreakDays} min={3} kind="album"/>}
      {showArtist&&<div className={`album-row-artist tone-${r.artistTone || 'gray'}`}>{r.artist}</div>}
      {!r.releaseTypeInline&&<><MusicMetadata items={ordinary}/>{row.includes('duration')&&<CurrentStreakBadge days={r.currentStreakDays} min={3} kind="album"/>}</>}
      {r.releaseTypeInline&&row.includes('year')&&<div className="release-badges album-catalog-badges num">
        {Number(r.trackCount)>0&&<span aria-label={`${r.trackCount} bài`}>{r.trackCount}</span>}
        {r.releaseDateLabel&&<time dateTime={r.releaseDate}>{r.releaseDateLabel}</time>}
        <span>{r.releaseTypeLabel}</span>
      </div>}
      {(listening||plays)&&<div className="tile-metrics num">{listening&&<strong style={{color:'var(--accent)',fontWeight:500}}>{compactPlays(listening)}</strong>}{plays&&<span style={{color:'var(--text2)'}}>{compactPlays(plays)}</span>}</div>}
    </div>;
  };return <ShortcutTarget key={r.ak || k} entity={albumShortcut(r)}><button type="button" className="album-tile list-display-album" style={listDisplayStyle(effectivePreference)} onClick={r.onTap} aria-label={`Mở album: ${r.title} · ${r.artist}`}>
    <div className="album-cover"><NativeArtworkThumb ini={r.ini} img={r.img} nativeId={r.artworkPid || r.apple_pid || r.persistentId} size={160} blurredExtension={albumVariant==='ranking'}/>{r.releaseTypeTag&&<span className="album-release-type" aria-description={r.releaseTypeLabel}>{r.releaseTypeTag}</span>}<ArtworkRank rank={rank} change={hasAllTimeRank?r.allTimeChange:undefined} comparison={r.allTimeComparison} rankLabel={hasAllTimeRank?'Hạng All time hiện tại':'Hạng trong danh sách'} onClick={openRankAttribution && hasAllTimeRank && r.artist && r.title ? () => openRankAttribution({ entityType: 'album', entityId: `${r.artist}::${r.title}`, artist: r.artist, album: r.title, title: r.title, subtitle: r.artist, currentRank: r.allTimeRank, metric: 'hours' }) : undefined}/></div>
    {configuredRows.map(renderRow)}
    {r.streakDays!=null&&<div className="collection-streak-metrics num" title={`Thời gian nghe trong chuỗi: ${Math.round(r.listeningSeconds/60)} phút`}><strong>{r.streakDays}d</strong><span>{r.streakRange}</span></div>}
  </button></ShortcutTarget>})}</div>;
}
