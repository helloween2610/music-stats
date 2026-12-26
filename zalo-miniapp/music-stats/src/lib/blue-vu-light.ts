export const BLUE_VU_LIGHTS = [
  {id:'gray',label:'Xám',light:'#e1e5e6',mid:'#a2afb4',dark:'#414f58',edge:'#bccbd0',shade:'#293a44',ink:'#344650'},
  {id:'cyan',label:'Cyan',light:'#b9f4ff',mid:'#55bbdc',dark:'#00507b',edge:'#13a6d8',shade:'#003656',ink:'#315477'},
  {id:'sage',label:'Sage',light:'#e2eed5',mid:'#a4bd92',dark:'#405b48',edge:'#bed6a6',shade:'#283d32',ink:'#354d3d'},
  {id:'yellow',label:'Vàng nhạt',light:'#fff1bc',mid:'#d7bf79',dark:'#786034',edge:'#eed48d',shade:'#493c27',ink:'#59482f'},
  {id:'red',label:'Đỏ nhạt',light:'#ffded8',mid:'#d69a94',dark:'#793f46',edge:'#efb2a7',shade:'#4b2932',ink:'#663b46'},
] as const;
export function readBlueVULight(){
 try{const saved=localStorage.getItem('stats:blue-vu-light');return saved==='red'||saved==='random'?'random':BLUE_VU_LIGHTS.find(light=>light.id===saved)?.id||'cyan';}
 catch{return 'cyan';}
}

// Genre rules outrank the fallback; a song keeps its fallback throughout the session.
export function genreVULight(genre:string,random:number){
 const folded=genre.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
 if(folded.includes('nhac'))return 'yellow';
 if(folded.includes('symphonic'))return 'sage';
 if(folded.includes('metal'))return 'cyan';
 return BLUE_VU_LIGHTS[Math.min(4,Math.max(0,Math.floor(random*5)))].id;
}
