/** Keep occurrence identity intact, including duplicate songs in one playlist. */
export function playlistRemovalSelection(ids:readonly string[],pids:readonly string[],indices:readonly number[]):number[]{
 if(!ids.length||ids.some(id=>!id)||!pids.length||indices.length!==pids.length||new Set(indices).size!==indices.length||indices.some((index,k)=>!Number.isInteger(index)||index<0||index>=ids.length||ids[index].toUpperCase()!==pids[k].toUpperCase()))throw new Error('Danh sách bài đã thay đổi. Hãy mở lại và chọn lại.');
 return [...indices].sort((a,b)=>a-b);
}
