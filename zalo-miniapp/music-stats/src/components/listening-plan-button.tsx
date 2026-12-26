import {useSyncExternalStore} from 'react';
import {listeningPlanSnapshot,subscribeListeningPlan,listeningPlanKey,toggleListeningPlan,type ListeningPlanItem} from '@/lib/listening-plan';
export function ListeningPlanButton({item,notify}:{item:ListeningPlanItem;notify:(message:string)=>void}){
  const rows=useSyncExternalStore(subscribeListeningPlan,listeningPlanSnapshot,listeningPlanSnapshot);
  const saved=rows.some(row=>listeningPlanKey(row)===listeningPlanKey(item));
  return <PlanBookmarkButton saved={saved} onToggle={()=>{try{const added=toggleListeningPlan(item);notify(added?'Đã thêm vào Muốn nghe.':'Đã bỏ khỏi Muốn nghe.');}catch{notify('Chưa lưu được Muốn nghe.');}}}/>;
}
export function PlanBookmarkButton({saved,onToggle}:{saved:boolean;onToggle:()=>void}) {
 const label=saved?'Bỏ khỏi Muốn nghe':'Thêm vào Muốn nghe';
  return <button type="button" className={'shortcut-icon-action listening-plan-button'+(saved?' is-active':'')} aria-label={label} aria-description={label} aria-pressed={saved} onClick={onToggle}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4Z"/>{saved&&<path d="m9 9 2 2 4-4"/>}</svg></button>;
}
