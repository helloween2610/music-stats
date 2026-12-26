/** Move selected occurrences as one block, preserving their original order. */
export function playlistMoveOrder(count:number, selected:readonly number[], from:number, to:number):number[] {
 const original=Array.from({length:count},(_,i)=>i), moving=[...new Set(selected)].sort((a,b)=>a-b);
 if(!moving.length||moving.some(i=>!Number.isInteger(i)||i<0||i>=count)||!moving.includes(from)||!Number.isInteger(to)||to<0||to>=count)throw new Error('Vị trí playlist chưa hợp lệ.');
 if(moving.includes(to))return original;
 const chosen=new Set(moving),remaining=original.filter(i=>!chosen.has(i));
 const boundary=to+(to>from?1:0), insertion=remaining.filter(i=>i<boundary).length;
 return [...remaining.slice(0,insertion),...moving,...remaining.slice(insertion)];
}
