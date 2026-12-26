import { MANUAL_RECONCILIATION_ENABLED } from "./lastfm-policy";
import {postJson} from './api';
import {syncLocalStats, type LocalStatsSyncResult} from './local-stats-sync';

export type PlayReconciliationAction='merge'|'delete'|'confirm';
type PostResult={status:number|string|null;data:any;code:string};
type Dependencies={
  post:(path:string,body:unknown,options:{timeoutMs:number})=>Promise<PostResult>;
  sync:(force:boolean)=>Promise<LocalStatsSyncResult>;
  commandId:()=>string;
};

const defaults:Dependencies={
  post:postJson,
  sync:syncLocalStats,
  commandId:()=>`reconcile:${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
};

export async function reconcilePlayRecords(
  action:PlayReconciliationAction,
  values:unknown[],
  dependencies:Partial<Dependencies>={},
){
  if (!MANUAL_RECONCILIATION_ENABLED) return {ok:false as const,state:"definite_failure" as const,status:403,code:"reconciliation_disabled",uncertain:false,localApplied:false};
  const ids=Array.from(new Set(values.map(Number).filter(id=>Number.isSafeInteger(id)&&id>0))).sort((a,b)=>a-b).slice(0,100);
  if(!ids.length)return {ok:false as const,state:'definite_failure' as const,status:null,code:'play_ids_required',uncertain:false,localApplied:false};
  const deps={...defaults,...dependencies};
  const commandId=deps.commandId();
  const body={action,playIds:ids,commandId};
  let response:PostResult={status:null,data:null,code:''};
  for(let attempt=0;attempt<2;attempt+=1){
    response=await deps.post('/plays/reconcile',body,{timeoutMs:8_000});
    if(response.status===200)break;
    if(response.status!=='timeout'&&response.status!=='mạng')break;
  }
  if(response.status!==200||response.data?.ok!==true){
    const uncertain=response.status==='timeout'||response.status==='mạng'
      || (typeof response.status==='number'&&response.status>=500);
    // A transport/5xx response can be lost after D1 committed. Pull once in
    // case the authoritative delta is already visible, but leave presentation
    // pending until a durable ACK is replayed. Only a definite 4xx is safe to
    // roll back.
    const sync=uncertain
      ? await deps.sync(true).catch(error=>({ok:false as const,mode:'error' as const,error:String(error)}))
      : undefined;
    return {
      ok:false as const,state:(uncertain?'uncertain':'definite_failure') as 'uncertain'|'definite_failure',
      status:response.status,code:response.code||'reconciliation_failed',commandId,
      uncertain,localApplied:false,...(sync?{sync}:{}),
    };
  }
  // The HTTP ACK is authoritative. Pull its already-recorded local-sync row
  // immediately; a mirror failure must not relabel a committed server action
  // as failed. The ordinary delta remains the idempotent convergence path.
  const sync=await deps.sync(true).catch(error=>({ok:false as const,mode:'error' as const,error:String(error)}));
  const target=Number(response.data.syncCursor)||0;
  const cursor=Number((sync as any).cursor)||0;
  const localApplied=sync.ok===true&&(!target||cursor>=target);
  return {ok:true as const,state:'success' as const,status:200,data:response.data,commandId,uncertain:false,localApplied,sync};
}
