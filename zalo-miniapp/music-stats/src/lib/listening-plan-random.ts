import {listeningPlanKey,type ListeningPlanItem} from './listening-plan';
/** Give each nonempty kind one equal chance; songs are a single shuffled queue. */
export function chooseListeningPlanGroup(items:ListeningPlanItem[],random= Math.random){
 const unique=[...new Map(items.map(item=>[listeningPlanKey(item),item])).values()];
 const groups=(['playlist','album','song'] as const).map(kind=>unique.filter(item=>item.kind===kind)).filter(rows=>rows.length);
 if(!groups.length)return null;
 const rows=groups[Math.min(groups.length-1,Math.floor(random()*groups.length))];
 return rows[0].kind==='song'?{kind:'song' as const,items:rows}:{kind:rows[0].kind,items:[rows[Math.min(rows.length-1,Math.floor(random()*rows.length))]]};
}
export function shuffleListeningPlanSongs<T>(items:T[],random=Math.random):T[]{
 const result=[...items];
 for(let i=result.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}
 return result;
}
