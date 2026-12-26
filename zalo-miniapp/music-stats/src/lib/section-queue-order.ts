/** Shuffle starts the selected occurrence first, then includes the whole list.
 * Sequential Play From Here keeps its existing suffix semantics. */
export function sectionQueueOrder<T>(items:T[],index:number,shuffle:boolean):T[]{
  if(!Number.isInteger(index)||index<0||index>=items.length)return [];
  return shuffle?[items[index],...items.slice(0,index),...items.slice(index+1)]:items.slice(index);
}
