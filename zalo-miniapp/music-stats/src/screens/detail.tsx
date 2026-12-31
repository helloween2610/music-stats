import {CurrentStreakBadge} from '@/components/current-streak-badge';
import {ListeningLongevityBar} from '@/components/listening-longevity';
import {computeCachedListeningLongevity} from '@/lib/listening-longevity';
import {upsertTrackLongevityInIndex} from '@/lib/longevity-index-store';
import {useTrackLifecycleBadge} from '@/lib/lifecycle-index-store';
import {LifecycleIconLegendModal, LifecycleStateIcon} from '@/components/song-lifecycle-panel';
import {SONG_LIFECYCLE_META, type SongLifecycleState} from '../../../../shared/song-lifecycle';
import {ListeningMilestonesSection} from '@/components/listening-milestones';
import {EmotionalTagHeroButton, TrackEmotionalTagsSection} from '@/components/emotional-tags-view';
import {MemoryAnchorEditorModal} from '@/components/memory-anchors-view';
import {RankingSimulatorView} from '@/components/ranking-simulator-view';
import {useArtistEraMilestones} from '@/components/era-milestone-footer';
import {SongMergeSettings} from '@/components/song-merge-settings';
import {ExcessPlaysSettings} from '@/components/excess-plays-settings';
import {DataIntegrityPanel} from '@/components/data-integrity-panel';
import {ArtistFormationYear} from '@/components/artist-formation';
import {listMetadataKey} from '@/lib/list-display';
import {EntityRelatedPlaylists} from './playlists';
import {DetailSongScroll} from '@/components/detail-song-scroll';
import {SpotifyDiscoverySection} from '@/components/spotify-discovery';
import {rankedListening,listeningWeight} from '@/lib/ranked-listening';
import {refreshSongFileAvailability} from '@/lib/song-file-availability';
import { ReleaseExclusionSettings } from '@/components/release-exclusion-settings';
import { LastfmScrobbleRefreshButton, LastfmTrackMetrics } from '@/components/lastfm-track-metrics';
import { ShortcutTarget, songShortcut, artistShortcut, albumShortcut } from '@/components/shortcuts';
import { ShortcutIconLabel } from '@/components/shortcut-action-icon';
import { useSortReorderAnimation } from '@/components/use-sort-reorder-animation';
import { AlbumGrid } from '@/components/album-grid';
import {PERIOD_LIST_OPTIONS, savePeriodListSize} from "@/lib/list-preferences";
import { fmtPlays, fmtWhen, vnToday } from '@/lib/fmt';
import { PLAYLIST_PREFERENCES_EVENT, playlistLastPlayedSeconds, readPlaylistKeywordRules, readPlaylistPreferences, resetPlaylistKeywordRules, savePlaylistKeywordRules, setPlaylistPreference, syncPlaylistRankingSettings, type PlaylistKeywordRule } from '@/lib/playlists';
import { loadNASWaveformInventory, loadNASWaveformStatus, reindexNASWaveformFolder, selectNASWaveformFolder, type NASWaveformFile, type NASWaveformLink, type NASWaveformStatus } from '@/lib/ios-bridge';
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LyricsSection } from "./discovery";
import { AppleMusicArtwork } from '@/components/apple-music-artwork';
import { LastPlayedText, MusicMetadata, SongRankingBadges, SongTitle } from "@/components/music-metadata";
import { CAN_WRITE } from '@/config';
import { BONUS_RULES, bonusHours, bonusRuleLabel, formatBonusEvidenceSummary, loadBonusSettings, loadBonusTrack, normalizeBonusSettings, normalizeBonusTotals, revokeBonus, saveBonusSetting, type BonusSettings } from '@/lib/bonus';
import { getFresh, rememberArtistArtwork, getSavedData, invalidate, postJson } from '@/lib/api';
import { SongListRow, songTitleTone } from "./main";
import { isDislikedSong, sortArtistSongs } from '@/lib/song-visibility';
// Thư viện, Bài chưa khớp, Chi tiết bài, Chi tiết nghệ sĩ.
import { SHOW_SHARE } from "./main";
import { Ctx, VM } from "@/vm";
import { albumId } from '@/lib/albums';
import { canonicalAlbum } from '@/lib/album-groups';
import { loadAppleArtist, type AppleArtistAlbum } from '@/lib/discovery';
import { artistTone, elapsedAgeLabel, lastPlayedColor } from '@/lib/metadata';
import { dmy, fmtH, ini, vn } from '@/lib/fmt';
import { ChartCard, SampleChip, Spin, Thumb } from "@/components/ui";
import { mergePlaylistCountMetadata, usePlaylistInclusionCount } from '@/lib/playlist-membership';
import { MonthlySummaryReadout } from '@/components/month-summary-popup';
import { ArtworkRank } from '@/components/artwork-rank';
import { useRankAttribution } from '@/components/rank-attribution-sheet';

function NASWaveformSettings({notify}:{notify:(message:string)=>void}) {
  const [status,setStatus]=useState<NASWaveformStatus|null>(null),[links,setLinks]=useState<NASWaveformLink[]>([]),[busy,setBusy]=useState(false),[expanded,setExpanded]=useState(false);
  const [unmatched,setUnmatched]=useState<NASWaveformFile[]>([]),[unmatchedExpanded,setUnmatchedExpanded]=useState(false);
  const [operation,setOperation]=useState<'select'|'scan'|null>(null);
  const [scanDone,setScanDone]=useState(false);
  const [feedback,setFeedback]=useState<{text:string;error:boolean}|null>(null);
  const inFlight=useRef(false);
  useEffect(()=>{
    if(!scanDone)return;
    const timer=window.setTimeout(()=>setScanDone(false),2000);
    return()=>window.clearTimeout(timer);
  },[scanDone]);
  const refreshInventory=async()=>{
    const inventory=await loadNASWaveformInventory();
    setLinks(inventory.links);setUnmatched(inventory.unmatched);
    void refreshSongFileAvailability(true);
    return inventory.links;
  };
  useEffect(()=>{void loadNASWaveformStatus({}).then(setStatus);void refreshInventory().catch(()=>notify('Chưa tải được danh sách file nhạc.'));},[]);
  const toggleLinks=async()=>{
    const next=!expanded;setExpanded(next);
    if(next)try{await refreshInventory();}catch{notify('Chưa tải được danh sách file nhạc.');}
  };
  const toggleUnmatched=async()=>{
    const next=!unmatchedExpanded;setUnmatchedExpanded(next);
    if(next)try{await refreshInventory();}catch{notify('Chưa tải được danh sách file nhạc.');}
  };
  const select=async(rescan=false)=>{
    if(inFlight.current)return;
    inFlight.current=true;
    setBusy(true);setOperation(rescan?'scan':'select');setScanDone(false);setFeedback(null);
    try {
      const result=await (rescan?reindexNASWaveformFolder():selectNASWaveformFolder());
      setStatus({configured:true,available:false,fileCount:result.fileCount});
      const nextLinks=await refreshInventory();
      setLinks(nextLinks);setExpanded(nextLinks.length>0);
      setScanDone(rescan);
      setFeedback({text:`Đã tìm thấy ${result.fileCount.toLocaleString('vi-VN')} file · match ${(result.linkedCount??nextLinks.length).toLocaleString('vi-VN')} bài.`,error:false});
      notify(`Đã lập chỉ mục ${result.fileCount.toLocaleString('vi-VN')} file nhạc và match ${(result.linkedCount??nextLinks.length).toLocaleString('vi-VN')} bài${result.folder?` trong ${result.folder}`:''}.`);
    } catch(error) {
      const message=error instanceof Error?error.message:(rescan?'Không quét được thư mục nhạc.':'Chưa chọn được thư mục nhạc.');
      setFeedback({text:message,error:true});notify(message);
    }
    finally { inFlight.current=false;setBusy(false);setOperation(null); }
  };
  return <div className="nas-waveform-settings">
    <div className="nas-waveform-settings-head">
      <div style={{minWidth:0}}><div style={{fontSize:16}}>Waveform từ file trên NAS</div><div className="sub13" style={{marginTop:2}}>{status?.configured?`${(status.fileCount||0).toLocaleString('vi-VN')} file đã lập chỉ mục`:'Chưa chọn thư mục'}</div><div className="t3 pretty" style={{fontSize:'var(--type-caption, 12px)',marginTop:4}}>Hỗ trợ AIFF, FLAC, MP3 và WAV; tự tạo waveform cho bài đã match khi hiện trong Now Playing, rồi lưu để dùng lại.</div></div>
      <div className="nas-waveform-settings-actions">
        <button type="button" className="pill-outline" disabled={busy} onClick={()=>void select()}>{status?.configured?'Chọn lại':'Chọn thư mục'}</button>
        {status?.configured&&<button type="button" className={`pill-outline nas-scan-button${operation==='scan'?' is-working':''}${scanDone?' is-complete':''}`} disabled={busy} aria-busy={operation==='scan'} onClick={()=>void select(true)}>{operation==='scan'?<><span className="action-spinner" aria-hidden="true"/>Đang quét…</>:scanDone?'✓ Đã quét':'Quét lại'}</button>}
      </div>
    </div>
    {feedback&&<div className={`nas-scan-feedback${feedback.error?' is-error':''}`} role={feedback.error?'alert':'status'}>{feedback.text}</div>}
    {status?.configured&&<><button type="button" className="nas-waveform-links-toggle" aria-expanded={expanded} onClick={()=>void toggleLinks()}><span>Đã match</span><b>{links.length.toLocaleString('vi-VN')}</b><i aria-hidden="true">{expanded?'⌃':'⌄'}</i></button>
      {expanded&&<div className="nas-waveform-links" aria-label="Các bài đã match với file NAS">{links.length?links.map(link=><div className="nas-waveform-link" key={`${link.title}\u001f${link.artist}\u001f${link.path}`}><span><strong>{link.title}</strong><small>{[link.artist,link.album].filter(Boolean).join(' · ')}</small><em>↳ {link.path}</em></span><b>{link.generated?'Đã kích hoạt':'Đã match'}</b></div>):<div className="nas-waveform-links-empty">Chưa có file nào match duy nhất với bài trong thư viện.</div>}</div>}
      <button type="button" className="nas-waveform-links-toggle" aria-expanded={unmatchedExpanded} onClick={()=>void toggleUnmatched()}><span>Chưa match</span><b>{unmatched.length.toLocaleString('vi-VN')}</b><i aria-hidden="true">{unmatchedExpanded?'⌃':'⌄'}</i></button>
      {unmatchedExpanded&&<div className="nas-waveform-links" aria-label="Các file chưa match với thư viện">{unmatched.length?unmatched.map(file=><div className="nas-waveform-link" key={file.path}><span><strong>{file.file}</strong><em>↳ {file.path}</em></span></div>):<div className="nas-waveform-links-empty">{status.fileCount?'Tất cả file đã được match.':'Chưa có file nào được lập chỉ mục.'}</div>}</div>}
    </>}
  </div>;
}

function BonusSettingsPanel({notify,c}:{notify:(message:string)=>void;c:Ctx}) {
  const [settings,setSettings]=useState<BonusSettings|null>(null);
  const [busy,setBusy]=useState<string>('');
  useEffect(()=>{let active=true;void loadBonusSettings().then(value=>active&&setSettings(value)).catch(()=>active&&setSettings(normalizeBonusSettings(null)));return()=>{active=false;};},[]);
  const toggle=async(rule:typeof BONUS_RULES[number])=>{
    if(!settings||busy)return;
    const enabled=!settings[rule.id],before=settings;
    setSettings({...settings,[rule.id]:enabled});setBusy(rule.id);
    try{await saveBonusSetting(rule.id,enabled);notify(enabled?`Đã bật ${rule.label}.`:`Đã tắt ${rule.label}. Lịch sử cũ vẫn được giữ.`);}
    catch(error){setSettings(before);notify(error instanceof Error?error.message:'Chưa lưu được cài đặt thưởng.');}
    finally{setBusy('');}
  };
  return <><div className="group" style={{marginBottom:10}}><button type="button" className="row" onClick={()=>c.go('dayReplay','bonus',{bonusTrackId:undefined,bonusTrackTitle:undefined})} style={{width:'100%',border:0,background:'transparent',color:'inherit',display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,padding:'11px 16px',textAlign:'left',cursor:'pointer'}}><span><strong>Phân tích Thưởng &amp; Phạt</strong><span className="sub13" style={{display:'block'}}>Mở trong Insights → Bonus</span></span><span className="t3" aria-hidden="true" style={{fontSize:18}}>›</span></button></div><div className="group bonus-settings" aria-busy={!settings}>{BONUS_RULES.map(rule=><button type="button" className="row" key={rule.id} role="switch" aria-checked={!!settings?.[rule.id]} disabled={!settings||!!busy} onClick={()=>void toggle(rule)} style={{width:'100%',border:0,background:'transparent',color:'inherit',display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,padding:'10px 16px',textAlign:'left'}}><span><strong>{rule.label}</strong><span className="sub13" style={{display:'block'}}>{rule.description}</span></span><span className={`toggle${settings?.[rule.id]?' on':''}`} aria-hidden="true"/></button>)}</div><div className="note pretty bonus-settings-note">Tắt quy tắc thưởng giữ lịch sử, loại đóng góp khỏi tổng và dừng thưởng mới; bật lại không truy thưởng. Quy tắc trừ bật/tắt ảnh hưởng xếp hạng và giữ các khoản đã thu hồi. Trừ do không nghe tính từ 01/06/2026; trừ ngủ chỉ áp dụng cho lượt đã đánh dấu ngủ.</div></>;
}

const compactBonusRuleLabel=(rule:string,event?:any)=>rule==='sleep'&&(event?.sleepMode==='read'||event?.mode==='read')?'Read':rule==='sleep'&&(event?.sleepMode==='work'||event?.mode==='work')?'Work':({intentional_start:'Chủ động',consecutive_replay:'Liên tiếp',daily_replay:'Trong ngày',daily_loyalty:'Chuỗi ngày',discovery_streak:'Khám phá',era_journey:'Hành trình Eras',track_rediscovery:'Hồi sinh',sustained_loyalty:'Bền vững',sleep:'Ngủ',inactivity:'Ít nghe'}[rule] || bonusRuleLabel(rule));
const compactBonusDate=(value:string)=>fmtWhen(value).replace(/(\d{2}\/\d{2}\/)\d{2}(\d{2})/,'$1$2');

function SongBonusSection({trackId,title,rankWeight,c,notify}:{trackId:string;title?:string;rankWeight?:number;c:Ctx;notify:(message:string)=>void}) {
  const [expanded,setExpanded]=useState(false);
  const [confirmEvent,setConfirmEvent]=useState<any>(null);
  const confirmDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(confirmEvent)confirmDialog.current?.showModal();else confirmDialog.current?.close();},[confirmEvent]);
  const [data,setData]=useState<any>(null),[busy,setBusy]=useState(''),[error,setError]=useState('');
  useEffect(()=>{let active=true;void Promise.all([loadBonusTrack(trackId),loadBonusSettings()]).then(([value,settings])=>active&&setData({...value,settings})).catch(reason=>active&&setError(reason instanceof Error?reason.message:'Chưa đọc được thưởng.'));return()=>{active=false;};},[trackId]);
  const totals=normalizeBonusTotals(data || {}),events=[...(Array.isArray(data?.events)?data.events:[]),...(Array.isArray(data?.deductionEvents)?data.deductionEvents:[]),...(Array.isArray(data?.sleepEvents)?data.sleepEvents:[])].sort((left:any,right:any)=>String(right.awardCompletedAt || right.awardedAt || '').localeCompare(String(left.awardCompletedAt || left.awardedAt || '')));
  const weight=listeningWeight(rankWeight);
  const bonusPlays=totals.effectivePlays-totals.rawPlays,bonusDurationMs=totals.effectiveDurationMs-totals.rawDurationMs;
  const counts=rankedListening(totals.rawPlays,bonusPlays,rankWeight);
  const weightReduction=counts.deducted,weightReductionMs=totals.effectiveDurationMs*(1-weight);
  const sleep=Math.max(0,Number(data?.sleepPlays)||0)*weight,sleepMs=Math.max(0,Number(data?.sleepDurationMs)||0)*weight;
  const coeffReduction=weightReduction+sleep,coeffReductionMs=weightReductionMs+sleepMs;
  const inactivity=Math.max(0,Number(data?.inactivityPlays)||0),inactivityMs=Math.max(0,Number(data?.inactivityDurationMs)||0);
  const rankedPlays=Math.max(0,counts.ranked-sleep-inactivity);
  const confirmingSleep=confirmEvent?.ruleType==='sleep';
  const revoke=async(event:any)=>{
    if(busy||event.revokedAt||event.pendingRevoke)return;
    const eventId=String(event.eventId || event.id);
    setConfirmEvent(null);
    setBusy(eventId);
    try{
      const result=await revokeBonus(eventId);
      if(result?.pending){
        setData((current:any)=>({...current,...Object.fromEntries(['events','deductionEvents','sleepEvents'].map(key=>[key,(current?.[key] || []).map((row:any)=>(String(row.eventId || row.id)===eventId || (key==='sleepEvents'&&event.sessionId&&row.sessionId===event.sessionId&&!row.revokedAt))?{...row,pendingRevoke:true}:row)]))}));
      }else{
        const refreshed=await loadBonusTrack(trackId);
        setData((current:any)=>({...refreshed,settings:current?.settings}));
      }
      notify(result?.pending?'Đã lưu lệnh thu hồi. Sẽ đồng bộ khi có mạng.':confirmingSleep?'Đã thu hồi giảm hệ số cùng phiên ngủ / đọc / làm việc.':'Đã thu hồi khoản thưởng / trừ.');
    }catch(reason){notify(reason instanceof Error?reason.message:'Chưa thu hồi được khoản thưởng / trừ.');}
    finally{setBusy('');}
  };
  return <section className="song-bonus-section"><dialog ref={confirmDialog} className="bonus-confirm-dialog" onCancel={()=>setConfirmEvent(null)} onClick={event=>{if(event.target===event.currentTarget)setConfirmEvent(null);}}>
    {confirmEvent&&(()=>{const isInact=confirmEvent.ruleType==='inactivity';const k=Number(confirmEvent.periodIndex)||0;const durS=Number(confirmEvent.durationSeconds)||0;const actDays=Number(confirmEvent.activeDays);const baseM=Number(confirmEvent.baseMilli)||0;const isV2=Number(confirmEvent.policyVersion)===2;const tF=k<=1||k>=37?0:k<=6?1:k<=12?0.75:k<=24?0.5:0.25;const dF=durS>0?Math.min(1,600/durS):null;const aF=!Number.isFinite(actDays)||actDays<=0?0:actDays<=4?0.25:actDays<=9?0.5:actDays<=14?0.75:1;return <><strong>{confirmingSleep?'Thu hồi giảm hệ số phiên ngủ / đọc / làm việc này?':isInact&&k>0?`Kỳ ${k} · Lv${confirmEvent.level}`:'Thu hồi khoản này?'}</strong><p>{bonusRuleLabel(confirmEvent.ruleType || confirmEvent.rule_type || confirmEvent.rule)}<br/><span>{compactBonusDate(confirmEvent.awardCompletedAt || confirmEvent.awardedAt)}</span></p>{isInact&&k>0&&<div className="inactivity-v2-detail" style={{fontSize:12,lineHeight:1.55,margin:'8px 0 12px',padding:'8px 10px',borderRadius:8,background:'rgba(255,255,255,.04)',display:'grid',gap:3}}><div>Mức gốc Level {confirmEvent.level}: <b>−{(baseM/1000).toFixed(2).replace(/\.?0+$/,'')}x</b></div>{isV2&&<><div>Thời gian không nghe: <b>Kỳ {k} · ×{tF}</b></div><div>Độ dài bài: <b>{durS>0?`${Math.round(durS/60)}p · ×${dF!=null?(dF===1?'1':dF.toFixed(3)):''}`:'Thiếu thời lượng'}</b></div><div>Hoạt động toàn thư viện: <b>{Number.isFinite(actDays)?`${actDays} ngày · ×${aF}`:'Chờ đồng bộ'}</b></div></>}<div>Thực trừ: <b>−{((Number(confirmEvent.deductionMilliPlays)||0)/1000).toFixed(2).replace(/\.?0+$/,'')}x · −{bonusHours(confirmEvent.deductionDurationMs)}</b></div>{confirmEvent.periodStart&&<div style={{opacity:.75}}>Kỳ {confirmEvent.periodStart} → {confirmEvent.awardLocalDate} · Neo {confirmEvent.anchorDay}</div>}<div style={{opacity:.75}}>Trạng thái: {isV2?'Đã đối chiếu · Inactivity v2':'Inactivity v1'}</div></div>}<div className="bonus-confirm-actions"><button type="button" autoFocus onClick={()=>setConfirmEvent(null)}>Đóng</button><button type="button" onClick={()=>void revoke(confirmEvent)}>Thu hồi</button></div></>;})()}
  </dialog>{error?<div className="note pretty">{error}</div>:!data?<div className="note pretty" role="status">Đang đọc thưởng từ SQLite…</div>:<><div className="song-ranking-breakdown" aria-label="Lượt gốc cộng thưởng trừ khoản phạt trừ giảm hệ số bằng lượt xếp hạng">{[[counts.raw,'Lượt gốc'],[counts.bonus,'Thưởng'],[inactivity,'Khoản trừ'],[coeffReduction,'Giảm hệ số'],[rankedPlays,'Lượt xếp hạng']].map(([value,label],index)=><div className={`stat-box${index===4?' is-total':''}`} key={String(label)}>{index>0&&<span className="song-ranking-operator" aria-hidden="true">{['','+','−','−','='][index]}</span>}<div className="num song-ranking-value" aria-label={`${label}: ${fmtPlays(Math.round((Number(value)+Number.EPSILON)*10)/10)}`}>{fmtPlays(Math.round((Number(value)+Number.EPSILON)*10)/10)}</div><div className="song-ranking-time" aria-label={`Thời gian ${String(label).toLowerCase()}`}>{bonusHours([
 totals.rawDurationMs,
 bonusDurationMs,
 inactivityMs,
 coeffReductionMs,
 Math.max(0,totals.effectiveDurationMs*weight-sleepMs-inactivityMs),
][index])}</div></div>)}</div><div className="lyrics-toggle" style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:8,paddingLeft:0,paddingRight:0}}><button type="button" onClick={()=>setExpanded(v=>!v)} aria-expanded={expanded} style={{border:0,background:'transparent',padding:0,color:'inherit',font:'inherit',cursor:'pointer',display:'inline-flex',alignItems:'center'}}><span className="sec" style={{margin:0,padding:0}}>Lịch sử thưởng / trừ</span></button><button type="button" aria-label="Mở phân tích thưởng & phạt" title="Mở phân tích thưởng & phạt" onClick={()=>c.go('dayReplay','bonus',{bonusTrackId:trackId,bonusTrackTitle:title})} style={{border:0,background:'transparent',padding:'2px 0',color:'#e5cf8e',cursor:'pointer',display:'inline-flex',alignItems:'center'}}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 19h16M7 16V9m5 7V5m5 11v-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg></button></div>{expanded&&(events.length?<div className="group bonus-event-list">{events.map((event:any)=>{const rule=event.ruleType || event.rule_type || event.rule;const revoked=!!event.revokedAt;const awardedAt=event.awardCompletedAt || event.awardedAt;const evidenceLine=formatBonusEvidenceSummary(rule,event.evidenceJson ?? event.evidence_json);const isSleep=rule==='sleep';const isInact=rule==='inactivity';const dedMilli=Math.max(0,Number(event.deductionMilliPlays || 0));const dedMs=Math.max(0,Number(event.deductionDurationMs || 0));const sleepCreditMilli=Math.max(0,1000-dedMilli);const sleepCreditMs=dedMilli>0?Math.round((dedMs*sleepCreditMilli)/dedMilli):0;const displayMilli=isSleep?sleepCreditMilli:isInact?-dedMilli:Number(event.bonusMilliPlays || 0);const displayMs=isSleep?sleepCreditMs:isInact?dedMs:Number(event.bonusDurationMs || 0);const amountClass=isSleep?'bonus-amount-coeff':isInact?'bonus-amount-negative':'bonus-amount-positive';return <button type="button" className={`bonus-event-card${revoked?' is-revoked':''}`} key={event.eventId || event.id} aria-label={`${bonusRuleLabel(rule)} lúc ${fmtWhen(awardedAt)}${revoked?' · đã thu hồi':' · nhấn để xem chi tiết hoặc thu hồi'}`} disabled={!!busy||revoked||!!event.pendingRevoke} onClick={()=>setConfirmEvent(event)}><span className="bonus-event-copy"><strong>{compactBonusRuleLabel(rule,event)}{isInact?`${event.periodIndex?` · Kỳ ${event.periodIndex}`:''} · Lv${event.level}`:isSleep?(event.sleepMode==='read'||event.mode==='read'||event.sleepMode==='work'||event.mode==='work'?(event.sessionPosition?` · Bài ${event.sessionPosition}`:''):` - ${event.queueCount} bài${event.sessionPosition?` · Bài ${event.sessionPosition}`:''}`):''}</strong><small className="bonus-event-date">{compactBonusDate(awardedAt)}</small>{evidenceLine?<small className="bonus-event-evidence">{evidenceLine}</small>:null}<small><span className={amountClass}><b className="bonus-event-plays">{fmtPlays(displayMilli/1000,{sign:true})}</b> · {isInact?'−':'+'}{bonusHours(displayMs)}</span>{data.settings?.[rule]===false?' · không tính hiệu lực':''}{event.pendingRevoke?' · đang chờ thu hồi':''}</small></span></button>})}</div>:<div className="note pretty">Chưa có sự kiện thưởng hoặc trừ cho bài này.</div>)}</>}</section>;
}
import { APPEARANCE_TONES, DEFAULT_APPEARANCE_PREFERENCES, readAppearancePreferences, subscribeAppearancePreferences, updateAppearancePreferences, type AppearancePreferences, type AppearanceTone, type AutoStarGroup, type AutoStarThresholds } from '@/lib/appearance-preferences';
import { readShufflePreferences, subscribeShufflePreferences, updateShufflePreferences } from '@/lib/smart-shuffle';
import { ALBUM_LIST_VARIANTS, DEFAULT_ALBUM_LIST_VARIANTS, DEFAULT_LIST_DISPLAY, DEFAULT_SECTION_SONG_VARIANTS, DEFAULT_SONG_LIST_VARIANTS, LIST_METADATA_OPTIONS, SONG_LIST_VARIANTS, SONG_VARIANT_DEFAULT_ZONES, albumMetadataRows, defaultSongMetadataZone, readInterfacePreferences, subscribeInterfacePreferences, updateInterfacePreferences, type AlbumListVariantId, type ArtistDetailSectionId, type InterfaceLimitKey, type InterfacePreferences, type ListDisplayPreference, type ListItemKind, type ListMetadataKey, type NowPlayingSectionId, type SectionDisplayOverride, type SongListVariantId, type SongMetadataZone, type SongMetadataZones } from '@/lib/interface-preferences';
import { ListSectionScope, sortSectionRows } from '@/lib/list-display';
import { readPlaylistRankingFormula, resetPlaylistRankingFormula, subscribePlaylistRankingFormula, updatePlaylistRankingFormula, type PlaylistRankingFormula } from '@/lib/ranking-preferences';
import { flushAllTimeRankingFormula, readAllTimeRankingFormula, resetAllTimeRankingFormula, subscribeAllTimeRankingFormula, syncAllTimeRankingFormula, updateAllTimeRankingFormula, type AllTimeRankingFormula } from '@/lib/alltime-ranking-preferences';

