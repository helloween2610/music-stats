import {fmtPlays,fmtMin,parsePlayNumber} from './fmt';
export function listeningWeight(value:unknown){const n=Number(value??1);return Number.isFinite(n)&&n>=0&&n<=1?n:1;}
export function rankedListening(raw:number,bonus:number,weight:unknown){
 const total=raw+bonus,ranked=total*listeningWeight(weight);
 return {raw,bonus,deducted:total-ranked,ranked};
}
// Legacy view models carry formatted strings; new projections provide numbers
// so weighting occurs before display rounding.
export function rankedMetricLabels(plays:string|undefined,listening:string|undefined,weight:unknown,count?:number,hours?:number){
 const w=listeningWeight(weight);
 const numeric=count??(plays&&/^\d[\d,.]*\s*(x|lượt)$/.test(plays)?parsePlayNumber(plays.replace(/\s*(x|lượt)$/,'')):undefined);
 const tokens=listening?.match(/\d+(?:\.\d+)?[dhm]/g);
 const minutes=hours!=null?hours*60:tokens?.reduce((sum,t)=>sum+parseFloat(t)*({d:1440,h:60,m:1}[t.slice(-1)]||0),0);
 return {plays:plays&&numeric!=null?fmtPlays(Math.round((numeric*w+Number.EPSILON)*10)/10):plays,listening:listening&&minutes!=null?fmtMin(minutes*w):listening};
}
