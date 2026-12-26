export type ReconciliationOverlayItem={
  playRecordId?:number;
  reconciliationSource?:string;
  reconciliationNativeEventId?:string;
};

export type ReconciliationOverlayAction='merge'|'delete'|'confirm';
export type ReconciliationOutcome='accepted'|'uncertain'|'rejected';

type Overlay={
  token:string;
  action:ReconciliationOverlayAction;
  playIds:number[];
  nativeEventIds:string[];
  preferredPlayId?:number;
  result?:any;
};

type SettledGuard=Overlay&{targetCursor:number};

const overlays:Overlay[]=[];
const settledGuards:SettledGuard[]=[];
let sequence=0;

const safePlayId=(value:unknown)=>{
  const id=Number(value);
  return Number.isSafeInteger(id)&&id>0?id:undefined;
};

export function beginReconciliationOverlay(action:ReconciliationOverlayAction,items:readonly ReconciliationOverlayItem[]) {
  const playIds=Array.from(new Set(items.map(item=>safePlayId(item.playRecordId)).filter((id):id is number=>id!=null))).sort((a,b)=>a-b);
  const nativeEventIds=Array.from(new Set(items.map(item=>String(item.reconciliationNativeEventId || '').trim()).filter(Boolean))).sort();
  const pending=overlays.find(item=>!item.result&&item.action===action
    && item.playIds.length===playIds.length&&item.playIds.every((id,index)=>id===playIds[index])
    && item.nativeEventIds.length===nativeEventIds.length&&item.nativeEventIds.every((id,index)=>id===nativeEventIds[index]));
  if(pending)return pending.token;
  const preferredPlayId=action==='merge'
    ? safePlayId(items.find(item=>item.reconciliationSource==='native')?.playRecordId)
    : undefined;
  const token=`reconciliation-ui:${Date.now()}:${++sequence}`;
  overlays.push({token,action,playIds,nativeEventIds,preferredPlayId});
  if(overlays.length>50)overlays.splice(0,overlays.length-50);
  return token;
}

export function commitReconciliationOverlay(token:string,result:any) {
  const overlay=overlays.find(item=>item.token===token);
  if(overlay)overlay.result=result;
}

export function rollbackReconciliationOverlay(token:string) {
  const index=overlays.findIndex(item=>item.token===token);
  if(index>=0)overlays.splice(index,1);
}

export function reconciliationOutcome(result:any):ReconciliationOutcome {
  if(result?.state==='success'||result?.ok===true)return 'accepted';
  return result?.state==='uncertain'||result?.uncertain===true?'uncertain':'rejected';
}

function canonicalResultRow(result:any) {
  const candidate=result?.play || result?.row || (Array.isArray(result?.plays)&&result.plays.length===1?result.plays[0]:undefined);
  return candidate&&typeof candidate==='object'?candidate:undefined;
}

function applyOverlay(rows:readonly any[],overlay:Overlay) {
  let projected=rows.map(row=>({...row}));
    const selected=new Set(overlay.playIds);
    const selectedEvents=new Set(overlay.nativeEventIds);
    const selectedRow=(row:any)=>selected.has(Number(row?.id))||selectedEvents.has(String(row?.native_event_id || ''));
    if(overlay.action==='delete'){
      return projected.filter(row=>!selectedRow(row));
    }
    if(overlay.action==='confirm'){
      return projected.map(row=>selectedRow(row)?{...row,reconciliation_status:'O'}:row);
    }
    const resultRow=canonicalResultRow(overlay.result);
    const keptPlayId=safePlayId(overlay.result?.keptPlayId)
      || safePlayId(resultRow?.id)
      || overlay.preferredPlayId
      || overlay.playIds[0];
    return projected.flatMap(row=>{
      const id=Number(row?.id);
      if(!selectedRow(row))return [row];
      if(id!==keptPlayId)return [];
      return [{...row,...resultRow,id:keptPlayId,source:resultRow?.source || 'native',reconciliation_status:'M'}];
    });
}

function overlaySettled(overlay:Overlay,rows:readonly any[],pendingOnly:boolean,syncCursor:number) {
  const target=Number(overlay.result?.syncCursor)||0;
  if(!overlay.result||!target||syncCursor<target)return false;
  // The Settings queue is intentionally only the pending subset. Absence from
  // that projection cannot prove that a deleted native fallback is absent from
  // Recent, nor that a merge survivor is the canonical reviewed row. Only the
  // full Recent projection may retire an overlay/tombstone.
  if(pendingOnly)return false;
  const selected=new Set(overlay.playIds);
  const selectedEvents=new Set(overlay.nativeEventIds);
  const selectedRow=(row:any)=>selected.has(Number(row?.id))||selectedEvents.has(String(row?.native_event_id || ''));
  const byId=new Map(rows.map(row=>[Number(row?.id),row]));
  if(overlay.action==='delete')return !rows.some(selectedRow);
  if(overlay.action==='confirm')return overlay.playIds.every(id=>byId.get(id)?.reconciliation_status==='O');
  const kept=safePlayId(overlay.result?.keptPlayId)||safePlayId(canonicalResultRow(overlay.result)?.id)||overlay.preferredPlayId||overlay.playIds[0];
  return !!kept&&byId.get(kept)?.reconciliation_status==='M'
    && overlay.playIds.every(id=>id===kept||!byId.has(id));
}

export function applyReconciliationOverlays(rows:readonly any[],pendingOnly=false,options:{syncCursor?:number}={}) {
  const syncCursor=Math.max(0,Number(options.syncCursor)||0);
  let projected=rows.map(row=>({...row}));
  for(const guard of settledGuards){
    // A cached response can carry the same cursor as the authoritative ACK.
    // Nothing at that cursor may legitimately undo the command, so retain the
    // guard through equality; a later delta cursor is the first superseding
    // authority.
    if(!syncCursor||syncCursor<=guard.targetCursor)projected=applyOverlay(projected,guard);
  }
  for(const overlay of [...overlays]){
    projected=applyOverlay(projected,overlay);
    if(overlaySettled(overlay,rows,pendingOnly,syncCursor)){
      const index=overlays.indexOf(overlay);
      if(index>=0)overlays.splice(index,1);
      settledGuards.push({...overlay,targetCursor:Number(overlay.result.syncCursor)});
      if(settledGuards.length>50)settledGuards.splice(0,settledGuards.length-50);
    }
  }
  return pendingOnly
    ? projected.filter(row=>row?.reconciliation_status!=='M'&&row?.reconciliation_status!=='O')
    : projected;
}

export function reconciliationOverlayStateForTests(){return {active:overlays.length,guards:settledGuards.length};}
export function resetReconciliationOverlaysForTests(){overlays.splice(0);settledGuards.splice(0);sequence=0;}
