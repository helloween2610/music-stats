import {rankedMetricLabels} from '@/lib/ranked-listening';
import type { ReactNode } from 'react';
import type { MetaItem } from '@/lib/metadata';
import { compactPlays } from './music-metadata';

export function songDurationSeconds(duration?:number,metadata?:MetaItem[]):number|undefined {
  if(typeof duration==='number' && Number.isFinite(duration) && duration>0)return duration;
  const label=metadata?.find(item=>item.title==='Độ dài bài hát')?.text;
  if(!label || !/^\d+:\d{2}$/.test(label))return undefined;
  const [minutes,seconds]=label.split(':').map(Number);
  return seconds<60?minutes*60+seconds:undefined;
}

export function SongListeningMetrics({plays,listening,duration,metadata,rankWeight,count,hours,timeFirst=false,forceTimeFirst=false,hasChange=false,inline=false,children}:{
  plays?:string;listening?:string;count?:number;hours?:number;duration?:number;metadata?:MetaItem[];rankWeight?:number;timeFirst?:boolean;forceTimeFirst?:boolean;hasChange?:boolean;inline?:boolean;children?:ReactNode;
}) {
  ({plays,listening}=rankedMetricLabels(plays,listening,rankWeight,count,hours));
  const showTimeFirst=(forceTimeFirst || (timeFirst && (songDurationSeconds(duration,metadata) ?? 0)>=360)) && !!listening;
  const countLabel=compactPlays(plays);
  return <div className={`song-metrics num${hasChange?' has-change':''}${inline?' song-metrics-inline':''}`}>
    <strong aria-description={showTimeFirst?'Thời gian đã nghe':'Lượt nghe'}>{showTimeFirst?listening:countLabel}</strong>
    {listening && <span aria-description={showTimeFirst?'Lượt nghe':'Thời gian đã nghe'}>{showTimeFirst?countLabel:listening}</span>}
    {children}
  </div>;
}