type P = { vm: VM; c: Ctx };
type Any = any;
type AppleArtistAlbumType='album'|'single'|'ep'|'live'|'compilation';
function appleArtistAlbumType(album:AppleArtistAlbum):AppleArtistAlbumType {
  const title=album.title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('en');
  if(/\b(live|concert)\b/.test(title))return 'live';
  if(/\b(compilation|greatest hits|best of|anthology)\b/.test(title))return 'compilation';
  if(/\b(ep|extended play)\b/.test(title))return 'ep';
  return Number(album.trackCount)>0&&Number(album.trackCount)<=2?'single':'album';
}

function artistSongQueueItem(row:Any,fallbackArtist:string) {
  return {
    persistentId:row.applePid || row.apple_pid || row.persistentId,
    storeId:row.storeId || row.catalog_id,
    catalogUrl:row.catalogUrl,
    artist:row.artist || fallbackArtist,
    title:row.title || '',
    album:row.originalAlbum || row.album,
    year:String(row.year || row.albumYear || ''),
    duration:Number(row.duration_s || row.durationSeconds || row.duration) || undefined,
  };
}

function artistSongQueueContext(rows:Any[],index:number,fallbackArtist:string,label=fallbackArtist) {
  return {kind:'section' as const,items:rows.map(row=>artistSongQueueItem(row,fallbackArtist)),index,label};
}

function MatchRow({ m }: { m: Any }) {
  return (
    <div className="row" style={{ padding: "12px 8px 8px 16px", display: "flex", flexDirection: "column", gap: 2, cursor: "default" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="pretty" style={{ fontSize: 14, fontWeight: 600 }}>“{m.t}”</div>
          <div className="sub13 pretty">{m.a}</div>
          <div className="num t3" style={{ fontSize: "var(--type-caption, 11px)", marginTop: 2 }}>{m.plays} lượt trên Last.fm</div>
        </div>
        {m.canMerge && <div onClick={m.onMerge} style={{ flex: "none", height: 44, padding: "0 8px", display: "flex", alignItems: "center", cursor: "pointer" }}><div className="pill-accent">Ghép</div></div>}
        {m.canFind && <div onClick={m.onFind} style={{ flex: "none", height: 44, padding: "0 8px", display: "flex", alignItems: "center", cursor: "pointer" }}><div className="pill-outline">Tìm bài…</div></div>}
        {m.done && <div style={{ flex: "none", padding: "12px 8px 0", fontSize: 13, fontWeight: 600, color: "var(--up)", whiteSpace: "nowrap" }}>{m.doneLabel}</div>}
      </div>
      {m.showSugg && (
        <div style={{ display: "flex", flexDirection: "column", paddingRight: 8 }}>
          {m.sugg.map((sg: Any, j: number) => (
            <div key={j} onClick={sg.onTap} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, cursor: "pointer" }}>
              <div className={"radio" + (sg.on ? " on" : "")} />
              <div className="pretty" style={{ fontSize: 13, minWidth: 0 }}>{sg.label}</div>
            </div>
          ))}
        </div>
      )}
      {m.done && <div className="sub13 pretty" style={{ padding: "4px 0" }}>{m.doneTo}</div>}
    </div>
  );
}

function SyncButton({ busy, onTap, label = "Đồng bộ" }: { busy: boolean; onTap: () => void; label?: string }) {
  const style = { flex: "none", height: 44, padding: "0 8px", border: 0, background: "transparent", color: "inherit", font: "inherit", display: "flex", alignItems: "center", cursor: busy ? "default" : "pointer" } as const;
  if (busy) return <button type="button" className="t2" disabled aria-busy="true" aria-label="Đang đồng bộ" style={{ ...style, gap: 6, fontSize: 13, whiteSpace: "nowrap" }}><Spin />Đang đồng bộ…</button>;
  return <button type="button" onClick={onTap} style={style}><span className="pill-sm">{label}</span></button>;
}

function PlaylistKeywordSettings({notify}:{notify:(message:string)=>void}) {
  const [rules,setRules]=useState<PlaylistKeywordRule[]>(()=>readPlaylistKeywordRules());
  const [draft,setDraft]=useState(()=>rules.map(rule=>rule.keyword).join('\n'));
  const edited=useRef(false);
  useEffect(()=>{
    let active=true;
    syncPlaylistRankingSettings(true).then(()=>{
      if(!active||edited.current)return;
      const synced=readPlaylistKeywordRules();
      setRules(synced);
      setDraft(synced.map(rule=>rule.keyword).join('\n'));
    });
    return()=>{active=false;};
  },[]);
  const sync=(next:PlaylistKeywordRule[],message:string)=>{
    edited.current=true;
    const saved=savePlaylistKeywordRules(next);
    setRules(saved);
    setDraft(saved.map(rule=>rule.keyword).join('\n'));
    notify(message);
  };
  const toggle=(index:number)=>{
    sync(rules.map((rule,i)=>i===index?{...rule,enabled:!rule.enabled}:rule),'Đã cập nhật từ khóa playlist.');
  };
  const saveDraft=()=>{
    const rulesByKey=new Map(rules.map(rule=>[rule.keyword.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim(),rule]));
    const next=draft.split(/\n|,/).map(keyword=>keyword.trim()).filter(Boolean).map(keyword=>({
      keyword,
      enabled:rulesByKey.get(keyword.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim())?.enabled ?? true,
      match:rulesByKey.get(keyword.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim())?.match,
    }));
    sync(next,'Đã lưu từ khóa playlist.');
  };
  const reset=()=>sync(resetPlaylistKeywordRules(),'Đã khôi phục từ khóa ranking mặc định.');
  return <div className="card pad">
    <div className="title15">Từ khóa loại khỏi ranking</div>
    <div className="sub13 pretty" style={{marginTop:4}}>Playlist có tên khớp từ khóa đang bật vẫn hiện trong thư viện, nhưng không tham gia Top Playlists.</div>
    <div style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:12}}>
      {rules.map((rule,index)=><button key={rule.keyword+index} type="button" className={'chip '+(rule.enabled?'on':'')} aria-pressed={rule.enabled} onClick={()=>toggle(index)} style={{minHeight:32,padding:'0 10px'}}>{rule.keyword}</button>)}
    </div>
    <textarea value={draft} onChange={event=>{edited.current=true;setDraft(event.target.value);}} aria-label="Từ khóa loại khỏi ranking" spellCheck={false} style={{width:'100%',minHeight:120,boxSizing:'border-box',marginTop:12,border:'1px solid var(--line)',borderRadius:10,background:'var(--surface2)',color:'var(--text)',padding:12,font:'13px var(--mono)',resize:'vertical'}}/>
    <div style={{display:'flex',gap:10,marginTop:10}}>
      <button type="button" className="pill-sm" onClick={saveDraft}>Lưu</button>
      <button type="button" className="pill-outline" onClick={reset}>Mặc định</button>
    </div>
  </div>;
}

function HiddenPlaylistSettings({notify}:{notify:(message:string)=>void}) {
  const read=()=>readPlaylistPreferences().filter(record=>record.hidden?.value===true);
  const [hidden,setHidden]=useState(read);
  useEffect(()=>{
    const refresh=()=>setHidden(read());
    window.addEventListener(PLAYLIST_PREFERENCES_EVENT,refresh);
    window.addEventListener('storage',refresh);
    void syncPlaylistRankingSettings(true).then(refresh);
    return()=>{window.removeEventListener(PLAYLIST_PREFERENCES_EVENT,refresh);window.removeEventListener('storage',refresh);};
  },[]);
  const restore=(record:typeof hidden[number])=>{
    setPlaylistPreference({id:record.ids[0]||'',name:record.name},'hidden',false);
    setHidden(current=>current.filter(item=>item!==record));
    notify(`Đã hiện lại playlist ${record.name || record.nameKey}.`);
  };
  return <div className="card playlist-hidden-settings">
    <div className="appearance-settings-head">
      <div><div className="title15">Playlist đã ẩn</div><div className="sub13">Chỉ ẩn trong Stats; không xóa playlist hoặc bài hát trong Apple Music.</div></div>
      <span className="num t3">{hidden.length}</span>
    </div>
    {hidden.length?<div className="playlist-hidden-list">{hidden.map(record=><div className="playlist-hidden-row" key={record.ids[0]||record.nameKey}>
      <span><strong>{record.name || record.nameKey}</strong><small>{record.ids[0]?'Đã nhận diện theo ID playlist':'Đã nhận diện theo tên playlist'}</small></span>
      <button type="button" className="pill-outline" aria-label={`Hiện lại playlist ${record.name || record.nameKey}`} onClick={()=>restore(record)}>Hiện lại</button>
    </div>)}</div>:<div className="playlist-hidden-empty t3">Không có playlist nào bị ẩn.</div>}
  </div>;
}

function PlaylistRankingFormulaSettings({notify}:{notify:(message:string)=>void}) {
  const value=useSyncExternalStore(subscribePlaylistRankingFormula,readPlaylistRankingFormula,readPlaylistRankingFormula);
  const update=(patch:Partial<PlaylistRankingFormula>)=>updatePlaylistRankingFormula(patch);
  const setDay=(index:number,input:string)=>{
    const next=[...value.recencyDays] as PlaylistRankingFormula['recencyDays'];
    next[index]=Number(input);
    update({recencyDays:next});
  };
  const setFactor=(index:number,input:string)=>{
    const next=[...value.recencyFactors] as PlaylistRankingFormula['recencyFactors'];
    next[index]=Number(input)/100;
    update({recencyFactors:next});
  };
  const number=(field:'coverageTarget'|'coverageExponent'|'recencyExponent',label:string,current:number,min:number,max:number,step:number,unit:string)=><label>
    <span>{label}</span><span className="appearance-number"><input type="number" min={min} max={max} step={step} value={current} onChange={event=>update({[field]:Number(event.target.value)})}/>{unit&&<b>{unit}</b>}</span>
  </label>;
  return <div className="card playlist-formula-settings">
    <div className="appearance-settings-head">
      <div><div className="title15">Công thức Playlist</div><div className="sub13">Content kết hợp Usage để xếp hạng All time</div></div>
      <button type="button" className="interface-list-reset" onClick={()=>{resetPlaylistRankingFormula();notify('Đã khôi phục công thức playlist mặc định.');}}>Mặc định</button>
    </div>
    <div className="playlist-formula-preview num">Content thô = 30^0,25 × S ÷ (N + 10)^0,75</div>
    <div className="sub13 pretty">S là tổng lượt hiệu dụng mỗi bài chia √số playlist hợp lệ chứa bài đó; riêng phép chia này bỏ Collect. N là số bài khác nhau; +10 hạn chế playlist quá ít bài, hệ số 30^0,25 giữ mốc 20 bài không đổi. Content = 20 × ln(1 + Content thô / 10), tăng chậm và không chặn ở 100. Plt: 40% Content + 60% Usage; playlist khác: 50% + 50%.</div>
    <div className="interface-list-subhead"><strong>Điểm tham khảo có recency</strong><span>Không áp dụng cho hạng All time</span></div>
    <div className="playlist-formula-grid">
      {number('recencyExponent','Lũy thừa recency',value.recencyExponent,.1,5,.1,'')}
    </div>
    <div className="interface-list-subhead"><strong>Mốc recency</strong><span>Ngày · hệ số</span></div>
    <div className="playlist-recency-grid">
      {value.recencyDays.map((day,index)=><label key={index}><span>Dưới</span><span className="appearance-number"><input type="number" min={index?value.recencyDays[index-1]+1:1} max="3650" step="1" value={day} onChange={event=>setDay(index,event.target.value)}/><b>ngày</b></span><span className="appearance-number"><input type="number" min="0" max="100" step="5" value={Math.round(value.recencyFactors[index]*100)} onChange={event=>setFactor(index,event.target.value)}/><b>%</b></span></label>)}
      <label><span>Cũ hơn</span><span className="playlist-recency-old">≥ {value.recencyDays[3]} ngày</span><span className="appearance-number"><input type="number" min="0" max="100" step="5" value={Math.round(value.recencyFactors[4]*100)} onChange={event=>setFactor(4,event.target.value)}/><b>%</b></span></label>
    </div>
    <div className="t3 pretty playlist-formula-note">Level 1–5 chỉ phân nhóm, không nhân điểm. Các ô recency chỉ điều chỉnh điểm tham khảo theo lần nghe gần nhất; hạng All time dùng Content và Usage như trên.</div>
  </div>;
}

function AllTimeRankingFormulaSettings({notify}:{notify:(message:string)=>void}) {
  const value=useSyncExternalStore(subscribeAllTimeRankingFormula,readAllTimeRankingFormula,readAllTimeRankingFormula);
  useEffect(()=>{void syncAllTimeRankingFormula();},[]);
  type NumberField=Exclude<keyof AllTimeRankingFormula,'updatedAt'>;
  const update=(field:NumberField,input:string)=>updateAllTimeRankingFormula({[field]:Number(input)});
  const input=(field:NumberField,unit:string,min=0,label:string=String(field))=><span className="appearance-number ranking-formula-input"><input aria-label={label} type="number" min={min} step="1" value={Number(value[field])} onChange={event=>update(field,event.target.value)} onBlur={()=>void flushAllTimeRankingFormula()} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/><b>{unit}</b></span>;
  return <div className="card playlist-formula-settings alltime-formula-settings">
    <div className="appearance-settings-head">
      <div><div className="title15">Công thức Top 100 bài All time</div><div className="sub13">Lưu trên server và dùng chung ngay cho Mac, iPhone và các màn hình Top bài hát</div></div>
      <button type="button" className="interface-list-reset" onClick={()=>{resetAllTimeRankingFormula();notify('Đã khôi phục công thức Top 100 mặc định.');}}>Mặc định</button>
    </div>
    <div className="ranking-formula-source"><strong>Dữ liệu đầu vào</strong><span>Tổng lượt = lượt nền đến 12/2024 + lượt Last.fm</span></div>
    <section className="ranking-formula-section">
      <header><strong>1. Chia bài ngắn và bài dài</strong><span>Chỉ cần sửa một mốc</span></header>
      <div className="ranking-formula-rules">
        <div><span>Bài ngắn</span><b>dưới</b>{input('shortMinutes','phút',1,'Mốc phân loại bài ngắn')}<em>→ xếp theo tổng lượt nghe</em></div>
        <div><span>Bài dài</span><b>từ {value.shortMinutes} phút trở lên</b><em>→ xếp theo tổng phút nghe</em></div>
        <div><span>Được vào bảng</span><b>khi có ít nhất</b>{input('eligibilityPlays','lượt',1,'Lượt tối thiểu để xếp hạng')}</div>
      </div>
    </section>
    <section className="ranking-formula-section ranking-formula-tier">
      <header><strong>2. Level cho bài ngắn</strong><span>Tính bằng lượt nghe có trọng số</span></header>
      <div className="ranking-level-step"><span>Level 1–10</span><b>Mỗi</b>{input('shortLevelStepPlays','lượt',1,'Số lượt mỗi level bài ngắn')}<b>tăng 1 level</b></div>
      <div className="ranking-level-track">
        <label><span>Level 12</span><small>Từ</small>{input('shortLevel12','lượt',2,'Mốc Level 12 bài ngắn')}</label>
        <i>→</i><label><span>Level 15</span><small>Từ</small>{input('shortLevel15','lượt',3,'Mốc Level 15 bài ngắn')}</label>
        <i>→</i><label><span>Level 20</span><small>Từ</small>{input('shortLevel20','lượt',4,'Mốc Level 20 bài ngắn')}</label>
      </div>
    </section>
    <section className="ranking-formula-section ranking-formula-tier">
      <header><strong>3. Level cho bài dài</strong><span>Tính bằng phút nghe có trọng số</span></header>
      <div className="ranking-level-step"><span>Level 1–10</span><b>Mỗi</b>{input('longLevelStepMinutes','phút',1,'Số phút mỗi level bài dài')}<b>tăng 1 level</b></div>
      <div className="ranking-level-track">
        <label><span>Level 12</span><small>Từ</small>{input('longLevel12Minutes','phút',2,'Mốc Level 12 bài dài')}</label>
        <i>→</i><label><span>Level 15</span><small>Từ</small>{input('longLevel15Minutes','phút',3,'Mốc Level 15 bài dài')}</label>
        <i>→</i><label><span>Level 20</span><small>Từ</small>{input('longLevel20Minutes','phút',4,'Mốc Level 20 bài dài')}</label>
      </div>
    </section>
    <details className="ranking-formula-advanced">
      <summary>Nâng cao · cách tạo điểm cuối</summary>
      <div><span>Điểm = level ×</span>{input('levelScoreBase','điểm',100,'Hệ số điểm level')}<span>+ thứ tự phút nghe trong cùng level</span></div>
      <div><span>Nếu bằng điểm: phút nghe từ 04/2024 → tổng lượt → thời lượng. Mỗi bài luôn có một hạng riêng.</span></div>
    </details>
    <div className="t3 pretty playlist-formula-note">Luôn loại bài có Archive và thể loại NHAC / PIANO. Stop rating vẫn giữ hạng nhưng chốt lượt nghe tại mốc dừng. Thay đổi được lưu tự động; lần tải bảng kế tiếp sẽ dùng công thức mới.</div>
  </div>;
}

