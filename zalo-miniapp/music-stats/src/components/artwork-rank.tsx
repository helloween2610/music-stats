import {recentRankBaseline} from '@/lib/rank-badge-period';

export function ArtworkRank({rank,change,comparison,comparisonBasis='tốt nhất trước đó',rankLabel='Hạng All time hiện tại',className='',onClick}:{rank?:number;change?:number;comparison?:string;comparisonBasis?:string;rankLabel?:string;className?:string;onClick?:()=>void}) {
  if(!Number.isInteger(rank) || rank! <= 0)return null;
  const currentRank=rank!;
  const hasChange=Number.isInteger(change) && change !== 0;
  const hasBaseline=Number.isInteger(change) && (!!comparison || hasChange)
    && (!(change! > 0) || comparisonBasis !== 'tốt nhất trước đó' || recentRankBaseline(comparison));
  const showBaseline=hasBaseline && hasChange;
  const baselineRank=hasBaseline ? currentRank + change! : undefined;
  const label=`${rankLabel}: ${currentRank}`+(hasBaseline ? `; ${change! > 0 ? 'tăng '+change : change! < 0 ? 'giảm '+Math.abs(change!) : 'không đổi'}${change ? ' bậc' : ''} so với hạng ${comparisonBasis} #${currentRank+change!}${comparison ? ' ('+comparison+')' : ''}` : '');
  const baseline=showBaseline?<span className={'artwork-rank-change '+(change!>0?'up':change!<0?'down':'same')}><strong>{baselineRank}</strong></span>:null;
  const current=<span className="artwork-rank-current">{currentRank}</span>;
  const interactiveProps=onClick?{
    role:'button' as const,
    tabIndex:0,
    'data-shortcut-action':'rank-attribution',
    onPointerDown:(e:React.PointerEvent)=>{e.stopPropagation();},
    onClick:(e:React.MouseEvent)=>{e.preventDefault();e.stopPropagation();onClick();},
    onKeyDown:(e:React.KeyboardEvent)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();onClick();}},
  }:{};
  return <span className={['artwork-rank',showBaseline?'with-change':'',onClick?'is-clickable':'',className].filter(Boolean).join(' ')} aria-description={label} aria-label={onClick?`${label}. Chạm để xem biến động thứ hạng`:label} {...interactiveProps}>
    {change! > 0 ? <>{current}{baseline}</> : <>{baseline}{current}</>}
  </span>;
}
