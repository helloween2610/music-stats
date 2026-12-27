import {CurrentStreakBadge} from './current-streak-badge';
import {useTrackLongevityIcons} from '@/lib/longevity-index-store';
import {useTrackLifecycleBadge} from '@/lib/lifecycle-index-store';
import {LifecycleStateIcon} from '@/components/song-lifecycle-panel';
import {SONG_LIFECYCLE_META, type SongLifecycleState} from '../../../../shared/song-lifecycle';
import {Fragment} from 'react';
import {ShortcutActionIcon} from './shortcut-action-icon';
import {ArtistFormationYear} from './artist-formation';
import {MetadataHelp} from './metadata-help';
import type { MetaItem } from '@/lib/metadata';
import { listMetadataKey } from '@/lib/list-display';
import { useNetworkOnline } from '@/lib/network-status';
import type { ReactNode } from 'react';
import { playNumber, parsePlayNumber } from '@/lib/fmt';

// Keep automatic-star metadata available; title color is the visible indicator.
export const SHOW_METADATA_RATING = false;
const durationItem = (m: MetaItem) => m.title === 'Độ dài bài hát';
export const compactPlays = (value?: string) => value?.replace(/([+-]?\d[\d.,]*)\s*(?:lượt|x)\b/g,(_match,token)=>{
  const parsed=parsePlayNumber(String(token).replace(/^\+/,''));
  return Number.isFinite(parsed)?`${playNumber(parsed)}x`:_match;
});

const rankingFraction=(weight:unknown)=>{
  const value=Number(weight);
  if(value===.25)return '1/4';
  if(value===.5)return '1/2';
  if(value===.75)return '3/4';
  return '';
};

export function SongRankingBadges({rankWeight,noRating=false,stopRating=false}:{rankWeight?:number;noRating?:boolean;stopRating?:boolean}) {
  const fraction=rankingFraction(rankWeight);
  const fractionClass=fraction==='1/4'?'weight-quarter':fraction==='1/2'?'weight-half':fraction==='3/4'?'weight-three-quarters':'';
  if(!noRating&&!stopRating&&!fraction)return null;
  return <span className="song-ranking-badges num" aria-label={[noRating?'No rating':'',stopRating?'Stop rating':'',fraction?`Nghe kèm ${fraction}`:''].filter(Boolean).join(', ')}>
    {fraction&&<span className={`song-ranking-badge rank-weight ${fractionClass}`} aria-description={`Nghe kèm ${fraction}`}>−</span>}
    {noRating&&<span className="song-ranking-badge no-rating" aria-description="No rating">N</span>}
    {stopRating&&<span className="song-ranking-badge stop-rating" aria-description="Stop rating">S</span>}
  </span>;
}

export function SongDownloadAvailability({isCloudItem,online}:{isCloudItem?:boolean;online?:boolean}) {
  const sharedOnline=useNetworkOnline();
  if(isCloudItem!==true||(online??sharedOnline))return null;
  return <span className="song-download-availability" aria-label="Chưa tải về thiết bị">Chưa tải về thiết bị</span>;
}

const VISIBLE_TITLE_LONGEVITY_IDS = new Set(['Obsession', 'Seasonal']);
const VISIBLE_TITLE_LIFECYCLE_STATES = new Set<SongLifecycleState>(['peak', 'growing', 'revival', 'discovery', 'evergreen']);

export function SongLongevityIcons({ trackId, rankWeight }: { trackId?: string; rankWeight?: number }) {
  const lifecycleBadge = useTrackLifecycleBadge(trackId);
  const isAccompanied = Boolean(rankingFraction(rankWeight));
  const longevityIcons = useTrackLongevityIcons(trackId).filter(
    l => VISIBLE_TITLE_LONGEVITY_IDS.has(l.id) && !(isAccompanied && l.id === 'Obsession'),
  );

  const hasLifecycle = Boolean(lifecycleBadge && VISIBLE_TITLE_LIFECYCLE_STATES.has(lifecycleBadge.state));
  const hideObsessionForEvergreen = hasLifecycle && lifecycleBadge?.state === 'evergreen';
  const primaryTrait = longevityIcons.find(l => !(hideObsessionForEvergreen && l.id === 'Obsession'));
  if (!hasLifecycle && !primaryTrait) return null;

  const lcMeta = hasLifecycle && lifecycleBadge ? SONG_LIFECYCLE_META[lifecycleBadge.state] : null;
  const traitColor = primaryTrait?.id === 'Obsession' ? '#c4b5fd' : primaryTrait?.id === 'Seasonal' ? '#7dd3fc' : undefined;
  const traitGlyph = primaryTrait?.id === 'Obsession' ? '✦' : primaryTrait?.icon;
  const ariaParts = [
    primaryTrait ? (primaryTrait.id === 'Obsession' ? 'Mê mẩn' : primaryTrait.displayName) : undefined,
    lcMeta?.label,
  ].filter(Boolean);

  return (
    <span
      className="song-longevity-icons"
      aria-label={ariaParts.join(' · ')}
      style={lcMeta ? { ['--lc-color' as any]: lcMeta.color } : undefined}
    >
      {primaryTrait && (
        <span
          className={`song-longevity-icon${primaryTrait.provisional ? ' is-provisional' : ''}`}
          style={traitColor ? { color: traitColor } : undefined}
          title={primaryTrait.displayName}
        >
          {traitGlyph}
        </span>
      )}
      {hasLifecycle && lifecycleBadge && lcMeta && (
        <span
          className={`song-longevity-icon is-lifecycle is-lc-${lifecycleBadge.state}`}
          title={lifecycleBadge.reason ? `${lcMeta.label} — ${lifecycleBadge.reason}` : lcMeta.label}
        >
          <LifecycleStateIcon state={lifecycleBadge.state} size={10} />
        </span>
      )}
    </span>
  );
}