function RuleRow({ r }: { r: Any }) {
  return (
    <div className="row" onClick={r.onTap} style={{ display: "flex", flexDirection: "column", gap: 2, padding: "10px 16px" }}>
      <div className="t2 pretty" style={{ font: "12px var(--mono)" }}>{r.from}</div>
      <div className="pretty" style={{ fontSize: 14, fontWeight: 600 }}>→ {r.title}</div>
      <div className="t2" style={{ fontSize: "var(--type-caption, 12px)" }}>{r.artist}</div>
    </div>
  );
}

function TitleRuleEditor({notify}:{notify:(message:string)=>void}) {
  const [from,setFrom]=useState('');
  const [query,setQuery]=useState('');
  const [results,setResults]=useState<Any[]>([]);
  const [selected,setSelected]=useState<Any|null>(null);
  const [searching,setSearching]=useState(false);
  const [saving,setSaving]=useState(false);
  useEffect(()=>{
    const q=query.trim();
    if(q.length<2){setResults([]);setSearching(false);return;}
    let active=true;
    setSearching(true);
    const timer=setTimeout(()=>{
      getSavedData(`/library/search?q=${encodeURIComponent(q)}&limit=12`).then(data=>{
        if(active)setResults(Array.isArray(data?.songs)?data.songs:[]);
      }).catch(()=>{if(active)setResults([]);}).finally(()=>{if(active)setSearching(false);});
    },250);
    return()=>{active=false;clearTimeout(timer);};
  },[query]);
  const save=async()=>{
    if(saving)return;
    if(!CAN_WRITE){notify('Bản này chỉ có quyền đọc, chưa lưu được quy tắc.');return;}
    if(!from.trim()){notify('Nhập tên bài từ Last.fm.');return;}
    if(!selected){notify('Chọn một bài đích trong thư viện.');return;}
    setSaving(true);
    try {
      const response=await postJson('/library/title-rules',{rules:[{from:from.trim(),track_id:selected.track_id}]});
      const result=response.data?.results?.[0];
      if(response.status!==200||result?.status!=='ok'){
        notify(result?.status==='ambiguous'?'Có nhiều bài trùng, hãy chọn lại.':'Không lưu được quy tắc, thử lại sau.');
        return;
      }
      setFrom('');setQuery('');setResults([]);setSelected(null);
      invalidate(path=>path==='/library/title-rules'||path==='/library');
      notify(`Đã thêm quy tắc → ${result.to}.`);
    } finally {setSaving(false);}
  };
  return <div className="card pad title-rule-editor">
    <div className="title15">Thêm quy tắc</div>
    <label className="sub13 pretty" style={{display:'block',marginTop:10}}>Tên bài nhận từ Last.fm</label>
    <input className="title-rule-input" value={from} onChange={event=>setFrom(event.target.value)} placeholder="Ví dụ: a dream of wilderness" autoCapitalize="none" autoCorrect="off"/>
    <label className="sub13 pretty" style={{display:'block',marginTop:12}}>Bài thật trong thư viện</label>
    <div className="search" style={{marginTop:6}}>
      <div className="dot"/>
      <input value={query} onChange={event=>{setQuery(event.target.value);setSelected(null);}} placeholder="Tìm tên bài hoặc nghệ sĩ"/>
    </div>
    {selected&&<div className="title-rule-selected"><span>Đã chọn</span><small>{selected.artist || 'Chưa rõ nghệ sĩ'}{selected.album?` · ${selected.album}`:''}</small><strong>{selected.title}</strong></div>}
    {!selected&&query.trim().length>=2&&<div className="title-rule-results">
      {searching?<div className="sub13">Đang tìm…</div>:results.length?results.map(song=><button type="button" key={song.track_id} onClick={()=>{setSelected(song);setQuery(`${song.title} · ${song.artist || ''}`);}}><span>{song.artist || 'Chưa rõ nghệ sĩ'}{song.album?` · ${song.album}`:''}</span><strong>{song.title}</strong></button>):<div className="sub13">Không tìm thấy bài phù hợp.</div>}
    </div>}
    <button type="button" className="title-rule-save" disabled={saving||!from.trim()||!selected} onClick={save}>{saving?'Đang lưu…':'Lưu quy tắc'}</button>
  </div>;
}

export function RulesScreen({ vm, c }: P) {
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div className="sub13 pretty" style={{ padding: "16px 20px 10px" }}>Tên bài Last.fm sẽ được ghép vào đúng bài bạn chọn trong thư viện.</div>
      <TitleRuleEditor notify={c.ptoast}/>
      <div className="cap">Quy tắc đã lưu</div>
      {vm.rulesAll.length?<div className="group">{vm.rulesAll.map((r: Any) => <RuleRow key={`${r.from}:${r.title}`} r={r} />)}</div>:<div className="card pad sub13">Chưa có quy tắc thay thế.</div>}
    </>
  );
}

const appearanceToneLabels: Record<AppearanceTone, string> = {
  gray: 'Xám', white: 'Trắng', muted: 'Muted', green: 'Xanh lá',
  cyan: 'Cyan', blue: 'Xanh dương', sage: 'Sage', gold: 'Vàng nhạt',
  amber: 'Vàng', yellow: 'Vàng chanh (LP)', red: 'Đỏ', purple: 'Tím', violet: 'Tím đậm',
};

const appearanceToneUsage: Record<AppearanceTone, string> = {
  gray:'Metadata mặc định · năm · ngày thêm', white:'Sao tự tính · nghệ sĩ · album',
  green:'Năm mới · ngày thêm · LP · bài 8–10 phút',
  cyan:'Năm · ngày thêm · thời lượng', blue:'Bài ngắn đủ giờ nghe',
  sage:'Năm · ngày thêm · LP · thời lượng',
  gold:'Ngưỡng vàng nhạt', amber:'Bài 10–20 phút đủ giờ nghe',
  yellow:'LP 3–6 tháng', red:'LP 6–12 tháng', purple:'Ngưỡng tím chung',
  violet:'LP từ 12 tháng · bài dài đủ giờ nghe', muted:'Không thích · giảm nhấn',
};

function AppearanceSettings() {
  const [preferences, setPreferences] = useState<AppearancePreferences>(readAppearancePreferences);
  const [specialArtistQuery, setSpecialArtistQuery] = useState('');
  const [openTitleColor,setOpenTitleColor] = useState<string|null>(null);
  const [specialArtistResults, setSpecialArtistResults] = useState<string[]>([]);
  const [searchingSpecialArtists, setSearchingSpecialArtists] = useState(false);
  useEffect(() => subscribeAppearancePreferences(setPreferences), []);
  useEffect(() => {
    const query = specialArtistQuery.trim();
    if (query.length < 2) { setSpecialArtistResults([]); setSearchingSpecialArtists(false); return; }
    let active = true;
    setSearchingSpecialArtists(true);
    const timer = setTimeout(() => {
      getSavedData(`/library/search?q=${encodeURIComponent(query)}&limit=30`).then(data => {
        if (!active) return;
        const selected = new Set(preferences.logic.autoStars.specialArtists.map(name => name.toLocaleLowerCase('vi')));
        const names = (Array.isArray(data?.songs) ? data.songs : []).flatMap((song: Any) => {
          const artist = String(song.album_artist || song.artist || '').normalize('NFC').trim().replace(/\s+/g, ' ');
          return artist && !selected.has(artist.toLocaleLowerCase('vi')) ? [artist] : [];
        });
        setSpecialArtistResults([...new Map(names.map((name: string) => [name.toLocaleLowerCase('vi'), name])).values()].slice(0, 10) as string[]);
      }).catch(() => { if (active) setSpecialArtistResults([]); })
        .finally(() => { if (active) setSearchingSpecialArtists(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [specialArtistQuery, preferences.logic.autoStars.specialArtists]);
  const setColor = (tone: AppearanceTone, color: string) => updateAppearancePreferences({ colors: { ...preferences.colors, [tone]: color } });
  const setLogic = (group: keyof AppearancePreferences['logic'], key: string, value: string) => {
    const logic = { ...preferences.logic, [group]: { ...preferences.logic[group], [key]: Number(value) } } as AppearancePreferences['logic'];
    updateAppearancePreferences({ logic });
  };
  const setAutoStarBoundary = (key: 'shortMinutes'|'newDays'|'oldDays', value: string) => {
    const autoStars = { ...preferences.logic.autoStars, [key]: Number(value) };
    updateAppearancePreferences({ logic: { ...preferences.logic, autoStars } });
  };
  const setAutoStarThreshold = (mode: 'short'|'long', group: AutoStarGroup, key: keyof AutoStarThresholds, value: string) => {
    const autoStars = preferences.logic.autoStars;
    updateAppearancePreferences({ logic: { ...preferences.logic, autoStars: {
      ...autoStars,
      [mode]: { ...autoStars[mode], [group]: { ...autoStars[mode][group], [key]: value === '' ? 0 : Number(value) } },
    } } });
  };
  const setSpecialArtists = (specialArtists: string[]) => {
    const autoStars = { ...preferences.logic.autoStars, specialArtists };
    updateAppearancePreferences({ logic: { ...preferences.logic, autoStars } });
  };
  const addSpecialArtist = (rawName: string) => {
    const name = rawName.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (!name) return;
    const exists = preferences.logic.autoStars.specialArtists.some(item => item.toLocaleLowerCase('vi') === name.toLocaleLowerCase('vi'));
    if (!exists) setSpecialArtists([...preferences.logic.autoStars.specialArtists, name]);
    setSpecialArtistQuery('');
    setSpecialArtistResults([]);
  };
  const removeSpecialArtist = (name: string) => setSpecialArtists(preferences.logic.autoStars.specialArtists.filter(item => item !== name));
  const logicGroups: Array<{id:keyof AppearancePreferences['logic'];title:string;note:string;rows:Array<[string,string,string,number]>}> = [
    {id:'song',title:'Sao bài hát tự tính',note:'Từ lượt nghe nền + Last.fm; không dùng rating Apple Music',rows:[['white','Trắng','sao',5],['cyan','Cyan','sao',5],['sage','Sage','sao',5],['gold','Vàng nhạt','sao',5]]},
    {id:'artist',title:'Nghệ sĩ',note:'Mốc đạt màu theo tổng giờ nghe',rows:[['white','Trắng','giờ',1000],['cyan','Cyan','giờ',1000],['sage','Sage','giờ',1000],['gold','Vàng nhạt','giờ',1000],['purple','Tím','giờ',1000]]},
    {id:'album',title:'Album',note:'Mốc đạt màu theo tổng giờ nghe',rows:[['white','Trắng','giờ',1000],['cyan','Cyan','giờ',1000],['sage','Sage','giờ',1000],['gold','Vàng nhạt','giờ',1000]]},
    {id:'year',title:'Năm phát hành',note:'Dùng chung cho năm phát hành và năm thành lập ban nhạc',rows:[['green','Xanh lá','năm',3000],['gray','Xám','năm',3000],['cyan','Cyan','năm',3000],['sage','Sage','năm',3000],['gold','Vàng','năm',3000]]},
    {id:'added',title:'Ngày thêm vào thư viện',note:'Mốc chuyển màu theo số tháng đã thêm',rows:[['green','Xanh lá','tháng',240],['gray','Xám','tháng',240],['cyan','Cyan','tháng',240],['sage','Sage','tháng',240],['gold','Vàng','tháng',240]]},
    {id:'lastPlayed',title:'Last played (LP)',note:'Mốc chuyển màu theo thời gian đã trôi qua',rows:[['greenHours','Xanh lá','giờ',720],['sageHours','Sage','giờ',720],['amberMonths','Vàng chanh','tháng',120],['redMonths','Đỏ','tháng',120],['purpleMonths','Tím đậm','tháng',120]]},
    {id:'duration',title:'Thời lượng bài hát',note:'Mốc độ dài và giờ nghe tích lũy',rows:[['cyanMinutes','Cyan · độ dài','phút',240],['sageMinutes','Sage · độ dài','phút',240],['goldMinutes','Vàng · độ dài','phút',240],['purpleMinutes','Tím · độ dài','phút',240],['blueHours','Xanh dương · nghe','giờ',1000],['limeHours','Xanh lá · nghe','giờ',1000],['amberHours','Vàng · nghe','giờ',1000],['violetHours','Tím đậm · nghe','giờ',1000]]},
    {id:'collectionDuration',title:'Thời lượng album / playlist',note:'Mốc chuyển màu theo tổng số phút',rows:[['cyanMinutes','Cyan','phút',1440],['sageMinutes','Sage','phút',1440],['goldMinutes','Vàng','phút',1440],['purpleMinutes','Tím','phút',1440]]},
  ];
  const playlistTitleRows = [
    ['collect','Tên chứa Collect hoặc .1, không chứa MONO',null], ['best','Tên chứa Best',null],
    ['melodic','Tên chứa .7',null],
    ['high','Trung bình lượt nghe mỗi bài >','highAverage'],
    ['medium','Trung bình lượt nghe mỗi bài >','mediumAverage'],
    ['low','Trung bình lượt nghe mỗi bài >','lowAverage'],
    ['middle','Trung bình lượt nghe mỗi bài >','middleAverage'],
    ['entry','Trung bình lượt nghe mỗi bài >','entryAverage'],
    ['base','Trung bình lượt nghe mỗi bài >','baseAverage'],
    ['gray','Chứa _; từ riêng MP, YY, MM, WW, BXH; chứa reading, ALL TIME',null],
  ] as const;
  const logicTone=(key:string):AppearanceTone=>key==='teal'?'sage':key==='limeHours'?'green':key==='amberMonths'?'yellow':key==='redMonths'?'red':key==='purpleMonths'||key==='violetHours'?'violet':key.replace(/(Hours|Minutes|Months)$/,'') as AppearanceTone;
  const starKeys: Array<[keyof AutoStarThresholds,string]> = [['one','1★'],['two','2★'],['three','3★'],['four','4★'],['five','5★']];
  const starGroups: Array<[AutoStarGroup,string]> = [['new','Mới'],['mid','1–3 tháng'],['old','Trên 3 tháng'],['special','Đặc biệt']];
  const autoStarFormula = <div className="appearance-auto-stars">
    <div className="appearance-auto-stars-summary">
      <label>Bài ngắn dưới <span><input aria-label="Mốc bài ngắn" type="number" min={1} max={60} value={preferences.logic.autoStars.shortMinutes} onChange={event=>setAutoStarBoundary('shortMinutes',event.target.value)}/> phút</span></label>
      <label>Nhóm mới dưới <span><input aria-label="Mốc nhóm mới" type="number" min={1} max={3650} value={preferences.logic.autoStars.newDays} onChange={event=>setAutoStarBoundary('newDays',event.target.value)}/> ngày</span></label>
      <label>Nhóm cũ trên <span><input aria-label="Mốc nhóm cũ" type="number" min={1} max={3650} value={preferences.logic.autoStars.oldDays} onChange={event=>setAutoStarBoundary('oldDays',event.target.value)}/> ngày</span></label>
    </div>
    <div className="appearance-auto-stars-note">Tổng lượt = lượt nền + Last.fm. Tổng giờ = tổng lượt × thời lượng / 3600. Ô trống nghĩa là không có mức sao đó.</div>
    {starGroups.map(([group,label])=><section className="appearance-auto-star-group" key={group}>
      <header><strong>{label}</strong><small>{group==='special'?'Áp dụng cho nghệ sĩ đã chọn':group==='new'?`0–${preferences.logic.autoStars.newDays} ngày`:group==='mid'?`${preferences.logic.autoStars.newDays+1}–${preferences.logic.autoStars.oldDays} ngày`:`Trên ${preferences.logic.autoStars.oldDays} ngày`}</small></header>
      {group==='special'&&<div className="appearance-special-artists">
        <div className="appearance-special-artist-chips">
          {preferences.logic.autoStars.specialArtists.map(name=><span key={name}>{name}<button type="button" aria-label={`Bỏ ${name} khỏi nhóm đặc biệt`} onClick={()=>removeSpecialArtist(name)}>×</button></span>)}
          {!preferences.logic.autoStars.specialArtists.length&&<small>Chưa chọn nghệ sĩ.</small>}
        </div>
        <div className="appearance-special-artist-search">
          <input aria-label="Tìm nghệ sĩ đặc biệt" value={specialArtistQuery} onChange={event=>setSpecialArtistQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();addSpecialArtist(specialArtistQuery);}}} placeholder="Tìm hoặc nhập tên nghệ sĩ…"/>
          {specialArtistQuery.trim()&&<button type="button" onClick={()=>addSpecialArtist(specialArtistQuery)}>Thêm</button>}
        </div>
        {specialArtistQuery.trim().length>=2&&<div className="appearance-special-artist-results">
          {searchingSpecialArtists?<small>Đang tìm…</small>:specialArtistResults.length?specialArtistResults.map(name=><button type="button" key={name} onClick={()=>addSpecialArtist(name)}>{name}</button>):<small>Nhấn Thêm để dùng đúng tên đã nhập.</small>}
        </div>}
      </div>}
      {(['short','long'] as const).map(mode=><div className="appearance-auto-star-row" key={mode}>
        <span>{mode==='short'?`< ${preferences.logic.autoStars.shortMinutes} phút · lượt`:`≥ ${preferences.logic.autoStars.shortMinutes} phút · giờ`}</span>
        {starKeys.map(([key,star])=><label key={key}><b>{star}</b><input aria-label={`${label} ${mode==='short'?'lượt':'giờ'} ${star}`} type="number" min={0} max={100000} placeholder="—" value={preferences.logic.autoStars[mode][group][key] || ''} onChange={event=>setAutoStarThreshold(mode,group,key,event.target.value)}/></label>)}
      </div>)}
    </section>)}
    <div className="appearance-auto-stars-colors"><strong>Màu theo số sao</strong><small>Phần dưới chỉ đổi màu, không đổi kết quả tính sao.</small></div>
  </div>;
  const thresholdInput=(group:typeof logicGroups[number],key:string,max:number,unit:string)=><input className={`appearance-threshold-input appearance-threshold-input-${group.id}`} aria-label={`Mốc ${group.title} ${key}`} type="number" min={0} max={max} step={1} value={(preferences.logic[group.id] as any)[key]} onChange={event=>setLogic(group.id,key,event.target.value)} aria-description={unit}/>;
  const thresholdRange=(group:typeof logicGroups[number],index:number)=>{
    const [key,,unit,max]=group.rows[index];
    const value=Number((preferences.logic[group.id] as any)[key]);
    const previous=group.rows[index-1];
    const next=group.rows[index+1];
    const samePrevious=previous&&previous[2]===unit?Number((preferences.logic[group.id] as any)[previous[0]]):null;
    const sameNext=next&&next[2]===unit?Number((preferences.logic[group.id] as any)[next[0]]):null;
    if(group.id==='year')return <span className="appearance-threshold-range">Từ năm {thresholdInput(group,key,max,unit)} {index===0?'trở lên':<>đến trước {samePrevious}</>}</span>;
    if(group.id==='added')return <span className="appearance-threshold-range">{index===0?'Dưới ':<>Từ <b>{samePrevious}</b> đến dưới </>}{thresholdInput(group,key,max,unit)} tháng</span>;
    if(group.id==='lastPlayed'){
      const rule=preferences.logic.lastPlayed;
      if(key==='greenHours')return <span className="appearance-threshold-range">Dưới {thresholdInput(group,key,max,'giờ')} giờ</span>;
      if(key==='sageHours')return <span className="appearance-threshold-range">Từ <b>{rule.greenHours}</b> đến dưới {thresholdInput(group,key,max,'giờ')} giờ</span>;
      if(key==='amberMonths')return <span className="appearance-threshold-range">Từ {thresholdInput(group,key,max,'tháng')} đến dưới {thresholdInput(group,'redMonths',120,'tháng')} tháng</span>;
      if(key==='redMonths')return <span className="appearance-threshold-range">Từ <b>{rule.redMonths}</b> đến dưới {thresholdInput(group,'purpleMonths',120,'tháng')} tháng</span>;
      return <span className="appearance-threshold-range">Từ <b>{rule.purpleMonths}</b> tháng trở lên</span>;
    }
    const start=samePrevious==null?thresholdInput(group,key,max,unit):<b>{value}</b>;
    return <span className="appearance-threshold-range">Từ {start} {sameNext==null?<>{unit} trở lên</>:<>đến dưới {thresholdInput(group,next[0],next[3],unit)} {unit}</>}</span>;
  };

  return (
    <div className="card appearance-settings">
      <div className="appearance-settings-head">
        <div>
          <div className="title15">Màu metadata</div>
          <div className="sub13">Bảng màu và quy tắc đổi màu tự động</div>
        </div>
        <button type="button" className="appearance-reset" onClick={() => {
          updateAppearancePreferences({colors:DEFAULT_APPEARANCE_PREFERENCES.colors,logic:DEFAULT_APPEARANCE_PREFERENCES.logic});
        }}>Đặt lại</button>
      </div>
      <div className="appearance-color-heading">Màu semantic</div>
      <div className="appearance-color-grid">
        {APPEARANCE_TONES.map(tone => <label key={tone} className="appearance-color-control" aria-description={appearanceToneUsage[tone]}>
          <input className="appearance-color-picker" aria-label={`Màu ${appearanceToneLabels[tone]}`} type="color" value={preferences.colors[tone]} onChange={event => setColor(tone, event.target.value)} />
          <span><strong>{appearanceToneLabels[tone]}</strong><small>{appearanceToneUsage[tone]}</small></span>
        </label>)}
      </div>
      <div className="appearance-color-heading">Logic màu</div>
      <div className="appearance-logic-list">
        {logicGroups.map(group => <details className={`appearance-logic-group appearance-logic-group-${group.id}`} key={group.id}>
          <summary><span><strong>{group.title}</strong><small>{group.note}</small></span><b>›</b></summary>
          {group.id==='song'&&autoStarFormula}
          <div className="appearance-threshold-grid">
            {group.rows.map(([key,label],index) => <Fragment key={key}>
              {group.id==='lastPlayed'&&key==='amberMonths'&&<div className="appearance-threshold-control appearance-threshold-default" aria-description="Không đổi màu">
                <i className="appearance-threshold-swatch" style={{background:preferences.colors.gray}} aria-label="Màu mặc định"/>
                <span className="appearance-threshold-range">Từ <b>{preferences.logic.lastPlayed.sageHours}</b> giờ đến dưới <b>{preferences.logic.lastPlayed.amberMonths}</b> tháng · mặc định</span>
              </div>}
              <div className="appearance-threshold-control" aria-description={label}>
                <i className="appearance-threshold-swatch" style={{background:preferences.colors[logicTone(key)]}} aria-label={label}/>
                {thresholdRange(group,index)}
              </div>
            </Fragment>)}
            {(group.id==='year'||group.id==='added')&&<div className="appearance-threshold-control" aria-description="Tím">
              <i className="appearance-threshold-swatch" style={{background:preferences.colors.purple}} aria-label="Tím"/>
              <span className="appearance-threshold-range"><b>Tím</b> · {group.id==='year'?<>Trước năm <b>{preferences.logic.year.gold}</b></>:<>Từ <b>{preferences.logic.added.gold}</b> tháng trở lên</>}</span>
            </div>}
          </div>
        </details>)}
        <details className="appearance-logic-group appearance-logic-group-playlistName">
          <summary><span><strong>Tên playlist</strong><small>Màu theo tên và trung bình lượt nghe mỗi bài</small></span><b>›</b></summary>
          <div className="appearance-playlist-title-rules">
            <small>Xét từ trên xuống, dùng quy tắc đầu tiên khớp. Không phân biệt chữ hoa/thường.</small>
            {playlistTitleRows.map(([key,label,threshold])=><div className="appearance-title-rule" key={key} onKeyDown={event=>{if(event.key==='Escape'){setOpenTitleColor(null);event.currentTarget.querySelector<HTMLButtonElement>('.appearance-title-color-trigger')?.focus();}}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setOpenTitleColor(current=>current===key?null:current);}}>
              <div className="appearance-title-rule-row">
                <span>{label}{threshold&&<input type="number" min={0} max={100000} aria-label={`Ngưỡng tên playlist ${key}`} value={preferences.logic.playlistName[threshold]} onChange={event=>setLogic('playlistName',threshold,event.target.value)}/>}</span>
                <button type="button" className="appearance-title-color-trigger" aria-label={`Màu tên playlist: ${label}${threshold?` ${key}`:''}`} aria-expanded={openTitleColor===key} aria-controls={`playlist-title-palette-${key}`} title={preferences.logic.playlistName[key]==='default'?'Mặc định':appearanceToneLabels[preferences.logic.playlistName[key] as AppearanceTone]} onClick={()=>setOpenTitleColor(openTitleColor===key?null:key)}>
                  <i className={`appearance-title-color-dot ${preferences.logic.playlistName[key]==='default'?'is-default':''}`} style={{background:preferences.logic.playlistName[key]==='default'?undefined:preferences.colors[preferences.logic.playlistName[key] as AppearanceTone]}}/>
                </button>
              </div>
              {openTitleColor===key&&<div className="appearance-title-palette" id={`playlist-title-palette-${key}`} role="group" aria-label={`Chọn màu: ${label}`}>
                {(['default',...APPEARANCE_TONES] as const).map(tone=><button type="button" key={tone} aria-label={tone==='default'?'Mặc định':appearanceToneLabels[tone]} title={tone==='default'?'Mặc định':appearanceToneLabels[tone]} aria-pressed={preferences.logic.playlistName[key]===tone} onClick={event=>{
                  const trigger=event.currentTarget.closest('.appearance-title-rule')?.querySelector<HTMLButtonElement>('.appearance-title-color-trigger');
                  updateAppearancePreferences({logic:{...preferences.logic,playlistName:{...preferences.logic.playlistName,[key]:tone}}});setOpenTitleColor(null);trigger?.focus();
                }}><i className={`appearance-title-color-dot ${tone==='default'?'is-default':''}`} style={{background:tone==='default'?undefined:preferences.colors[tone]}}/></button>)}
              </div>}
            </div>)}
            <button type="button" className="appearance-reset" onClick={()=>updateAppearancePreferences({logic:{...preferences.logic,playlistName:DEFAULT_APPEARANCE_PREFERENCES.logic.playlistName}})}>Đặt lại màu tên playlist</button>
          </div>
        </details>
      </div>
    </div>
  );
}

const SECTION_LIST_KINDS: Record<string, ListItemKind | undefined> = {
  'today.artists':'artist','today.playlists':'playlist','today.albums':'album','today.topSongs':'song','today.recent':'song',
  'overview.artists':'artist','overview.albums':'album','overview.songs':'song','overview.playlists':'playlist',
  'details.playlist.tracks':'song','details.album.tracks':'song','details.album.similar':'album','details.artist.songs':'song','details.artist.albums':'album',
  'standalone.recent':'song','rankings.periodTop':'song','rankings.top100':'song',
};
const SECTION_LIMIT_KEYS: Partial<Record<string, InterfaceLimitKey>> = {
  'today.topSongs':'todayTopSongs','today.recent':'todayRecent','overview.artists':'overviewArtists','overview.albums':'overviewAlbums',
  'overview.songs':'overviewSongs','overview.playlists':'overviewPlaylists','overview.genres':'overviewGenres',
};
const SECTION_METADATA: Partial<Record<string,ListMetadataKey[]>> = {
  'today.artists':['plays','rank','rankChange'], 'overview.artists':['plays','listening','rank','lastPlayed','rankChange','tracks'],
  'today.playlists':['score','recency','tracks','plays','listening','rank','rankChange'], 'overview.playlists':['score','recency','tracks','plays','listening','rank','rankChange'],
};

function InterfaceSettings() {
  const [preferences, setPreferences] = useState<InterfacePreferences>(readInterfacePreferences);
  const [draggedMetadata,setDraggedMetadata]=useState<{target:string;index:number;key?:ListMetadataKey;hidden?:boolean;zone?:SongMetadataZone}|null>(null);
  const [draggedSection,setDraggedSection]=useState<{group:string;index:number}|null>(null);
  const [openSection,setOpenSection]=useState<string|null>(null);
  useEffect(() => subscribeInterfacePreferences(() => setPreferences(readInterfacePreferences())), []);
  const update = (patch: Partial<InterfacePreferences>) => setPreferences(updateInterfacePreferences(patch));
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= preferences.today.length) return;
    const today = [...preferences.today];
    [today[index], today[target]] = [today[target], today[index]];
    update({ today });
  };
  const updateSection = (index: number, patch: Partial<InterfacePreferences['today'][number]>) => {
    const today = preferences.today.map((section, sectionIndex) => sectionIndex === index ? { ...section, ...patch } : section);
    update({ today });
  };
  const moveSectionTo=(group:'today'|'overview'|keyof InterfacePreferences['details'],from:number,to:number)=>{
    if(from===to)return;
    if(group==='today'||group==='overview'){
      const sections=[...preferences[group]];const [item]=sections.splice(from,1);sections.splice(to,0,item);update({[group]:sections});return;
    }
    const sections=[...preferences.details[group]];const [item]=sections.splice(from,1);sections.splice(to,0,item);update({details:{...preferences.details,[group]:sections} as InterfacePreferences['details']});
  };
  const moveOverview = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= preferences.overview.length) return;
    const overview = [...preferences.overview];
    [overview[index], overview[target]] = [overview[target], overview[index]];
    update({ overview });
  };
  const updateOverview = (index: number, patch: Partial<InterfacePreferences['overview'][number]>) => update({
    overview: preferences.overview.map((section, sectionIndex) => sectionIndex === index ? { ...section, ...patch } : section),
  });
  const moveDetail = (group: keyof InterfacePreferences['details'], index: number, direction: -1 | 1) => {
    const target = index + direction;
    const sections = [...preferences.details[group]];
    if (target < 0 || target >= sections.length) return;
    [sections[index], sections[target]] = [sections[target], sections[index]];
    update({ details: { ...preferences.details, [group]: sections } as InterfacePreferences['details'] });
  };
  const updateDetail = (group: keyof InterfacePreferences['details'], index: number, patch: { label?: string; visible?: boolean }) => {
    const sections = preferences.details[group].map((section, sectionIndex) => sectionIndex === index ? { ...section, ...patch } : section);
    update({ details: { ...preferences.details, [group]: sections } as InterfacePreferences['details'] });
  };
  const moveList = (key: 'nowPlaying' | 'navigation', index: number, direction: -1 | 1) => {
    const target = index + direction;
    const sections = [...preferences[key]];
    if (target < 0 || target >= sections.length) return;
    [sections[index], sections[target]] = [sections[target], sections[index]];
    update({ [key]: sections });
  };
  const toggleList = (key: 'nowPlaying' | 'navigation', index: number) => {
    if (key === 'navigation' && preferences.navigation[index]?.id === 'settings') return;
    update({ [key]: preferences[key].map((section, sectionIndex) => sectionIndex === index ? { ...section, visible: !section.visible } : section) });
  };
  const updateNowPlayingVariant=(id:NowPlayingSectionId,variant:SongListVariantId)=>update({nowPlayingVariants:{...preferences.nowPlayingVariants,[id]:variant}});
  const detailGroups: Array<[keyof InterfacePreferences['details'], string]> = [
    ['playlist', 'Playlist'], ['album', 'Album'], ['artist', 'Nghệ sĩ'],
  ];
  
  
  const listKinds: Array<[ListItemKind,string]> = [['artist','Nghệ sĩ'],['playlist','Playlist']];
  const updateListDefault=(kind:ListItemKind,patch:Partial<ListDisplayPreference>)=>update({
    listDefaults:{...preferences.listDefaults,[kind]:{...preferences.listDefaults[kind],...patch}},
  });
  const toggleListMetadata=(kind:ListItemKind,key:ListMetadataKey)=>{
    const current=preferences.listDefaults[kind].metadata;
    updateListDefault(kind,{metadata:current.includes(key)?current.filter(item=>item!==key):[...current,key]});
  };
  const moveListMetadata=(kind:ListItemKind,from:number,to:number)=>{
    const metadata=[...preferences.listDefaults[kind].metadata];
    if(from<0||to<0||from>=metadata.length||to>=metadata.length||from===to)return;
    const [moved]=metadata.splice(from,1);metadata.splice(to,0,moved);
    updateListDefault(kind,{metadata});
  };
  const updateAlbumVariant=(id:AlbumListVariantId,patch:Partial<ListDisplayPreference>)=>update({
    albumVariants:{...preferences.albumVariants,[id]:{...preferences.albumVariants[id],...patch}},
  });
  const toggleAlbumVariantMetadata=(id:AlbumListVariantId,key:ListMetadataKey)=>{
    const current=preferences.albumVariants[id].metadata;
    updateAlbumVariant(id,{metadata:current.includes(key)?current.filter(item=>item!==key):[...current,key]});
  };
  const moveAlbumVariantMetadata=(id:AlbumListVariantId,from:number,to:number)=>{
    const metadata=[...preferences.albumVariants[id].metadata];
    if(from<0||to<0||from>=metadata.length||to>=metadata.length||from===to)return;
    const [moved]=metadata.splice(from,1);metadata.splice(to,0,moved);
    updateAlbumVariant(id,{metadata});
  };
  const updateSongVariant=(id:SongListVariantId,patch:Partial<ListDisplayPreference>)=>update({
    songVariants:{...preferences.songVariants,[id]:{...preferences.songVariants[id],...patch}},
  });
  const toggleSongVariantMetadata=(id:SongListVariantId,key:ListMetadataKey)=>{
    const zones=preferences.songVariantZones[id];
    if(preferences.songVariants[id].metadata.includes(key)){
      const next=Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,zones[zone].filter(item=>item!==key)])) as SongMetadataZones;
      update({songVariants:{...preferences.songVariants,[id]:{...preferences.songVariants[id],metadata:[...next.row1,...next.row2,...next.row3,...next.right]}},songVariantZones:{...preferences.songVariantZones,[id]:next}});
    }else moveSongVariantMetadata(id,key,defaultSongMetadataZone(id,key));
  };
  const moveSongVariantMetadata=(id:SongListVariantId,key:ListMetadataKey,toZone:SongMetadataZone,to?:number)=>{
    const current=preferences.songVariantZones[id];
    const next=Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,current[zone].filter(item=>item!==key)])) as SongMetadataZones;
    next[toZone].splice(Math.max(0,Math.min(to??next[toZone].length,next[toZone].length)),0,key);
    update({songVariants:{...preferences.songVariants,[id]:{...preferences.songVariants[id],metadata:[...next.row1,...next.row2,...next.row3,...next.right]}},songVariantZones:{...preferences.songVariantZones,[id]:next}});
  };
  const stepSongVariantMetadata=(id:SongListVariantId,key:ListMetadataKey,direction:-1|1)=>{
    const zones=preferences.songVariantZones[id];
    const ordered=(['row1','row2','row3','right'] as SongMetadataZone[]).flatMap(zone=>zones[zone].map((item,index)=>({item,zone,index})));
    const current=ordered.findIndex(item=>item.item===key),source=ordered[current],destination=ordered[current+direction];
    if(current<0||!destination)return;
    moveSongVariantMetadata(id,key,destination.zone,destination.index+(source.zone===destination.zone?0:1));
  };
  const linkedSectionKeys=(key:string)=>key==='today.topSongs'||key==='overview.songs'||key==='rankings.periodTop'
    ? ['today.topSongs','overview.songs','rankings.periodTop']
    : key==='today.recent'||key==='standalone.recent'
      ? ['today.recent','standalone.recent']
      : [key];
  const updateSectionOverride=(key:string,patch:Partial<SectionDisplayOverride>)=>{
    const sectionOverrides={...preferences.sectionOverrides};
    for(const target of linkedSectionKeys(key))sectionOverrides[target]={...(sectionOverrides[target]||{}),...patch};
    update({sectionOverrides});
  };
  const setSectionSongVariant=(key:string,variant:SongListVariantId)=>{
    const sectionOverrides={...preferences.sectionOverrides};
    for(const target of linkedSectionKeys(key)){
      const next={...(sectionOverrides[target]||{}),songVariant:variant};
      delete next.metadata;
      delete next.songZones;
      sectionOverrides[target]=next;
    }
    update({sectionOverrides});
  };
  const setSectionAlbumVariant=(key:string,variant:AlbumListVariantId)=>{
    const sectionOverrides={...preferences.sectionOverrides};
    const next={...(sectionOverrides[key]||{}),albumVariant:variant};
    delete next.metadata;
    delete next.albumRows;
    sectionOverrides[key]=next;
    update({sectionOverrides});
  };
  const sectionCount=(key:string)=>preferences.sectionOverrides[key]?.count??(SECTION_LIMIT_KEYS[key]?preferences.limits[SECTION_LIMIT_KEYS[key]!]:0);
  const setSectionCount=(key:string,value:number)=>{
    const count=Math.max(0,Math.min(100,Math.round(value)||0));
    const limitKey=SECTION_LIMIT_KEYS[key];
    update({
      limits:limitKey?{...preferences.limits,[limitKey]:count}:preferences.limits,
      sectionOverrides:{...preferences.sectionOverrides,[key]:{...(preferences.sectionOverrides[key]||{}),count}},
    });
  };
  const inlineSectionCount=(key:string)=>SECTION_LIST_KINDS[key]||SECTION_LIMIT_KEYS[key]?<label className="interface-section-count" aria-description="Số lượng mục trong section"><input type="number" min="0" max="100" value={sectionCount(key)} onChange={event=>setSectionCount(key,Number(event.target.value))}/><small>mục</small></label>:null;
  const metadataRow=(_kind:ListItemKind,index:number,lines:number)=>Math.min(Math.floor(index/3)+1,Math.max(1,lines));
  const resetSectionOverride=(key:string)=>{
    const sectionOverrides={...preferences.sectionOverrides};
    for(const target of linkedSectionKeys(key))delete sectionOverrides[target];
    update({sectionOverrides});
  };
  const sectionEditor=(key:string)=>{
    const kind=SECTION_LIST_KINDS[key];
    const override=preferences.sectionOverrides[key]||{};
    const limitKey=SECTION_LIMIT_KEYS[key];
    const count=sectionCount(key);
    if(!kind&&!limitKey)return <div className="interface-section-editor-empty">Section này không có danh sách để tùy chỉnh.</div>;
    const selectedSongVariant=kind==='song'?(override.songVariant||DEFAULT_SECTION_SONG_VARIANTS[key]||'1'):undefined;
    const selectedAlbumVariant=kind==='album'?(override.albumVariant||'standard'):undefined;
    const base=kind?(kind==='song'&&selectedSongVariant?preferences.songVariants[selectedSongVariant]:kind==='album'&&selectedAlbumVariant?preferences.albumVariants[selectedAlbumVariant]:preferences.listDefaults[kind]):null;
    const metadata=override.metadata??base?.metadata??[];
    const allowed=kind?(SECTION_METADATA[key]||LIST_METADATA_OPTIONS[kind].map(item=>item.id)):[];
    const labels=kind?new Map(LIST_METADATA_OPTIONS[kind].map(item=>[item.id,item.label])):new Map<ListMetadataKey,string>();
    const sectionSongZones=kind==='song'&&selectedSongVariant?(()=>{
      const source=override.songZones||preferences.songVariantZones[selectedSongVariant];
      const active=new Set(metadata);
      const zones=Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,source[zone].filter(item=>active.has(item))])) as SongMetadataZones;
      for(const item of metadata)if(!(['row1','row2','row3','right'] as SongMetadataZone[]).some(zone=>zones[zone].includes(item)))zones[defaultSongMetadataZone(selectedSongVariant,item)].push(item);
      return zones;
    })():null;
    const sectionAlbumRows=kind==='album'&&selectedAlbumVariant?(()=>{
      const active=new Set(metadata),seen=new Set<ListMetadataKey>();
      const source=override.albumRows||albumMetadataRows(selectedAlbumVariant,metadata);
      const rows=source.map(row=>row.filter(item=>active.has(item)&&!seen.has(item)&&!!seen.add(item)));
      while(rows.length<(selectedAlbumVariant==='ranking'?3:2))rows.push([]);
      for(const item of metadata)if(!seen.has(item))rows[Math.min(rows.length-1,selectedAlbumVariant==='ranking'&&(item==='listening'||item==='plays')?2:1)].push(item);
      return rows;
    })():null;
    const toggleMetadata=(id:ListMetadataKey)=>{
      const nextMetadata=metadata.includes(id)?metadata.filter(item=>item!==id):[...metadata,id];
      const patch:Partial<SectionDisplayOverride>={metadata:nextMetadata};
      if(sectionSongZones){
        const zones=Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,sectionSongZones[zone].filter(item=>nextMetadata.includes(item))])) as SongMetadataZones;
        if(!metadata.includes(id)&&selectedSongVariant)zones[defaultSongMetadataZone(selectedSongVariant,id)].push(id);
        patch.songZones=zones;
      }
      if(sectionAlbumRows&&selectedAlbumVariant){
        const rows=sectionAlbumRows.map(row=>row.filter(item=>nextMetadata.includes(item)));
        if(!metadata.includes(id)){
          const defaults=albumMetadataRows(selectedAlbumVariant,[id]);
          const target=Math.max(0,defaults.findIndex(row=>row.includes(id)));
          rows[Math.min(target,rows.length-1)].push(id);
        }
        patch.albumRows=rows;
      }
      updateSectionOverride(key,patch);
    };
    const moveSectionSongMetadata=(id:ListMetadataKey,toZone:SongMetadataZone,to?:number)=>{
      if(!sectionSongZones)return;
      const zones=Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,sectionSongZones[zone].filter(item=>item!==id)])) as SongMetadataZones;
      zones[toZone].splice(Math.max(0,Math.min(to??zones[toZone].length,zones[toZone].length)),0,id);
      updateSectionOverride(key,{metadata:[...zones.row1,...zones.row2,...zones.row3,...zones.right],songZones:zones});
    };
    const stepSectionSongMetadata=(id:ListMetadataKey,direction:-1|1)=>{
      if(!sectionSongZones)return;
      const ordered=(['row1','row2','row3','right'] as SongMetadataZone[]).flatMap(zone=>sectionSongZones[zone].map((item,index)=>({item,zone,index})));
      const current=ordered.findIndex(item=>item.item===id),source=ordered[current],destination=ordered[current+direction];
      if(current<0||!destination)return;
      moveSectionSongMetadata(id,destination.zone,destination.index+(source.zone===destination.zone?0:1));
    };
    const moveMetadata=(from:number,to:number)=>{const next=[...metadata];const [item]=next.splice(from,1);next.splice(to,0,item);updateSectionOverride(key,{metadata:next});};
    const moveSectionAlbumMetadata=(id:ListMetadataKey,toRow:number,to?:number)=>{
      if(!sectionAlbumRows)return;
      const rows=sectionAlbumRows.map(row=>row.filter(item=>item!==id));
      rows[toRow].splice(Math.max(0,Math.min(to??rows[toRow].length,rows[toRow].length)),0,id);
      updateSectionOverride(key,{metadata:rows.flat(),albumRows:rows});
    };
    const stepSectionAlbumMetadata=(id:ListMetadataKey,direction:-1|1)=>{
      if(!sectionAlbumRows)return;
      const ordered=sectionAlbumRows.flatMap((row,rowIndex)=>row.map((item,index)=>({item,rowIndex,index})));
      const current=ordered.findIndex(item=>item.item===id),source=ordered[current],destination=ordered[current+direction];
      if(current<0||!destination)return;
      moveSectionAlbumMetadata(id,destination.rowIndex,destination.index+(source.rowIndex===destination.rowIndex?0:1));
    };
    return <div className="interface-section-editor">
      <div className="interface-section-editor-grid">
        <label><span>Số lượng</span><span className="appearance-number"><button type="button" onClick={()=>setSectionCount(key,count-1)}>−</button><input type="number" min="0" max="100" value={count} onChange={event=>setSectionCount(key,Number(event.target.value))}/><button type="button" onClick={()=>setSectionCount(key,count+1)}>+</button></span></label>
        <label><span>Kiểu hiển thị</span><select value={override.display||'default'} onChange={event=>updateSectionOverride(key,{display:event.target.value as SectionDisplayOverride['display']})}><option value="default">Mặc định</option><option value="compact">Gọn</option><option value="comfortable">Thoáng</option></select></label>
        <label><span>Sắp xếp</span><select value={override.sort||'default'} onChange={event=>updateSectionOverride(key,{sort:event.target.value as SectionDisplayOverride['sort']})}><option value="default">Mặc định</option><option value="title">Tên</option><option value="plays">Lượt nghe</option><option value="recent">Lần nghe cuối</option></select></label>
      </div>
      {kind&&<>
        {kind==='song'&&<div className="interface-song-template-picker">
          <div><strong>Mẫu song row chuẩn</strong><span>Chọn mẫu trước, sau đó thêm hoặc ẩn metadata riêng cho section</span></div>
          <select aria-label="Mẫu song row chuẩn" value={selectedSongVariant} onChange={event=>setSectionSongVariant(key,event.target.value as SongListVariantId)}>
            {SONG_LIST_VARIANTS.map(variant=><option value={variant.id} key={variant.id}>{variant.id} · {variant.name}</option>)}
          </select>
        </div>}
        {kind==='album'&&selectedAlbumVariant&&<div className="interface-song-template-picker interface-album-template-picker">
          <div><strong>Mẫu album</strong><span>Chọn mẫu trước, sau đó thêm hoặc ẩn metadata riêng cho section</span></div>
          <select aria-label="Mẫu album" value={selectedAlbumVariant} onChange={event=>setSectionAlbumVariant(key,event.target.value as AlbumListVariantId)}>
            {ALBUM_LIST_VARIANTS.map(variant=><option value={variant.id} key={variant.id}>{variant.name}</option>)}
          </select>
        </div>}
        <div className="interface-list-subhead"><strong>Metadata hiển thị</strong><span>{kind==='song'?'Kéo giữa các vùng để đổi vị trí':kind==='album'?'Theo đúng từng hàng thực tế':'Thứ tự từ trái sang phải'}</span></div>
        {kind==='song'&&sectionSongZones?<div className="interface-metadata-zones interface-section-metadata-zones">
          {([['row1','Hàng 1'],['row2','Hàng 2'],['row3','Hàng 3'],['right','Góc phải']] as Array<[SongMetadataZone,string]>).map(([zone,zoneLabel])=><section className={`interface-metadata-zone interface-metadata-zone-${zone}`} key={zone} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();if(draggedMetadata?.target===`section:${key}`&&draggedMetadata.key)moveSectionSongMetadata(draggedMetadata.key,zone);setDraggedMetadata(null);}}>
            <header><strong>{zoneLabel}</strong><span>{sectionSongZones[zone].length} mục</span></header>
            <div className="interface-metadata-order">{sectionSongZones[zone].map((id,index)=><div className="interface-metadata-row" draggable key={id} onDragStart={()=>setDraggedMetadata({target:`section:${key}`,index,key:id,zone})} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();event.stopPropagation();if(draggedMetadata?.target===`section:${key}`&&draggedMetadata.key)moveSectionSongMetadata(draggedMetadata.key,zone,index);setDraggedMetadata(null);}} onDragEnd={()=>setDraggedMetadata(null)}>
              <span className="interface-drag-handle" aria-hidden="true">☰</span><span className="interface-metadata-name">{labels.get(id)||id}</span><span className="interface-mobile-reorder"><button type="button" onClick={()=>stepSectionSongMetadata(id,-1)} aria-label={`Đưa ${labels.get(id)||id} lên`}>↑</button><button type="button" onClick={()=>stepSectionSongMetadata(id,1)} aria-label={`Đưa ${labels.get(id)||id} xuống`}>↓</button></span><button type="button" onClick={()=>toggleMetadata(id)} aria-label={`Ẩn ${labels.get(id)||id}`}>−</button>
            </div>)}{!sectionSongZones[zone].length&&<div className="interface-metadata-zone-empty">Thả metadata vào đây</div>}</div>
          </section>)}
        </div>:kind==='album'&&sectionAlbumRows?<div className="interface-metadata-zones interface-album-metadata-zones interface-section-album-metadata-zones">
          {sectionAlbumRows.map((row,rowIndex)=><section className={`interface-metadata-zone interface-album-metadata-row-${rowIndex+1}`} key={rowIndex}>
            <header><strong>Hàng {rowIndex+1}</strong><span>{row.length} mục</span></header>
            <div className="interface-metadata-order">
              {row.map((id,rowPosition)=>{const ordered=sectionAlbumRows.flat(),flatPosition=ordered.indexOf(id);return <div className="interface-metadata-row" draggable key={id} onDragStart={()=>setDraggedMetadata({target:`section:${key}`,index:metadata.indexOf(id),key:id})} onDragOver={event=>event.preventDefault()} onDrop={()=>{if(draggedMetadata?.target===`section:${key}`&&draggedMetadata.key)moveSectionAlbumMetadata(draggedMetadata.key,rowIndex,rowPosition);setDraggedMetadata(null);}} onDragEnd={()=>setDraggedMetadata(null)}>
                <span className="interface-drag-handle" aria-hidden="true">☰</span><span className="interface-metadata-name">{labels.get(id)||id}</span><span className="interface-mobile-reorder"><button type="button" disabled={flatPosition===0} onClick={()=>stepSectionAlbumMetadata(id,-1)} aria-label={`Đưa ${labels.get(id)||id} lên`}>↑</button><button type="button" disabled={flatPosition===ordered.length-1} onClick={()=>stepSectionAlbumMetadata(id,1)} aria-label={`Đưa ${labels.get(id)||id} xuống`}>↓</button></span><button type="button" onClick={()=>toggleMetadata(id)} aria-label={`Ẩn ${labels.get(id)||id}`}>−</button>
              </div>})}
              {!row.length&&<div className="interface-metadata-zone-empty">Không có metadata</div>}
            </div>
          </section>)}
        </div>:<div className="interface-metadata-order">
          {metadata.filter(id=>allowed.includes(id)).map((id,index)=><div className="interface-metadata-row" draggable key={id} onDragStart={()=>setDraggedMetadata({target:`section:${key}`,index})} onDragOver={event=>event.preventDefault()} onDrop={()=>{if(draggedMetadata?.target===`section:${key}`)moveMetadata(draggedMetadata.index,index);setDraggedMetadata(null);}} onDragEnd={()=>setDraggedMetadata(null)}>
            <span className="interface-drag-handle" aria-hidden="true">☰</span><span className="interface-metadata-name">{labels.get(id)||id}</span><button type="button" onClick={()=>toggleMetadata(id)} aria-label={`Ẩn ${labels.get(id)||id}`}>−</button>
          </div>)}
        </div>}
        <div className="interface-metadata-hidden">{allowed.filter(id=>!metadata.includes(id)).map(id=><button type="button" key={id} onClick={()=>toggleMetadata(id)}>+ {labels.get(id)||id}</button>)}</div>
        <div className="interface-list-subhead"><strong>Kiểu chữ và khoảng cách</strong><span>Trống = dùng mặc định</span></div>
        <div className="interface-list-numbers">
          {([['titleSize','Cỡ tên chính','px',11,22],['metadataSize','Cỡ metadata','px',8,16],['maxMetadataLines','Dòng metadata','dòng',1,4],['rowHeight','Chiều cao hàng','px',0,120],['rowGap','Khoảng cách hàng','px',0,24]] as const).map(([field,label,unit,min,max])=><label key={field}><span>{label}</span><span className="appearance-number"><input type="number" min={min} max={max} placeholder={String(base?.[field]??'')} value={override[field]??''} onChange={event=>updateSectionOverride(key,{[field]:event.target.value===''?undefined:Number(event.target.value)})}/><b>{unit}</b></span></label>)}
        </div>
      </>}
      <button type="button" className="interface-list-reset" onClick={()=>resetSectionOverride(key)}>Khôi phục mặc định section</button>
    </div>;
  };
  return <>
      <div className="card interface-list-defaults">
        <div className="appearance-settings-head">
          <div><div className="title15">Mặc định danh sách</div><div className="sub13">Áp dụng toàn app khi section không ghi đè</div></div>
        </div>
        <div className="interface-list-kind-stack">
          {SONG_LIST_VARIANTS.map(variant=>{const value=preferences.songVariants[variant.id];const zones=preferences.songVariantZones[variant.id];const allowed=LIST_METADATA_OPTIONS.song.map(item=>item.id);const labels=new Map(LIST_METADATA_OPTIONS.song.map(item=>[item.id,item.label]));const target=`song-variant:${variant.id}`;return <details className="interface-list-kind interface-song-variant" key={variant.id}>
            <summary><span><b>{variant.id}</b> · {variant.name}</span><small>{value.rowHeight}px · {value.metadataSize}px metadata</small></summary>
            <div className="interface-list-kind-body">
              <div className="interface-song-variant-usage">{variant.usage}</div>
              <div className="interface-list-subhead"><strong>Metadata hiển thị</strong><span>Kéo giữa ba vùng để đổi vị trí</span></div>
              <div className="interface-metadata-zones">
                {([['row1','Hàng 1'],['row2','Hàng 2'],['row3','Hàng 3'],['right','Góc phải']] as Array<[SongMetadataZone,string]>).map(([zone,zoneLabel])=><section className={`interface-metadata-zone interface-metadata-zone-${zone}`} data-zone={zone} key={zone}
                  onDragOver={event=>event.preventDefault()}
                  onDrop={event=>{event.preventDefault();if(draggedMetadata?.target===target&&draggedMetadata.key)moveSongVariantMetadata(variant.id,draggedMetadata.key,zone);setDraggedMetadata(null);}}>
                  <header><strong>{zoneLabel}</strong><span>{zones[zone].length} mục</span></header>
                  <div className="interface-metadata-order">
                    {zones[zone].map((key,index)=><div className="interface-metadata-row" draggable key={key}
                      onDragStart={()=>setDraggedMetadata({target,index,key,zone})}
                      onDragOver={event=>event.preventDefault()}
                      onDrop={event=>{event.preventDefault();event.stopPropagation();if(draggedMetadata?.target===target&&draggedMetadata.key)moveSongVariantMetadata(variant.id,draggedMetadata.key,zone,index);setDraggedMetadata(null);}}
                      onDragEnd={()=>setDraggedMetadata(null)}>
                      <span className="interface-drag-handle" aria-hidden="true">☰</span><span className="interface-metadata-name">{labels.get(key)||key}</span><span className="interface-mobile-reorder"><button type="button" onClick={()=>stepSongVariantMetadata(variant.id,key,-1)} aria-label={`Đưa ${labels.get(key)||key} lên`}>↑</button><button type="button" onClick={()=>stepSongVariantMetadata(variant.id,key,1)} aria-label={`Đưa ${labels.get(key)||key} xuống`}>↓</button></span>
                      <button type="button" aria-label={`Ẩn ${labels.get(key)||key}`} onClick={()=>toggleSongVariantMetadata(variant.id,key)}>−</button>
                    </div>)}
                    {!zones[zone].length&&<div className="interface-metadata-zone-empty">Thả metadata vào đây</div>}
                  </div>
                </section>)}
              </div>
              <div className="interface-list-subhead interface-metadata-available-head"><strong>Metadata có thể thêm</strong><span>Kéo lên để thêm</span></div>
              <div className="interface-metadata-hidden" onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();if(draggedMetadata?.target===target&&!draggedMetadata.hidden&&draggedMetadata.key)toggleSongVariantMetadata(variant.id,draggedMetadata.key);setDraggedMetadata(null);}}>
                {LIST_METADATA_OPTIONS.song.filter(item=>allowed.includes(item.id)&&!value.metadata.includes(item.id)).map(item=><button type="button" draggable key={item.id}
                  onDragStart={()=>setDraggedMetadata({target,index:-1,key:item.id,hidden:true})}
                  onDragEnd={()=>setDraggedMetadata(null)}
                  onClick={()=>moveSongVariantMetadata(variant.id,item.id,defaultSongMetadataZone(variant.id,item.id))}>☰ + {item.label}</button>)}
                {!allowed.some(id=>!value.metadata.includes(id))&&<span className="interface-metadata-empty">Không còn metadata ẩn</span>}
              </div>
              <div className="interface-list-subhead"><strong>Kiểu chữ và khoảng cách</strong></div>
              <div className="interface-list-numbers">
                <label><span>Cỡ tên chính</span><span className="appearance-number"><input type="number" min="11" max="22" value={value.titleSize} onChange={event=>updateSongVariant(variant.id,{titleSize:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Cỡ metadata</span><span className="appearance-number"><input type="number" min="8" max="16" value={value.metadataSize} onChange={event=>updateSongVariant(variant.id,{metadataSize:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Dòng metadata</span><span className="appearance-number"><input type="number" min="1" max="4" value={value.maxMetadataLines} onChange={event=>updateSongVariant(variant.id,{maxMetadataLines:Number(event.target.value)})}/><b>dòng</b></span></label>
                <label><span>Chiều cao hàng</span><span className="appearance-number"><input type="number" min="0" max="120" value={value.rowHeight} onChange={event=>updateSongVariant(variant.id,{rowHeight:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Khoảng cách hàng</span><span className="appearance-number"><input type="number" min="0" max="24" value={value.rowGap} onChange={event=>updateSongVariant(variant.id,{rowGap:Number(event.target.value)})}/><b>px</b></span></label>
              </div>
              <button type="button" className="interface-list-reset" onClick={()=>update({songVariants:{...preferences.songVariants,[variant.id]:DEFAULT_SONG_LIST_VARIANTS[variant.id]},songVariantZones:{...preferences.songVariantZones,[variant.id]:Object.fromEntries((['row1','row2','row3','right'] as SongMetadataZone[]).map(zone=>[zone,[...SONG_VARIANT_DEFAULT_ZONES[variant.id][zone]]])) as SongMetadataZones}})}>Khôi phục biến thể {variant.id}</button>
            </div>
          </details>})}
          {ALBUM_LIST_VARIANTS.map((variant,index)=>{const value=preferences.albumVariants[variant.id];const labels=new Map(LIST_METADATA_OPTIONS.album.map(item=>[item.id,item.label]));const target=`album-variant:${variant.id}`;const titleKeys=new Set<ListMetadataKey>(['index','title']);const metricKeys=new Set<ListMetadataKey>(['listening','plays']);const metadataRows=variant.id==='ranking'?[value.metadata.filter(key=>titleKeys.has(key)),value.metadata.filter(key=>!titleKeys.has(key)&&!metricKeys.has(key)),value.metadata.filter(key=>metricKeys.has(key))]:[value.metadata.filter(key=>titleKeys.has(key)),value.metadata.filter(key=>!titleKeys.has(key))];return <details className="interface-list-kind interface-album-variant" key={variant.id}>
            <summary><span><b>{String.fromCharCode(65+index)}</b> · {variant.name}</span><small>{variant.id==='ranking'?'3 hàng':'2 hàng'}</small></summary>
            <div className="interface-list-kind-body">
              <div className="interface-song-variant-usage">{variant.usage}</div>
              <div className="interface-list-subhead"><strong>Cấu trúc album</strong><span>Giống tile thực tế</span></div>
              <div className="interface-metadata-zones interface-album-metadata-zones">
                {metadataRows.map((row,rowIndex)=><section className={`interface-metadata-zone interface-album-metadata-row-${rowIndex+1}`} key={rowIndex}>
                  <header><strong>Hàng {rowIndex+1}</strong><span>{row.length} metadata</span></header>
                  <div className="interface-metadata-order">
                    {row.map((key,rowPosition)=>{const metadataIndex=value.metadata.indexOf(key);const previous=row[rowPosition-1],next=row[rowPosition+1];return <div className="interface-metadata-row" draggable key={key}
                      onDragStart={()=>setDraggedMetadata({target,index:metadataIndex})}
                      onDragOver={event=>event.preventDefault()}
                      onDrop={()=>{if(draggedMetadata?.target===target)moveAlbumVariantMetadata(variant.id,draggedMetadata.index,metadataIndex);setDraggedMetadata(null);}}
                      onDragEnd={()=>setDraggedMetadata(null)}>
                      <span className="interface-drag-handle" aria-hidden="true">☰</span><span className="interface-metadata-name">{labels.get(key)||key}</span><span className="interface-mobile-reorder"><button type="button" disabled={!previous} onClick={()=>previous&&moveAlbumVariantMetadata(variant.id,metadataIndex,value.metadata.indexOf(previous))} aria-label={`Đưa ${labels.get(key)||key} lên`}>↑</button><button type="button" disabled={!next} onClick={()=>next&&moveAlbumVariantMetadata(variant.id,metadataIndex,value.metadata.indexOf(next))} aria-label={`Đưa ${labels.get(key)||key} xuống`}>↓</button></span>
                      <button type="button" aria-label={`Ẩn ${labels.get(key)||key}`} onClick={()=>toggleAlbumVariantMetadata(variant.id,key)}>−</button>
                    </div>})}
                    {!row.length&&<div className="interface-metadata-zone-empty">Chưa có metadata</div>}
                  </div>
                </section>)}
              </div>
              <div className="interface-metadata-hidden">
                {LIST_METADATA_OPTIONS.album.filter(item=>!value.metadata.includes(item.id)).map(item=><button type="button" key={item.id} onClick={()=>toggleAlbumVariantMetadata(variant.id,item.id)}>+ {item.label}</button>)}
              </div>
              <div className="interface-list-subhead"><strong>Kiểu chữ và khoảng cách</strong></div>
              <div className="interface-list-numbers">
                <label><span>Cỡ tên chính</span><span className="appearance-number"><input type="number" min="11" max="22" value={value.titleSize} onChange={event=>updateAlbumVariant(variant.id,{titleSize:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Cỡ metadata</span><span className="appearance-number"><input type="number" min="8" max="16" value={value.metadataSize} onChange={event=>updateAlbumVariant(variant.id,{metadataSize:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Chiều cao hàng</span><span className="appearance-number"><input type="number" min="0" max="120" value={value.rowHeight} onChange={event=>updateAlbumVariant(variant.id,{rowHeight:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Khoảng cách hàng</span><span className="appearance-number"><input type="number" min="0" max="24" value={value.rowGap} onChange={event=>updateAlbumVariant(variant.id,{rowGap:Number(event.target.value)})}/><b>px</b></span></label>
              </div>
              <button type="button" className="interface-list-reset" onClick={()=>update({albumVariants:{...preferences.albumVariants,[variant.id]:DEFAULT_ALBUM_LIST_VARIANTS[variant.id]}})}>Khôi phục {variant.name}</button>
            </div>
          </details>})}
          {listKinds.map(([kind,label])=>{const value=preferences.listDefaults[kind];const labels=new Map(LIST_METADATA_OPTIONS[kind].map(item=>[item.id,item.label]));return <details className="interface-list-kind" key={kind}>
            <summary><span>{label}</span><small>{value.metadata.length} metadata · {value.maxMetadataLines} dòng</small></summary>
            <div className="interface-list-kind-body">
              <div className="interface-list-subhead"><strong>Metadata hiển thị</strong><span>Thứ tự từ trái sang phải</span></div>
              <div className="interface-metadata-order">
                {value.metadata.map((key,index)=><div className="interface-metadata-row" draggable key={key}
                  onDragStart={()=>setDraggedMetadata({target:kind,index})}
                  onDragOver={event=>event.preventDefault()}
                  onDrop={()=>{if(draggedMetadata?.target===kind)moveListMetadata(kind,draggedMetadata.index,index);setDraggedMetadata(null);}}
                  onDragEnd={()=>setDraggedMetadata(null)}>
                  <span className="interface-drag-handle" aria-hidden="true">☰</span><span className="interface-metadata-name">{labels.get(key)||key}<small>Hàng {metadataRow(kind,index,value.maxMetadataLines)}</small></span><span className="interface-mobile-reorder"><button type="button" onClick={()=>moveListMetadata(kind,index,index-1)} aria-label={`Đưa ${labels.get(key)||key} lên`}>↑</button><button type="button" onClick={()=>moveListMetadata(kind,index,index+1)} aria-label={`Đưa ${labels.get(key)||key} xuống`}>↓</button></span>
                  <button type="button" aria-label={`Ẩn ${labels.get(key)||key}`} onClick={()=>toggleListMetadata(kind,key)}>−</button>
                </div>)}
              </div>
              <div className="interface-metadata-hidden">
                {LIST_METADATA_OPTIONS[kind].filter(item=>!value.metadata.includes(item.id)).map(item=><button type="button" key={item.id} onClick={()=>toggleListMetadata(kind,item.id)}>+ {item.label}</button>)}
              </div>
              <div className="interface-list-subhead"><strong>Kiểu chữ và khoảng cách</strong></div>
              <div className="interface-list-numbers">
                <label><span>Cỡ tên chính</span><span className="appearance-number"><input type="number" min="11" max="22" value={value.titleSize} onChange={event=>updateListDefault(kind,{titleSize:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Cỡ metadata</span><span className="appearance-number"><input type="number" min="8" max="16" value={value.metadataSize} onChange={event=>updateListDefault(kind,{metadataSize:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Dòng metadata</span><span className="appearance-number"><input type="number" min="1" max="4" value={value.maxMetadataLines} onChange={event=>updateListDefault(kind,{maxMetadataLines:Number(event.target.value)})}/><b>dòng</b></span></label>
                <label><span>Chiều cao hàng</span><span className="appearance-number"><input type="number" min="0" max="120" value={value.rowHeight} onChange={event=>updateListDefault(kind,{rowHeight:Number(event.target.value)})}/><b>px</b></span></label>
                <label><span>Khoảng cách hàng</span><span className="appearance-number"><input type="number" min="0" max="24" value={value.rowGap} onChange={event=>updateListDefault(kind,{rowGap:Number(event.target.value)})}/><b>px</b></span></label>
              </div>
              <button type="button" className="interface-list-reset" onClick={()=>updateListDefault(kind,DEFAULT_LIST_DISPLAY[kind])}>Khôi phục mặc định</button>
            </div>
          </details>})}
        </div>
      </div>
      <div className="card interface-section-settings">
        <div className="appearance-settings-head">
          <div><div className="title15">Trang Hôm nay</div><div className="sub13">Ẩn, đổi tên và sắp xếp section</div></div>
        </div>
        <div className="interface-section-list">
          {preferences.today.map((section, index) => {const key=`today.${section.id}`;return <div className="interface-section-item" key={section.id} onDragOver={event=>event.preventDefault()} onDrop={()=>{if(draggedSection?.group==='today')moveSectionTo('today',draggedSection.index,index);setDraggedSection(null);}}><div className={`interface-section-row has-editor${SECTION_LIST_KINDS[key]||SECTION_LIMIT_KEYS[key]?'':' no-count'}`}>
            <span className="interface-drag-handle" draggable onDragStart={()=>setDraggedSection({group:'today',index})} onDragEnd={()=>setDraggedSection(null)} aria-label={`Kéo ${section.label}`}>☰</span>
            <button type="button" className={`interface-visibility${section.visible ? ' on' : ''}`} aria-label={`${section.visible ? 'Ẩn' : 'Hiện'} ${section.label}`} aria-pressed={section.visible} onClick={() => updateSection(index, { visible: !section.visible })}><span /></button>
            <input aria-label={`Tên section ${section.label}`} defaultValue={section.label} key={`${section.id}:${section.label}`} onBlur={event => updateSection(index, { label: event.target.value })} />
            {inlineSectionCount(key)}
            <div className="interface-order-buttons">
              <button type="button" aria-description="Đưa lên" aria-label={`Đưa ${section.label} lên`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
              <button type="button" aria-description="Đưa xuống" aria-label={`Đưa ${section.label} xuống`} disabled={index === preferences.today.length - 1} onClick={() => move(index, 1)}>↓</button>
            </div>
            <button type="button" className={`interface-section-expand${openSection===key?' on':''}`} aria-label={`Tùy chỉnh ${section.label}`} aria-expanded={openSection===key} onClick={()=>setOpenSection(openSection===key?null:key)}>›</button>
          </div>{openSection===key&&sectionEditor(key)}</div>})}
        </div>
      </div>
      <div className="card interface-section-settings">
        <div className="appearance-settings-head">
          <div><div className="title15">Trang Thống kê</div><div className="sub13">Tháng, Năm và All time</div></div>
        </div>
        <div className="interface-section-list">
          {preferences.overview.map((section, index) => {const key=`overview.${section.id}`;return <div className="interface-section-item" key={section.id} onDragOver={event=>event.preventDefault()} onDrop={()=>{if(draggedSection?.group==='overview')moveSectionTo('overview',draggedSection.index,index);setDraggedSection(null);}}><div className={`interface-section-row has-editor${SECTION_LIST_KINDS[key]||SECTION_LIMIT_KEYS[key]?'':' no-count'}`}>
            <span className="interface-drag-handle" draggable onDragStart={()=>setDraggedSection({group:'overview',index})} onDragEnd={()=>setDraggedSection(null)} aria-label={`Kéo ${section.label}`}>☰</span>
            <button type="button" className={`interface-visibility${section.visible ? ' on' : ''}`} aria-label={`${section.visible ? 'Ẩn' : 'Hiện'} ${section.label}`} aria-pressed={section.visible} onClick={() => updateOverview(index, { visible: !section.visible })}><span /></button>
            <input aria-label={`Tên section ${section.label}`} defaultValue={section.label} key={`${section.id}:${section.label}`} onBlur={event => updateOverview(index, { label: event.target.value })} />
            {inlineSectionCount(key)}
            <div className="interface-order-buttons">
              <button type="button" aria-description="Đưa lên" aria-label={`Đưa ${section.label} lên`} disabled={index === 0} onClick={() => moveOverview(index, -1)}>↑</button>
              <button type="button" aria-description="Đưa xuống" aria-label={`Đưa ${section.label} xuống`} disabled={index === preferences.overview.length - 1} onClick={() => moveOverview(index, 1)}>↓</button>
            </div>
            <button type="button" className={`interface-section-expand${openSection===key?' on':''}`} aria-label={`Tùy chỉnh ${section.label}`} aria-expanded={openSection===key} onClick={()=>setOpenSection(openSection===key?null:key)}>›</button>
          </div>{openSection===key&&sectionEditor(key)}</div>})}
          <div className="interface-section-item interface-linked-page-item">
            <div className="interface-section-row interface-linked-page-row">
              <span className="interface-section-name"><strong>Top 100 Song</strong><small>Trang xếp hạng trong thanh bên</small></span>
              <button type="button" className={`interface-section-expand${openSection==='rankings.top100'?' on':''}`} aria-label="Tùy chỉnh Top 100 Song" aria-expanded={openSection==='rankings.top100'} onClick={()=>setOpenSection(openSection==='rankings.top100'?null:'rankings.top100')}>›</button>
            </div>
            {openSection==='rankings.top100'&&sectionEditor('rankings.top100')}
          </div>
        </div>
      </div>
      {detailGroups.map(([group, label]) => <div className="card interface-section-settings" key={group}>
        <div className="appearance-settings-head">
          <div><div className="title15">Chi tiết {label}</div><div className="sub13">Ẩn và sắp xếp section</div></div>
        </div>
        <div className="interface-section-list">
          {preferences.details[group].map((section, index) => {const key=`details.${group}.${section.id}`;return <div className="interface-section-item" key={section.id} onDragOver={event=>event.preventDefault()} onDrop={()=>{if(draggedSection?.group===group)moveSectionTo(group,draggedSection.index,index);setDraggedSection(null);}}><div className={`interface-section-row has-editor${SECTION_LIST_KINDS[key]||SECTION_LIMIT_KEYS[key]?'':' no-count'}`}>
            <span className="interface-drag-handle" draggable onDragStart={()=>setDraggedSection({group,index})} onDragEnd={()=>setDraggedSection(null)} aria-label={`Kéo ${section.label}`}>☰</span>
            <button type="button" className={`interface-visibility${section.visible ? ' on' : ''}`} aria-label={`${section.visible ? 'Ẩn' : 'Hiện'} ${section.label}`} aria-pressed={section.visible} onClick={() => updateDetail(group, index, { visible: !section.visible })}><span /></button>
            <input aria-label={`Tên section ${section.label}`} defaultValue={section.label} key={`${group}:${section.id}:${section.label}`} onBlur={event=>updateDetail(group,index,{label:event.target.value})}/>
            {inlineSectionCount(key)}
            <div className="interface-order-buttons">
              <button type="button" aria-description="Đưa lên" aria-label={`Đưa ${section.label} lên`} disabled={index === 0} onClick={() => moveDetail(group, index, -1)}>↑</button>
              <button type="button" aria-description="Đưa xuống" aria-label={`Đưa ${section.label} xuống`} disabled={index === preferences.details[group].length - 1} onClick={() => moveDetail(group, index, 1)}>↓</button>
            </div>
            <button type="button" className={`interface-section-expand${openSection===key?' on':''}`} aria-label={`Tùy chỉnh ${section.label}`} aria-expanded={openSection===key} onClick={()=>setOpenSection(openSection===key?null:key)}>›</button>
          </div>{openSection===key&&sectionEditor(key)}</div>})}
        </div>
      </div>)}
      <div className="card interface-section-settings">
        <div className="appearance-settings-head">
          <div><div className="title15">Now Playing</div><div className="sub13">Ẩn hoặc hiện các phần đang có</div></div>
        </div>
        <div className="interface-section-list">
          {preferences.nowPlaying.map((section, index) => <div className="interface-section-row interface-now-playing-row" key={section.id}>
            <button type="button" className={`interface-visibility${section.visible ? ' on' : ''}`} aria-label={`${section.visible ? 'Ẩn' : 'Hiện'} ${section.label}`} aria-pressed={section.visible} onClick={() => toggleList('nowPlaying', index)}><span /></button>
            <div className="interface-section-name">{section.label}</div>
            <label className="interface-now-playing-template"><span>Mẫu metadata</span><select aria-label={`Mẫu metadata ${section.label}`} value={preferences.nowPlayingVariants[section.id]} onChange={event=>updateNowPlayingVariant(section.id,event.target.value as SongListVariantId)}>{SONG_LIST_VARIANTS.map(variant=><option value={variant.id} key={variant.id}>{variant.id} · {variant.name}</option>)}</select></label>
          </div>)}
        </div>
      </div>
      <div className="card interface-section-settings">
        <div className="appearance-settings-head">
          <div><div className="title15">Điều hướng</div><div className="sub13">Ẩn và sắp xếp nhóm trang hiện có</div></div>
        </div>
        <div className="interface-section-list">
          {preferences.navigation.map((section, index) => <div className="interface-section-row" key={section.id}>
            <button type="button" className={`interface-visibility${section.visible ? ' on' : ''}`} aria-label={section.id === 'settings' ? 'Cài đặt luôn hiển thị' : `${section.visible ? 'Ẩn' : 'Hiện'} ${section.label}`} aria-pressed={section.visible} disabled={section.id === 'settings'} onClick={() => toggleList('navigation', index)}><span /></button>
            <div className="interface-section-name">{section.label}</div>
            <div className="interface-order-buttons">
              <button type="button" aria-description="Đưa lên" aria-label={`Đưa ${section.label} lên`} disabled={index === 0} onClick={() => moveList('navigation', index, -1)}>↑</button>
              <button type="button" aria-description="Đưa xuống" aria-label={`Đưa ${section.label} xuống`} disabled={index === preferences.navigation.length - 1} onClick={() => moveList('navigation', index, 1)}>↓</button>
            </div>
          </div>)}
        </div>
      </div>
      <AppearanceSettings />
  </>;
}

function ShuffleStrategySettings() {
  const [prefs, setPrefs] = useState(readShufflePreferences);
  useEffect(() => subscribeShufflePreferences(() => setPrefs(readShufflePreferences())), []);
  return (
    <div className="card pad">
      <div className="title15">Chiến lược Shuffle</div>
      <div className="shuffle-strategy-setting" role="group" aria-label="Chiến lược Shuffle">
        <button
          type="button"
          aria-pressed={prefs.strategy === 'classic'}
          onClick={() => updateShufflePreferences({ strategy: 'classic' })}
        >
          Classic
        </button>
        <button
          type="button"
          aria-pressed={prefs.strategy === 'smart'}
          onClick={() => updateShufflePreferences({ strategy: 'smart' })}
        >
          Smart
        </button>
      </div>
      <div className="sub13" style={{ marginTop: 6 }}>
        {prefs.strategy === 'smart'
          ? 'Xáo trộn có trọng số theo độ lâu chưa nghe, số sao và tần suất 7 ngày gần đây, kết hợp giãn cách nghệ sĩ mềm.'
          : 'Xáo trộn đều truyền thống trên toàn bộ danh sách.'}
      </div>
      <div
        onClick={() => updateShufflePreferences({ groupByGrouping: !prefs.groupByGrouping })}
        style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginTop: 12, paddingTop: 12, borderTop: "0.5px solid var(--line)", cursor: "pointer" }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14 }}>Shuffle theo Group</div>
          <div className="sub13" style={{ marginTop: 2 }}>Giữ các bài chung trường Grouping (Apple Music) luôn phát liền nhau khi xáo trộn (áp dụng cho cả Classic và Smart trên Mac & iPhone).</div>
        </div>
        <div className={"toggle" + (prefs.groupByGrouping ? " on" : "")} />
      </div>
      <div style={{ marginTop: 12, paddingTop: 12, borderTop: "0.5px solid var(--line)", opacity: prefs.strategy === 'smart' ? 1 : 0.55 }}>
        <div className="title15" style={{ fontSize: 14 }}>Dẫn nhịp năng lượng (NAS Waveform)</div>
        <div className="shuffle-strategy-setting" role="group" aria-label="Dẫn nhịp năng lượng" style={{ marginTop: 8 }}>
          <button type="button" disabled={prefs.strategy !== 'smart'} aria-pressed={prefs.strategy === 'smart' && prefs.energyArc === 'off'} onClick={() => updateShufflePreferences({ energyArc: 'off' })}>Tắt</button>
          <button type="button" disabled={prefs.strategy !== 'smart'} aria-pressed={prefs.strategy === 'smart' && prefs.energyArc === 'arc'} onClick={() => updateShufflePreferences({ energyArc: 'arc' })}>Vòng cung</button>
          <button type="button" disabled={prefs.strategy !== 'smart'} aria-pressed={prefs.strategy === 'smart' && prefs.energyArc === 'buildUp'} onClick={() => updateShufflePreferences({ energyArc: 'buildUp' })}>Tăng dần</button>
          <button type="button" disabled={prefs.strategy !== 'smart'} aria-pressed={prefs.strategy === 'smart' && prefs.energyArc === 'windDown'} onClick={() => updateShufflePreferences({ energyArc: 'windDown' })}>Êm dần</button>
        </div>
        <div className="sub13" style={{ marginTop: 6 }}>
          {prefs.strategy !== 'smart'
            ? 'Chỉ áp dụng cho Smart Shuffle — Classic luôn xáo trộn ngẫu nhiên hoàn toàn.'
            : prefs.energyArc === 'arc'
              ? 'Sắp xếp hàng chờ Smart Shuffle theo sóng năng lượng từ NAS: Khởi động → Cao trào → Hạ nhiệt.'
              : prefs.energyArc === 'buildUp'
                ? 'Sắp xếp từ êm đến mạnh dần theo RMS từ NAS (tăng nhiệt dần suốt phiên nghe).'
                : prefs.energyArc === 'windDown'
                  ? 'Sắp xếp từ mạnh xuống êm dần theo RMS từ NAS (hợp nghe tối, Sleep/Read).'
                  : 'Không sắp xếp lại theo năng lượng sóng âm.'}
        </div>
      </div>
    </div>
  );
}

export function LibraryScreen({ vm, c }: P) {
  const p = c.p;
  const [settingsTab,setSettingsTab]=useState<'data'|'ranking'|'display'|'playback'>('data');
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div className="settings-tabs settings-primary-tabs" role="tablist" aria-label="Nhóm cài đặt">
        {([['data','Dữ liệu'],['ranking','Xếp hạng'],['display','Hiển thị'],['playback','Phát nhạc']] as const).map(([id,label])=><button key={id} type="button" role="tab" aria-selected={settingsTab===id} className={settingsTab===id?'on':''} onClick={()=>setSettingsTab(id)}>{label}</button>)}
      </div>
      <>
        {settingsTab==='data'&&<>
            <div className="cap">Nguồn dữ liệu</div>
            <div className="group">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, padding: "10px 8px 12px 16px" }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 16 }}>Thư viện Apple Music</div>
                  <div className="sub13 num pretty" style={{ marginTop: 2 }}>{vm.appleL}</div>
                  <div className="t3 pretty" style={{ fontSize: "var(--type-caption, 12px)", marginTop: 4 }}>{vm.appleSub}</div>
                  {vm.libPending && <div className="acc" style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, fontSize: 13, fontWeight: 600 }}><Spin />{vm.libPendingL}</div>}
                  {vm.libStale && <div className="t3 pretty" style={{ marginTop: 6, fontSize: 13 }}>Đồng bộ mất nhiều thời gian hơn dự kiến. Bạn có thể kiểm tra lại hoặc gửi lại yêu cầu.</div>}
                </div>
                {!vm.libPending && <SyncButton busy={p.libBusy} onTap={vm.onSyncLib} label={vm.libStale ? "Gửi lại" : "Đồng bộ"} />}
              </div>
              <div style={{ height: 0.5, background: "var(--line)", marginLeft: 16 }} />
              <NASWaveformSettings notify={c.ptoast}/>
            </div>
            <div className="cap">Kiểm tra toàn vẹn dữ liệu</div>
            <div className="group data-check-group">
              <ExcessPlaysSettings c={c} notify={c.ptoast} embedded />
              <div style={{ height: 0.5, background: "var(--line)" }} />
              <DataIntegrityPanel />
            </div>
            <SongMergeSettings c={c}/>
          </>}

          {settingsTab==='display'&&<>
            <InterfaceSettings />
            <div className="card pad">
              <div className="title15">Số bài hát / nghệ sĩ / album theo kỳ</div>
              <div className="period-list-setting" role="group" aria-label="Số bài hát, nghệ sĩ hoặc album theo kỳ">
                {PERIOD_LIST_OPTIONS.map(size=><button key={size} aria-pressed={p.periodListSize===size} onClick={()=>{savePeriodListSize(size);c.set(()=>({periodListSize:size}));}}>{size}</button>)}
              </div>
              <div className="sub13">Áp dụng cho danh sách theo kỳ. All time luôn hiển thị tối đa 100.</div>
            </div>

            <ReleaseExclusionSettings />
          </>}

          {settingsTab==='playback'&&<>
            <ShuffleStrategySettings />
          </>}

          {settingsTab==='ranking'&&<>
            <div className="cap">Song ranking</div>
            <AllTimeRankingFormulaSettings notify={c.ptoast} />

            <div className="cap">Playlist ranking</div>
            <PlaylistRankingFormulaSettings notify={c.ptoast} />
            <PlaylistKeywordSettings notify={c.ptoast} />
            <HiddenPlaylistSettings notify={c.ptoast} />

            <div className="cap">Giả lập thứ hạng</div>
            <div className="card pad">
              <RankingSimulatorView vm={vm} c={c} />
            </div>

            <div className="cap">Quy tắc tính</div>
            <div className="group">
              <div onClick={vm.toggleRemaster} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 52, padding: "8px 16px", cursor: "pointer" }}>
                <div className="pretty" style={{ fontSize: 14 }}>Gộp bản remaster vào bài gốc</div>
                <div className={"toggle" + (vm.rmOn ? " on" : "")} />
              </div>
              {vm.remerging && <div className="acc" style={{ padding: "0 16px 10px", fontSize: "var(--type-caption, 12px)", fontWeight: 600 }}>Đang ghép lại các lượt chưa khớp…</div>}
              <div className="t3 pretty" style={{ padding: "10px 16px 12px", borderTop: "0.5px solid var(--line)", fontSize: "var(--type-caption, 12px)" }}>
                Last.fm quyết định thế nào là một lượt nghe; tuần tính từ Thứ Hai như Lark.{vm.simNote ? " Chỉ mô phỏng: token chỉ đọc chưa đổi được quy tắc trên server." : ""}
              </div>
            </div>
          </>}


      </>
    </>
  );
}

export function UnmatchedScreen({ vm }: P) {
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div style={{ padding: "16px 20px 0", display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <div className="num" style={{ fontSize: 30, fontWeight: 700, lineHeight: 1 }}>{vm.unPlays}</div>
        <div className="num t2" style={{ fontSize: 14 }}>lượt / {vm.unSongs} bài chưa khớp thư viện</div>
      </div>
      {vm.simNote && <div className="t3 pretty" style={{ padding: "4px 20px 0", fontSize: "var(--type-caption, 12px)" }}>Chỉ mô phỏng: token chỉ đọc chưa ghép được trên server</div>}
      <div className="t3 pretty" style={{ padding: "6px 20px 10px", fontSize: "var(--type-caption, 12px)" }}>{vm.unHint}</div>
      <div className="card">{vm.allMatches.map((m: Any, k: number) => <MatchRow key={k} m={m} />)}</div>
    </>
  );
}

export function SongScreen({ vm, c }: P) {
  const s = vm.song as any;
  const [memoryOpen, setMemoryOpen] = useState(false);
  const openRankAttribution = useRankAttribution();
  const origin=c.p.songDetailOrigin?.trackId===String(s.tid||c.id)?c.p.songDetailOrigin:undefined;
  const detailShortcut=songShortcut({...s,primaryPlay:true,queueContext:origin?.queueContext,applePid:s.applePid||origin?.applePid});
  const includedPlaylistCount=usePlaylistInclusionCount({title:s.title,artist:s.artist,album:s.originalAlbum||s.album,albumArtist:s.albumArtist||s.album_artist,persistentId:s.applePid||s.apple_pid||s.persistentId});
  const metadata=mergePlaylistCountMetadata(s.metadata,includedPlaylistCount);
  const longevityMonths=useMemo(()=>(vm.periodOptions?.sh || []).map((opt: Any, idx: number) => ({
    month: String(opt.period || ''),
    plays: Number(s.months?.[idx] || 0),
  })).filter((m: Any) => /^\d{4}-\d{2}$/.test(m.month)),[vm.periodOptions?.sh, s.months]);
  const longevitySummary=useMemo(()=>{
    const currentMonth=vnToday().slice(0,7);
    const days=Array.isArray(s.days)?s.days:undefined;
    const daySum=(days||[]).reduce((sum:number,d:any)=>sum+(Number(d.plays)||0),0);
    const rev=`${days?.length||0}:${daySum}:${longevityMonths.length}:${s.dateAdded||''}:${s.baselinePlays||0}`;
    return computeCachedListeningLongevity(
      {trackId:String(s.tid||c.id||s.title||''),window:24,currentMonth,revision:rev},
      {months:longevityMonths,days,currentMonth,window:24,addedAt:s.dateAdded,baselinePlays:s.baselinePlays},
    );
  },[s.tid,c.id,s.title,s.days,s.dateAdded,s.baselinePlays,longevityMonths]);
  useEffect(()=>{
    const id=String(s.tid||c.id||'');
    if(id && longevitySummary.hasDailyData){
      upsertTrackLongevityInIndex(id,longevitySummary.matchedLabels);
    }
  },[s.tid,c.id,longevitySummary]);
  const [lifecycleLegendOpen, setLifecycleLegendOpen] = useState(false);
  const lifecycleTitleBadge = useTrackLifecycleBadge(String(s.tid || c.id || '') || undefined);
  const SHOW_DETAIL_LIFECYCLE = new Set<SongLifecycleState>(['obsession', 'peak', 'growing', 'revival', 'discovery', 'evergreen']);
  const visibleTitleLongevity=longevitySummary.matchedLabels.filter(l=>l.id==='Seasonal');
  const hasDetailLifecycle = Boolean(lifecycleTitleBadge && SHOW_DETAIL_LIFECYCLE.has(lifecycleTitleBadge.state));
  const detailTrait = visibleTitleLongevity[0];
  const detailTraitColor = detailTrait?.id === 'Seasonal' ? '#7dd3fc' : undefined;
  const detailTraitGlyph = detailTrait?.icon;
  const longevityTitleIcons = (hasDetailLifecycle || detailTrait) ? (
    <>
      <span
        className="longevity-title-icons is-clickable"
        data-shortcut-action="1"
        role="button"
        tabIndex={0}
        aria-label={
          hasDetailLifecycle && lifecycleTitleBadge
            ? `Trạng thái: ${SONG_LIFECYCLE_META[lifecycleTitleBadge.state].label}`
            : `Nhãn nghe: ${detailTrait?.displayName || ''}`
        }
        style={hasDetailLifecycle && lifecycleTitleBadge ? { ['--lc-color' as any]: SONG_LIFECYCLE_META[lifecycleTitleBadge.state].color } : undefined}
        onPointerDown={e => e.stopPropagation()}
        onTouchStart={e => e.stopPropagation()}
        onClick={e => {
          e.preventDefault();
          e.stopPropagation();
          setLifecycleLegendOpen(true);
        }}
      >
        {detailTrait && (
          <span
            className={`longevity-title-icon${detailTrait.provisional ? ' is-provisional' : ''}`}
            style={detailTraitColor ? { color: detailTraitColor } : undefined}
            title={`${detailTrait.displayName} — ${detailTrait.reason}`}
          >
            {detailTraitGlyph}
          </span>
        )}
        {hasDetailLifecycle && lifecycleTitleBadge && (
          <span
            className={`longevity-title-icon is-lifecycle is-lc-${lifecycleTitleBadge.state}`}
            title={lifecycleTitleBadge.reason ? `${SONG_LIFECYCLE_META[lifecycleTitleBadge.state].label} — ${lifecycleTitleBadge.reason}` : SONG_LIFECYCLE_META[lifecycleTitleBadge.state].label}
          >
            <LifecycleStateIcon state={lifecycleTitleBadge.state} size={11} />
          </span>
        )}
      </span>
      {lifecycleLegendOpen && <LifecycleIconLegendModal onClose={() => setLifecycleLegendOpen(false)} />}
    </>
  ) : undefined;
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div className="song-detail-header" style={{ display: "flex", gap: 14, alignItems: "center", padding: "16px 16px 0" }}>
        <AppleMusicArtwork tapMenu lazy className="apple-music-artwork ranked-artwork" shortcut={detailShortcut} query={{kind:'song',artist:s.artist,title:s.title,album:s.album,trackId:s.tid || c.id}} notify={c.ptoast}>
          <Thumb ini={s.ini} img={s.img} size={112} style={{ borderRadius: 12, fontSize: 22, background: "repeating-linear-gradient(135deg,var(--surface2) 0 8px,var(--surface) 8px 9px)" }} />
          <ArtworkRank rank={s.allTimeRank} change={s.allTimeChange} comparison={s.allTimeComparison} onClick={openRankAttribution && s.allTimeRank ? () => openRankAttribution({ entityType: 'song', entityId: String(s.tid || c.id), title: s.title, subtitle: s.artist, currentRank: s.allTimeRank, metric: 'points', onOpenBonusHistory: () => { document.querySelector('.song-bonus-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }) : undefined}/>
        </AppleMusicArtwork>
        <ShortcutTarget entity={detailShortcut}><div className="song-detail-copy">
          {s.artist ? (
            <ShortcutTarget entity={artistShortcut({name:s.artist,titleTone:s.artistTone,onTap:s.goArtist})}><div onClick={s.goArtist} className={`song-detail-artist tone-${s.artistTone || 'gray'}`}>{s.artist}</div></ShortcutTarget>
          ) : (
            <div className="song-detail-artist t3">Chưa rõ nghệ sĩ</div>
          )}
          <SongTitle hideLongevityIcons currentStreakDays={s.currentStreakDays} title={s.title} tone={songTitleTone(s)} items={metadata} large beforeIcons={<SongRankingBadges rankWeight={s.rankWeight ?? s.rank_weight} noRating={Boolean(s.noRating)} stopRating={Boolean(s.stopRating)} />} after={longevityTitleIcons} />
          {s.gone && (
            <div style={{ display: "flex", marginTop: 6 }}>
              <div className="t2" style={{ padding: "1px 6px", border: "1px dashed var(--text3)", borderRadius: 4, fontSize: "var(--type-caption, 11px)", whiteSpace: "nowrap" }}>Không còn trong thư viện</div>
            </div>
          )}
          <div className="song-file-metadata-line"><MusicMetadata items={metadata}/></div>
        </div></ShortcutTarget>
        {s.tid && (
          <div className="song-detail-hero-action" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="emotion-hero-btn"
              data-shortcut-action="1"
              aria-label="Tạo ký ức cho bài hát này"
              title="Tạo ký ức"
              onTouchStart={e => e.stopPropagation()}
              onMouseDown={e => e.stopPropagation()}
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                setMemoryOpen(true);
              }}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20.2s-6.8-4.3-8.6-8.2C2.1 9.1 3.8 5.8 7 5.8c1.9 0 3.4 1 5 2.7 1.6-1.7 3.1-2.7 5-2.7 3.2 0 4.9 3.3 3.6 6.2-.5 1.1-1.3 2.2-2.2 3.2" />
                <path d="M17 15v6M14 18h6" />
              </svg>
            </button>
          </div>
        )}
        {memoryOpen && s.tid && (
          <MemoryAnchorEditorModal
            vm={vm}
            defaultTitle={s.title || ''}
            presetLinks={[
              {
                kind: 'track',
                targetId: String(s.tid),
                labelSnapshot: `${s.title}${s.artist ? ` · ${s.artist}` : ''}`,
              },
              ...(s.artist ? [{ kind: 'artist' as const, targetId: String(s.artist), labelSnapshot: String(s.artist) }] : []),
            ]}
            presetQueue={[
              {
                order: 0,
                trackId: String(s.tid),
                persistentId: s.applePid || s.apple_pid || s.persistentId || undefined,
                titleSnapshot: String(s.title || ''),
                artistSnapshot: String(s.artist || ''),
                albumSnapshot: s.originalAlbum || s.album || undefined,
              },
            ]}
            onSaved={() => c.ptoast('Đã lưu ký ức.')}
            onClose={() => setMemoryOpen(false)}
          />
        )}
        {s.gone && <LastfmTrackMetrics artist={s.artist || ''} title={s.title} trackId={s.tid} outsideLibrary/>}
      </div>
      {s.tid && (
        <TrackEmotionalTagsSection
          trackId={String(s.tid)}
          title={s.title}
          artist={s.artist}
          onSelectTag={tag => c.go('memories', tag)}
        />
      )}
      {s.tid&&<SongBonusSection key={'bonus-'+s.tid} trackId={s.tid} title={s.title} rankWeight={s.rankWeight} c={c} notify={c.ptoast}/>}
      {s.gone && <LastfmScrobbleRefreshButton notify={c.ptoast} tracks={[{artist:s.artist || '',title:s.title,trackId:s.tid}]}/>}
      {SHOW_SHARE && <div className="btn-wide" onClick={() => c.set(() => ({ sheet: true, toast: "" }))}>Chia sẻ số liệu bài này</div>}
      <div className="detail-chart-grid detail-chart-grid-single"><section>
        <div className="sec-side detail-chart-heading detail-chart-heading-readout-only song-detail-chart-heading">
          <div className="side num pretty"><MonthlySummaryReadout value={vm.rd.sh} c={c} months={vm.periodOptions?.sh} onMonthSelect={index => c.set(q => ({ sel: { ...q.sel, sh: index } }))}/></div>
        </div>
        <ChartCard>{vm.ch.sh}</ChartCard>
      </section></div>
      {(s.tid || c.id) && (
        <ListeningMilestonesSection
          entityKind="song"
          entityId={String(s.tid || c.id)}
          entityTitle={s.title}
          fallbackTotalPlays={Number(s.allPlays ?? s.plays ?? 0)}
          fallbackDurationSec={Number(s.allPlays ?? s.plays ?? 0) * Number(s.duration_s || 0)}
          fallbackCurrentRank={s.allTimeRank}
          onOpenDate={ymd => c.go('dayReplay', ymd)}
          fallbackMonthlyPlays={(vm.periodOptions?.sh || []).map((opt: Any, idx: number) => {
            const p = Number(s.months?.[idx] || 0);
            return { period: String(opt.period || ''), plays: p, durationSec: p * Number(s.duration_s || 0) };
          })}
          fallbackRankSnapshots={(vm.periodOptions?.sh || []).map((opt: Any, idx: number) => ({
            period: String(opt.label || ''),
            rank: Number((s.rankMonths || s.ranks || [])[idx]),
          })).filter((r: Any) => Number.isFinite(r.rank) && r.rank >= 1)}
          footer={
            <ListeningLongevityBar
              trackId={String(s.tid || c.id || '')}
              title={s.title}
              months={longevityMonths}
              days={Array.isArray(s.days) ? s.days : undefined}
              addedAt={s.dateAdded}
              baselinePlays={s.baselinePlays}
            />
          }
        />
      )}
      <div className="group song-detail-info" style={{ marginTop: 20 }}>
        {s.info.map((r: Any, k: number) => (
          <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12, minHeight: 44, alignItems: "center", padding: "0 16px", borderTop: k ? "0.5px solid var(--line)" : 0, fontSize: 14 }}>
            <div className="t2">{r.k}</div>
            <div className={`num tone-${r.tone || "gray"}`} style={{ textAlign: "right" }}>{r.onTap ? <ShortcutTarget entity={albumShortcut({title:s.album,artist:s.albumArtist || s.artist,onTap:r.onTap,allTimeMetric:s.albumAllTimeMetric,allTimeListening:s.albumAllTimeListening,artistTone:s.artistTone,albumTone:s.albumTone})}><button type="button" className={`album-name-link tone-${s.albumTone || "gray"}`} onClick={r.onTap} aria-label={`Mở album: ${r.v}`}>{r.v}</button></ShortcutTarget> : r.v}</div>
          </div>
        ))}
      </div>
      <LyricsSection key={'lyrics-' + s.tid} trackId={s.tid} />
      <EntityRelatedPlaylists vm={vm} c={c} artist={s.artist||''} album={s.originalAlbum||s.album} song={{title:s.title,persistentId:s.applePid||s.apple_pid||s.persistentId}}/>

    </>
  );
}

export function ArtistScreen({ vm, c }: P) {
  const a = vm.artist as any;
  const artistEraMilestones = useArtistEraMilestones(a?.name ? String(a.name) : undefined, c);
  const openRankAttribution = useRankAttribution();
  const interfacePreferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const artistSections=interfacePreferences.details.artist;
  const detailStyle=(id:ArtistDetailSectionId)=>({order:artistSections.findIndex(section=>section.id===id),display:interfacePreferences.version===3&&artistSections.find(section=>section.id===id)?.visible===false?'none':undefined});
  const artistEntity = artistShortcut(a);
  const [portrait,setPortrait]=useState<{artist:string;url:string}|null>(null);
  const [failedPortrait,setFailedPortrait]=useState<string>();
  const primaryPortrait=a.img&&a.img!==failedPortrait?a.img:undefined;
  useEffect(()=>{
    if(primaryPortrait||!a.name)return;
    let active=true;
    void getFresh('/artwork').then(data=>{
      const url=data?.artists?.[a.name];
      if(active&&typeof url==='string'&&url){
        rememberArtistArtwork(a.name,url);
        setPortrait({artist:a.name,url});
      }
    }).catch(()=>{});
    return()=>{active=false;};
  },[a.name,primaryPortrait]);
  const apple = useAppleArtistAlbums(a.name, c.p.artistAppleAutoOpen === a.name);
  type ArtistSongSort='default'|'topSong'|'title'|'lastPlayedAsc'|'lastPlayedDesc';
  type ArtistAlbumSort='default'|'title'|'yearNewest'|'yearOldest'|'trackCount';
  type ArtistAlbumFilter='all'|AppleArtistAlbumType;
  const sortOptions:[ArtistSongSort,string][]=[['default','Mặc định'],['topSong','Top Song'],['title','Title'],['lastPlayedAsc','Last played ↑'],['lastPlayedDesc','Last played ↓']];
  const [songSort,setSongSort]=useState<ArtistSongSort>('default');
  const [albumSort,setAlbumSort]=useState<ArtistAlbumSort>('default');
  const [albumFilter,setAlbumFilter]=useState<ArtistAlbumFilter>('all');
  useEffect(()=>{setSongSort('default');setAlbumSort('default');setAlbumFilter('all');},[a.name]);
  // The artist endpoint has a small top-song preview. Show it while the paged
  // Apple Music metadata is still loading, then replace it with the full list.
  const metadataPending = a.allSongsLoaded !== true || !Array.isArray(a.allSongs) || a.allSongs.length === 0;
  const sourceArtistSongs = useMemo(()=>{
    const rows=sortArtistSongs([...(metadataPending ? (a.songs || []) : a.allSongs)]
      .filter((row: Any) => !isDislikedSong(row)));
    if(songSort==='default')return rows;
    const originalOrder=new Map(rows.map((row:Any,index:number)=>[row,index]));
    const stableOrder=(left:Any,right:Any)=>(originalOrder.get(left)??0)-(originalOrder.get(right)??0);
    const rank=(row:Any)=>{
      const value=Number(vm.currentSongRanks?.[row.tid]??row.allTimeRank);
      return Number.isInteger(value)&&value>=1?value:Number.MAX_SAFE_INTEGER;
    };
    const played=(row:Any)=>playlistLastPlayedSeconds(row.last_played);
    return rows.sort((left:Any,right:Any)=>{
      if(songSort==='topSong')return rank(left)-rank(right)||stableOrder(left,right);
      if(songSort==='title')return String(left.title||'').localeCompare(String(right.title||''),'vi',{sensitivity:'base'})||stableOrder(left,right);
      const aPlayed=played(left),bPlayed=played(right);
      if(!Number.isFinite(aPlayed))return Number.isFinite(bPlayed)?1:stableOrder(left,right);
      if(!Number.isFinite(bPlayed))return -1;
      return (songSort==='lastPlayedAsc'?aPlayed-bPlayed:bPlayed-aPlayed)||stableOrder(left,right);
    });
  },[metadataPending,a.songs,a.allSongs,songSort,vm.currentSongRanks]);
  const artistSongs=interfacePreferences.version===3?sortSectionRows(sourceArtistSongs,interfacePreferences.sectionOverrides['details.artist.songs']):sourceArtistSongs;
  const artistSongOrder=artistSongs.map((row:Any,index:number)=>row.tid || `${row.artist}\u001f${row.title}\u001f${index}`).join('\u001e');
  const {containerRef:artistRowsRef,capture:captureArtistPositions}=useSortReorderAnimation(artistSongOrder);
  const recentAppleAlbums = useMemo(() => {
    const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const year = Number(today.slice(0,4));
    return (apple.albums || []).filter(album => {
      const date = album.releaseDate?.slice(0,10);
      const releaseYear = Number(date?.slice(0,4) || album.year);
      return releaseYear >= year-1 && releaseYear <= year && (!date || date <= today);
    }).sort((a,b) => (a.releaseDate || String(a.year || '')).localeCompare(b.releaseDate || String(b.year || '')));
  }, [apple.albums]);
  const appleAlbums=useMemo(()=>{
    const rows=[...(apple.albums||[])].filter(album=>albumFilter==='all'||appleArtistAlbumType(album)===albumFilter);
    const originalOrder=new Map(rows.map((album,index)=>[album,index]));
    const releaseKey=(album:typeof rows[number])=>album.releaseDate?.slice(0,10)|| (album.year?`${album.year}-00-00`:'');
    return rows.sort((left,right)=>{
      if(albumSort==='title')return left.title.localeCompare(right.title,'vi',{numeric:true,sensitivity:'base'})||originalOrder.get(left)!-originalOrder.get(right)!;
      if(albumSort==='yearNewest')return releaseKey(right).localeCompare(releaseKey(left))||originalOrder.get(left)!-originalOrder.get(right)!;
      if(albumSort==='yearOldest'||albumSort==='default')return (releaseKey(left)||'9999').localeCompare(releaseKey(right)||'9999')||originalOrder.get(left)!-originalOrder.get(right)!;
      if(albumSort==='trackCount')return (right.trackCount||0)-(left.trackCount||0)||left.title.localeCompare(right.title,'vi',{numeric:true,sensitivity:'base'});
      return originalOrder.get(left)!-originalOrder.get(right)!;
    });
  },[apple.albums,albumSort,albumFilter]);
  const appleAlbumOrder=appleAlbums.map(album=>album.id || `${album.artist}\u001f${album.title}`).join('\u001f');
  const {containerRef:artistAlbumRowsRef,capture:captureArtistAlbumPositions}=useSortReorderAnimation(appleAlbumOrder);
  const activeSort=sortOptions.find(([key])=>key===songSort)?.[1]||'Mặc định';
  const albumSortOptions:[ArtistAlbumSort,string][]=[['default','Mặc định'],['title','Tên'],['yearNewest','Năm mới nhất'],['yearOldest','Năm cũ nhất'],['trackCount','Số bài']];
  const albumFilterOptions:[ArtistAlbumFilter,string][]=[['all','Tất cả'],['album','Album'],['single','Single'],['ep','EP'],['live','Live'],['compilation','Compilation']];
  const activeAlbumSort=albumSortOptions.find(([key])=>key===albumSort)?.[1]||'Mặc định';
  const activeAlbumFilter=albumFilterOptions.find(([key])=>key===albumFilter)?.[1]||'Tất cả';
  const artistInfo=useMemo(()=>{
    if(Array.isArray(a.info)&&a.info.length===10)return a.info;
    const songs=sourceArtistSongs;
    const albumCount=Number(String(a.lib||'').match(/([\d.,]+)\s+Albums/i)?.[1]?.replace(/\./g,'').replace(',','.'))||new Set(songs.map((row:Any)=>row.album).filter(Boolean)).size;
    const genre=String(a.lib||'').split(' · ').slice(2).join(' · ')||songs.map((row:Any)=>row.genre).find(Boolean)||'—';
    const totalDuration=songs.reduce((sum:number,row:Any)=>sum+(Number(row.duration_s)>0?Number(row.duration_s):0),0);
    const firstRelease=[...songs].filter((row:Any)=>row.album&&(row.releaseDate||Number(row.albumYear||row.year)>0)).sort((left:Any,right:Any)=>String(left.releaseDate||`${left.albumYear||left.year}-12-31`).localeCompare(String(right.releaseDate||`${right.albumYear||right.year}-12-31`)))[0];
    const updated=[...songs].map((row:Any)=>row.updated).filter(Boolean).sort().slice(-1)[0];
    const lastPlayed=[...songs].filter((row:Any)=>Number.isFinite(playlistLastPlayedSeconds(row.last_played))).sort((left:Any,right:Any)=>playlistLastPlayedSeconds(right.last_played)-playlistLastPlayedSeconds(left.last_played))[0]?.last_played;
    const plays=artistEntity.plays || (a.metrics?.find((item:Any)=>item.label==='Lượt nghe')?.value?`${a.metrics.find((item:Any)=>item.label==='Lượt nghe').value}x`:'—');
    const listening=artistEntity.listening || a.metrics?.find((item:Any)=>item.label==='Thời gian nghe')?.value || '—';
    const listeningHours=Number(a.allTimeHours)||((String(listening).match(/([\d.,]+)d/)?.[1]?Number(String(listening).match(/([\d.,]+)d/)?.[1]?.replace(',','.'))*24:0)+(String(listening).match(/([\d.,]+)h/)?.[1]?Number(String(listening).match(/([\d.,]+)h/)?.[1]?.replace(',','.')):0));
    const averageGap=String(a.gap || '').trim();
    return [
      {k:'Trong thư viện',v:`${vn(albumCount)} Albums · ${vn(Number(a.trackCount)||songs.length)}♪`},
      {k:'Tổng thời lượng',v:totalDuration>0?fmtH(totalDuration/3600):'—'},
      {k:'Tổng giờ nghe',v:listening,tone:artistTone(listeningHours)},
      {k:'Lượt phát',v:plays},
      {k:'Khoảng trống TB',v:averageGap&&averageGap!=='–'?averageGap:'—'},
      {k:'Thể loại',v:genre},
      {k:'Album đầu tiên',v:firstRelease?`${firstRelease.album} · ${firstRelease.releaseDate?dmy(firstRelease.releaseDate):firstRelease.albumYear||firstRelease.year}`:'—'},
      {k:'Thêm vào thư viện',v:a.added?dmy(a.added):'—'},
      {k:'Cập nhật',v:updated?dmy(updated):'—'},
      {k:'Nghe gần nhất',v:lastPlayed?`▷${elapsedAgeLabel(lastPlayed)}`:'—',color:lastPlayed?lastPlayedColor(lastPlayed):undefined},
    ];
  },[a,artistEntity.listening,artistEntity.plays,sourceArtistSongs]);
  const artistInfoCard=(placement:'desktop'|'mobile')=>{
    const rows=placement==='mobile'
      ? [...artistInfo.filter((row:Any)=>row.k!=='Khoảng trống TB'),...artistInfo.filter((row:Any)=>row.k==='Khoảng trống TB')]
      : artistInfo;
    return <div className={`card album-info collection-info artist-info artist-info-${placement}`} aria-label="Thông tin nghệ sĩ">
    {rows.map((row:Any,index:number)=><div className="album-info-row" key={`${row.k}-${index}`} aria-description={row.detail}>
      <span className="tone-gray">{row.k==='Album đầu tiên'?'Năm thành lập':row.k}</span>
      <span className={`num tone-${row.tone || 'gray'}`} style={row.color?{color:row.color}:undefined}>{row.k==='Album đầu tiên'?<ArtistFormationYear artist={artistEntity.metadata?.find(item=>listMetadataKey(item)==='tracks')?.formationArtist||{name:a.name,albums:sourceArtistSongs.map((song:Any)=>song.album).filter(Boolean)}} empty="—"/>:row.k==='Trong thư viện'?<ArtistLibraryCount value={row.v}/>:row.v}</span>
    </div>)}
  </div>;
  };
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div className={`interface-detail-layout ${apple.opened ? "artist-catalog-layout" : "artist-library-layout"}`}>
      <div className="artist-detail-header" style={detailStyle('header')}>
        <AppleMusicArtwork className="apple-music-artwork round ranked-artwork" query={{kind:'artist',artist:a.name}} notify={c.ptoast} round tapMenu>
          <Thumb ini={a.ini} img={primaryPortrait || (portrait&&portrait.artist===a.name?portrait.url:undefined)} onImageError={()=>{if(primaryPortrait)setFailedPortrait(primaryPortrait);}} round size={112} style={{ fontSize: 14, background: "repeating-linear-gradient(135deg,var(--surface2) 0 6px,var(--surface) 6px 7px)" }} />
          <ArtworkRank rank={a.allTimeRank} change={a.allTimeChange} comparison={a.allTimeComparison} onClick={openRankAttribution && a.allTimeRank ? () => openRankAttribution({ entityType: 'artist', entityId: a.name, title: a.name, currentRank: a.allTimeRank, metric: 'hours' }) : undefined}/>
        </AppleMusicArtwork>
        <div className="artist-detail-header-summary">
          <div className="artist-detail-header-copy">
            <ShortcutTarget entity={artistEntity}><div className={`pretty tone-${a.titleTone || "gray"}`}>{a.name} <CurrentStreakBadge days={a.currentStreakDays} min={3} kind="artist"/></div></ShortcutTarget>
            <div className="artist-header-mobile-metadata"><MusicMetadata items={[
              {text:`${vn(Number(a.trackCount)||sourceArtistSongs.length)}♪`,title:'Tổng số bài trong thư viện',tone:'gray',formationArtist:artistEntity.metadata?.find(item=>listMetadataKey(item)==='tracks')?.formationArtist},
              ...(artistEntity.metadata||[]).filter(item=>['added','lastPlayed'].includes(listMetadataKey(item))),
            ]}/></div>
            <div className="artist-source-switch" role="group" aria-label="Nguồn nhạc nghệ sĩ">
              <button type="button" aria-label="Thư viện" title="Thư viện" aria-pressed={!apple.opened} onClick={event=>{event.stopPropagation(); if(apple.opened) apple.toggle();}}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v16M8 4v16M12 5l5-1 3 15-5 1z"/></svg></button>
              <button type="button" data-source="apple" aria-label="Apple Music" title="Apple Music" aria-pressed={apple.opened} onClick={event=>{event.stopPropagation(); if(!apple.opened) apple.toggle();}}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17V5l10-2v12M10 8l10-2"/><ellipse cx="7" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/></svg></button>
            </div>
          </div>
          <div className="artist-detail-header-metrics artist-header-mobile-metrics" aria-label="Tổng nghe đã tính thưởng và phạt">
            <strong className="num">{fmtH(Number(a.allTimeHours)||0)}</strong>
            <span className="num">{fmtPlays(Number(a.allTimePlays)||0)}</span>
          </div>
        </div>
      </div>

      {artistInfoCard('desktop')}

      <div className="interface-detail-section artist-detail-songs" style={detailStyle('songs')}><ListSectionScope sectionKey="details.artist.songs" songVariant={songSort==='topSong'?'3':'2'} forceSongVariant={songSort==='topSong'}>
      {SHOW_SHARE && <div className="btn-wide" onClick={() => c.set(() => ({ sheet: true, toast: "" }))}>Chia sẻ số liệu nghệ sĩ</div>}
      {!apple.opened&&<><div className="sec-row artist-song-heading">
        <div className="sec">{`${Number(metadataPending ? (a.trackCount || artistSongs.length) : artistSongs.length).toLocaleString('vi-VN')} bài hát`}</div>
        <div className="artist-heading-actions">
          <details className="playlist-sort-menu artist-sort-menu">
            <summary data-active={songSort!=='default'} aria-label={`Sắp xếp: ${activeSort}`} aria-description={`Sắp xếp: ${activeSort}`}><ShortcutIconLabel label="Sắp xếp" kind="sort"/>{songSort!=='default'&&<span className="playlist-sort-current">{activeSort}</span>}</summary>
            <div className="playlist-sort-options" role="menu" aria-label="Sắp xếp bài hát nghệ sĩ">
              {sortOptions.map(([key,label])=><button type="button" role="menuitemradio" aria-checked={songSort===key} key={key} onClick={event=>{
                if(key!==songSort){captureArtistPositions();setSongSort(key);}
                event.currentTarget.closest('details')?.removeAttribute('open');
              }}>{label}{songSort===key&&<span aria-hidden="true">✓</span>}</button>)}
            </div>
          </details>
        </div>
      </div>
      <DetailSongScroll>{artistSongs.length > 0 ? (
          <div ref={artistRowsRef} className="card artist-song-list">
            {artistSongs.map((r: Any, k: number) => <SongListRow key={r.tid || k} r={{...r,queueContext:artistSongQueueContext(artistSongs,k,a.name)}} hideArtist hideLastPlayed showPlayNext showAlbumTrackPosition softFocusArtwork artworkRecentWindowMs={3*24*60*60*1000} right={songSort==='topSong'?undefined:<ArtistLastPlayed row={r} />} />)}
          </div>
        ) : (
          <div className="card sub13" style={{ padding: "18px 16px", textAlign: "center" }}>{metadataPending ? "Đang tải danh sách bài hát…" : "Chưa có bài nào của nghệ sĩ này trong dữ liệu."}</div>
        )}</DetailSongScroll></>}
      </ListSectionScope></div>

      <div className="interface-detail-section artist-detail-albums" style={detailStyle('albums')}>{apple.opened&&<SpotifyDiscoverySection key={a.name} artist={a.name} notify={c.ptoast}/>}<ListSectionScope sectionKey="details.artist.albums">
      {apple.opened ? <>
        {!!recentAppleAlbums.length && <div className="artist-recent-releases">
          <div className="sec-row artist-song-heading artist-album-heading"><div className="sec">Mới phát hành</div></div>
          <AppleArtistAlbumsSection c={c} opened albums={recentAppleAlbums} libraryAlbums={a.albums} error="" />
        </div>}
        <div className="sec-row artist-song-heading artist-album-heading">
          <div className="sec">Apple Music · Albums</div>
          <div className="artist-heading-actions">
            <ArtistHeadingMenu<ArtistAlbumSort> label="Sắp xếp album Apple Music" icon="sort" value={albumSort} activeLabel={activeAlbumSort} options={albumSortOptions} beforeChange={captureArtistAlbumPositions} onChange={setAlbumSort}/>
            <ArtistHeadingMenu<ArtistAlbumFilter> label="Lọc album Apple Music" icon="filter" value={albumFilter} activeLabel={activeAlbumFilter} options={albumFilterOptions} beforeChange={captureArtistAlbumPositions} onChange={setAlbumFilter}/>
          </div>
        </div>
        <div ref={artistAlbumRowsRef} className="artist-apple-results"><AppleArtistAlbumsSection c={c} opened albums={appleAlbums} libraryAlbums={a.albums} error={apple.error} /></div>{artistInfoCard('mobile')}
      </> : <>
        {vm.ch?.ah && <div className="artist-monthly-history-chart"><div className="sec detail-history-heading">Giờ nghe và lịch sử hạng</div>{vm.ch.ah}</div>}
        {a.name && (
          <ListeningMilestonesSection
            entityKind="artist"
            entityId={String(a.name)}
            entityTitle={String(a.name)}
            onOpenDate={ymd => c.go('dayReplay', ymd)}
            fallbackTotalPlays={Number(a.plays ?? a.allPlays ?? 0)}
            fallbackDurationSec={(Array.isArray(a.hours) ? a.hours.reduce((acc: number, v: Any) => acc + Number(v || 0), 0) : Number(a.hours || 0)) * 3600}
            fallbackCurrentRank={a.allTimeRank}
            fallbackMonthlyPlays={(vm.periodOptions?.ah || []).map((opt: Any, idx: number) => ({
              period: String(opt.period || ''),
              plays: 0,
              durationSec: Number(a.hours?.[idx] || 0) * 3600,
            }))}
            fallbackRankSnapshots={(vm.periodOptions?.ah || []).map((opt: Any, idx: number) => ({
              period: String(opt.label || ''),
              rank: Number((a.rankHistory || [])[idx]),
            })).filter((r: Any) => Number.isFinite(r.rank) && r.rank >= 1)}
            extraMilestones={artistEraMilestones}
          />
        )}
        {artistInfoCard('mobile')}
        {!!a.albums?.length && <><div className="sec artist-library-albums-title">{a.albums.length} {a.albums.length===1 ? 'album' : 'albums'}</div><AlbumGrid albums={a.albums} hideArtist variant="standard"/></>}
        <EntityRelatedPlaylists vm={vm} c={c} artist={a.name} entityTrackCount={a.allSongs?.length || a.songs?.length}/>
      </>}
      </ListSectionScope></div>

      </div>
    </>
  );
}

function ArtistLibraryCount({value}:{value:string}) {
  const match=String(value||'').match(/^(.+?)\s+Albums\s+·\s+(.+)$/i);
  if(!match)return <>{value}</>;
  return <span className="artist-library-count"><span>{match[1]}</span><svg className="artist-library-album-icon" viewBox="0 0 16 16" role="img" aria-label="album"><rect x="2.5" y="2.5" width="11" height="11" rx="1"/><circle cx="8" cy="8" r="2.25"/><circle cx="8" cy="8" r=".65"/></svg><span aria-hidden="true">·</span><span>{match[2]}</span></span>;
}

function ArtistHeadingMenu<T extends string>({label,icon,value,activeLabel,options,beforeChange,onChange}:{label:string;icon:'sort'|'filter';value:T;activeLabel:string;options:[T,string][];beforeChange?:()=>void;onChange:(value:T)=>void}) {
  const defaultValue=options[0]?.[0];
  return <details className="playlist-sort-menu artist-sort-menu">
    <summary data-active={value!==defaultValue} aria-label={`${label}: ${activeLabel}`} aria-description={`${label}: ${activeLabel}`}><ShortcutIconLabel label={label} kind={icon}/>{value!==defaultValue&&<span className="playlist-sort-current">{activeLabel}</span>}</summary>
    <div className="playlist-sort-options" role="menu" aria-label={label}>
      {options.map(([key,optionLabel])=><button type="button" role="menuitemradio" aria-checked={value===key} key={key} onClick={event=>{if(key!==value)beforeChange?.();onChange(key);event.currentTarget.closest('details')?.removeAttribute('open');}}>{optionLabel}{value===key&&<span aria-hidden="true">✓</span>}</button>)}
    </div>
  </details>;
}

function ArtistLastPlayed({ row }: { row: Any }) {
  const value = row.last_played;
  return <div className="song-metrics num artist-last-played"><span style={value ? { color: lastPlayedColor(value) } : undefined}>{value ? <LastPlayedText text={`▷${elapsedAgeLabel(value)}`}/> : '—'}</span></div>;
}

function useAppleArtistAlbums(artist: string, autoOpen = false) {
  const [opened, setOpened] = useState(false), [albums, setAlbums] = useState<AppleArtistAlbum[] | null>(null), [error, setError] = useState('');
  const openApple = () => {
    setOpened(true);
    setError('');
    if (albums) return;
    void loadAppleArtist(artist).then(result => setAlbums(result.albums)).catch(e => setError(e instanceof Error ? e.message : 'Chưa tải được dữ liệu Apple Music.'));
  };
  const toggle = () => {
    if (opened) { setOpened(false); return; }
    openApple();
  };
  useEffect(() => {
    if (autoOpen && artist && !opened) openApple();
  }, [artist, autoOpen]);
  return { opened, albums, error, toggle };
}

function AppleArtistAlbumsSection({ c, opened, albums, error, libraryAlbums=[] }: { c: Ctx; opened: boolean; albums: AppleArtistAlbum[] | null; error: string; libraryAlbums?:Any[] }) {
  const identity=(artist:string,title:string)=>`${artist.normalize('NFC').toLowerCase().trim()}|${canonicalAlbum(artist,title).normalize('NFC').toLowerCase().trim()}`;
  const owned=new Map(libraryAlbums.map(album=>[identity(album.artist,album.title),album]));
  const rows = (albums || []).map((album) => ({
    ...album, albumTone:owned.get(identity(album.artist,album.title))?.albumTone, ak: `${album.artist}\u001f${album.title}`, ini: ini(album.title), img: album.cover,
    
    releaseTypeInline: true,
    releaseDateLabel: String(album.releaseDate || '').match(/^\d{4}/)?.[0] || (album.year ? String(album.year) : undefined),
    releaseTypeLabel: ({ album: 'Album', single: 'Single', ep: 'EP', live: 'Live', compilation: 'Compilation' } as const)[appleArtistAlbumType(album)],
    releaseId: album.id, metadata: [
      ...(album.year ? [{ text: String(album.year), title: 'Năm phát hành' }] : []),
      ...(Number(album.trackCount) > 0 ? [{ text: `${album.trackCount} bài`, title: 'Số bài trong album' }] : []),
    ],
    onTap: () => c.go('album', albumId(album.artist, album.title, album.id), { artistAppleAutoOpen: album.artist, albumFullId: albumId(album.artist, album.title, album.id) }),
  }));
  return <section className="artist-apple-section">
    {opened && (error ? <div className="card pad t2" role="status">{error}</div> : !albums ? <div className="card pad t3" role="status">Đang tải dữ liệu Apple Music…</div> : rows.length ? <AlbumGrid albums={rows} hideArtist forceTitle /> : <div className="card pad t2">Không tìm thấy album của nghệ sĩ này trên Apple Music.</div>)}
  </section>;
}

export function ArtistSongsScreen({ vm }: P) {
  const artist = vm.artist as any;
  const songs = [...(artist?.allSongsLoaded === true ? (artist?.allSongs || []) : (artist?.songs || []))].filter((row: Any) => !isDislikedSong(row)).sort((a: Any, b: Any) => Number(b.allTimePlays || 0) - Number(a.allTimePlays || 0) || String(a.title || '').localeCompare(String(b.title || ''))).slice(0, 10);
  return <>
    <div className="sec-side">
      <div className="sec">Top 10 bài · {artist?.name || 'Nghệ sĩ'}</div>
      <div className="side">xếp từ cao đến thấp</div>
    </div>
    {songs.length ? <div className="card artist-all-songs">
      {songs.map((row:Any,index:number)=><SongListRow key={row.tid || index} r={{...row,queueContext:artistSongQueueContext(songs,index,artist?.name || '',`Top 10 · ${artist?.name || 'Nghệ sĩ'}`)}} hideArtist hideLastPlayed showPlayNext showAlbumTrackPosition softFocusArtwork artworkRecentWindowMs={3*24*60*60*1000} right={<ArtistLastPlayed row={row} />} />) }
    </div> : <div className="card sub13" style={{padding:'18px 16px',textAlign:'center'}}>Chưa có bài nào trong thư viện.</div>}
  </>;
}