export function SongTitle({ title, tone = 'gray', items, large = false, trackNumber, availability, beforeIcons, after, currentStreakDays, trackId, rankWeight, hideLongevityIcons = false }: { title: string; tone?: string; items?: MetaItem[]; large?: boolean; trackNumber?: number; availability?:ReactNode; beforeIcons?:ReactNode; after?:ReactNode; currentStreakDays?:number; trackId?:string; rankWeight?:number; hideLongevityIcons?:boolean }) {
  const duration = items?.find(durationItem);
  const rating=items?.find(m=>m.title==='Sao tự tính');
  if (large) {
    const inlineName = <span className={`title15 song-title-inline-text tone-${tone}`} aria-description={title}>{title}</span>;
    return <div className="song-title-line large is-inline-flow">
      {Number.isInteger(trackNumber) && trackNumber! > 0 && <span className="song-track-number num" aria-label={`Track ${trackNumber}`}>{trackNumber}. </span>}
      {rating ? <MetadataHelp item={{...rating,detail:title}}>{inlineName}</MetadataHelp> : inlineName}
      {(duration || currentStreakDays || beforeIcons || !hideLongevityIcons || availability || after) && (
        <span className="song-title-tail">
          {duration && <MetadataHelp item={duration}><span className={`song-duration num tone-${duration.tone || 'gray'}`} aria-description={`Độ dài bài hát: ${duration.text}`} aria-label={`Độ dài bài hát: ${duration.text}`}>{duration.text}</span></MetadataHelp>}
          {beforeIcons}
          {!hideLongevityIcons && <SongLongevityIcons trackId={trackId} rankWeight={rankWeight}/>}
          {availability}
          {after}
          <CurrentStreakBadge days={currentStreakDays}/>
        </span>
      )}
    </div>;
  }
  const name=<div className={`title15 ell tone-${tone}`} aria-description={title}>{title}</div>;
  return <div className={'song-title-line' + (large ? ' large' : '')}>
    {Number.isInteger(trackNumber) && trackNumber! > 0 && <span className="song-track-number num" aria-label={`Track ${trackNumber}`}>{trackNumber}.</span>}
    {rating ? <MetadataHelp item={{...rating,detail:title}}>{name}</MetadataHelp> : name}
    {duration && <MetadataHelp item={duration}><span className={`song-duration num tone-${duration.tone || 'gray'}`} aria-description={`Độ dài bài hát: ${duration.text}`} aria-label={`Độ dài bài hát: ${duration.text}`}>{duration.text}</span></MetadataHelp>}
    {beforeIcons}
    {!hideLongevityIcons && <SongLongevityIcons trackId={trackId} rankWeight={rankWeight}/>}
    <CurrentStreakBadge days={currentStreakDays}/>
    {availability}
    {after}
  </div>;
}

export function MetadataValue({item}:{item:MetaItem}) {
  const count=item.title==='Playlist chứa bài'?item.text.match(/^(\d+)pl$/)?.[1]:undefined;
  if(!count)return <>{item.text}</>;
  return <span className="metadata-playlist-count">{count}<ShortcutActionIcon kind="add"/></span>;
}

const isTrackCountItem = (m: MetaItem) => m.title === 'Số bài' || m.title === 'Số bài trong playlist' || /^Số bài\b/.test(m.title || '') || /♪$/.test(m.text || '');

export function MusicMetadata({ items, hideAdded = false, afterTrackCount }: { items?: MetaItem[]; hideAdded?: boolean; afterTrackCount?: ReactNode }) {
  const rest = items?.filter(m => !durationItem(m) && (!hideAdded || m.title !== 'Thêm vào thư viện') && (SHOW_METADATA_RATING || m.title !== 'Sao tự tính'));
  if (!rest?.length && !afterTrackCount) return null;
  const trackCountIndex = afterTrackCount && rest ? rest.findIndex(isTrackCountItem) : -1;
  return <div className="music-metadata num">{afterTrackCount && trackCountIndex < 0 && afterTrackCount}{(rest || []).map((m, i) =>
    <Fragment key={i}><MetadataHelp item={m}><span data-meta-key={listMetadataKey(m)} style={m.color ? {color:m.color} : undefined} className={`tone-${m.tone || 'gray'}`} aria-description={`${m.title}: ${m.detail || m.text}`} aria-label={`${m.title}: ${m.detail || m.text}`}><MetadataValue item={m}/></span></MetadataHelp>{i === trackCountIndex && afterTrackCount}{m.formationArtist&&<ArtistFormationYear artist={m.formationArtist}/>}</Fragment>
  )}</div>;
}
