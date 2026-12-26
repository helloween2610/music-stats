import {registerMemoryProbe} from './memory-diagnostics';
import { API_BASE, API_TOKEN, IOS_APP, MAC_APP, BROWSER_PREVIEW } from '@/config';
import {readSavedPlaylistCovers,savePlaylistCover,removeSavedPlaylistCover} from './playlist-cover-store';

type CustomCover={src:string;tileSrc?:string;blob?:Blob;updatedAt:string};
const CUSTOM_COVERS_KEY='music-stats:playlist-custom-covers:v1';
export const PLAYLIST_COVERS_EVENT='music-stats:playlist-custom-covers-changed';
const coverKey=(value:unknown)=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
let customCovers:Record<string,CustomCover>=(()=>{
  if(typeof window==='undefined')return {};
  try{const value=JSON.parse(window.localStorage.getItem(CUSTOM_COVERS_KEY)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}
})();
let revision=0,loading:Promise<void>|null=null,lastLoadedAt=0;
let restored:Promise<void>|undefined;
function restoreCovers(){
  return restored??=readSavedPlaylistCovers().then(rows=>{
    let changed=false;
    for(const row of rows)if(!customCovers[row.key]||!customCovers[row.key].blob){customCovers[row.key]={src:URL.createObjectURL(row.blob),blob:row.blob,updatedAt:row.updatedAt};changed=true;}
    if(changed)publish();
  });
}
const tileJobs=new Map<string,Promise<void>>();
registerMemoryProbe('playlist-covers',()=>({covers:Object.keys(customCovers).length,tiles:Object.values(customCovers).filter(c=>!!c.tileSrc).length,blobBytes:Object.values(customCovers).reduce((n,c)=>n+(c.blob?.size||0),0),pending:tileJobs.size}));
const listeners=new Set<()=>void>();
const publish=()=>{revision++;listeners.forEach(listener=>listener());try{window.dispatchEvent(new Event(PLAYLIST_COVERS_EVENT));}catch{}};
const persist=()=>{try{const durable=Object.fromEntries(Object.entries(customCovers).filter(([,cover])=>!cover.src.startsWith('blob:')));window.localStorage.setItem(CUSTOM_COVERS_KEY,JSON.stringify(durable));}catch{}};
const releaseCover=(cover?:Partial<CustomCover>)=>{for(const src of new Set([cover?.src,cover?.tileSrc]))if(src?.startsWith('blob:'))try{URL.revokeObjectURL(src);}catch{}};
const replaceCover=(key:string,next:CustomCover)=>{releaseCover(customCovers[key]);customCovers={...customCovers,[key]:next};};
const removeCover=(key:string)=>{if(!customCovers[key])return false;releaseCover(customCovers[key]);const next={...customCovers};delete next[key];customCovers=next;return true;};

function canvasBlob(canvas:HTMLCanvasElement){
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Không dựng được tile cover.')),'image/jpeg',.82));
}
async function decodeCover(blob:Blob){
  if(typeof createImageBitmap==='function')try{return await createImageBitmap(blob);}catch{}
  const src=URL.createObjectURL(blob);
  try{
    const image=new Image();image.decoding='async';image.src=src;
    await image.decode();return image;
  }finally{URL.revokeObjectURL(src);}
}
// Separable box blur works in WKWebView without CanvasRenderingContext2D.filter.
function blurFooter(context:CanvasRenderingContext2D,width:number,height:number) {
  const image=context.getImageData(0,0,width,height),pixels=image.data;
  const scratch=new Uint8ClampedArray(pixels.length),radius=8,windowSize=radius*2+1;
  for(let pass=0;pass<2;pass++){
    for(const horizontal of [true,false]){
      const input=horizontal?pixels:scratch,output=horizontal?scratch:pixels;
      const lines=horizontal?height:width,length=horizontal?width:height;
      const index=(line:number,position:number)=>horizontal?(line*width+position)*4:(position*width+line)*4;
      for(let line=0;line<lines;line++)for(let channel=0;channel<4;channel++){
        let sum=0;
        for(let k=-radius;k<=radius;k++)sum+=input[index(line,Math.max(0,Math.min(length-1,k)))+channel];
        for(let x=0;x<length;x++){
          output[index(line,x)+channel]=sum/windowSize;
          sum+=input[index(line,Math.min(length-1,x+radius+1))+channel]-input[index(line,Math.max(0,x-radius))+channel];
        }
      }
    }
  }
  context.putImageData(image,0,0);
}
async function buildPlaylistTile(blob:Blob){
  // Match scripts/optimize-playlist-covers.py: a 512px square followed by a
  // reflected 143px footer, blurred and progressively darkened for metadata.
  const image=await decodeCover(blob),size=512,footerHeight=143;
  const tile=document.createElement('canvas');tile.width=size;tile.height=size+footerHeight;
  const footer=document.createElement('canvas');footer.width=size;footer.height=footerHeight;
  const raw=document.createElement('canvas');raw.width=size;raw.height=footerHeight;
  const seam=document.createElement('canvas');
  try {
  const tileContext=tile.getContext('2d'),footerContext=footer.getContext('2d'),rawContext=raw.getContext('2d');
  if(!tileContext||!footerContext||!rawContext)throw new Error('Canvas cover không khả dụng.');
  tileContext.drawImage(image,0,0,size,size);
  const sourceHeight=('naturalHeight' in image&&image.naturalHeight)||image.height||size,sourceWidth=('naturalWidth' in image&&image.naturalWidth)||image.width||size;
  const sourceFooterHeight=Math.min(sourceHeight,sourceHeight*footerHeight/size);
  rawContext.save();rawContext.translate(0,footerHeight);rawContext.scale(1,-1);
  rawContext.drawImage(image,0,Math.max(0,sourceHeight-sourceFooterHeight),sourceWidth,sourceFooterHeight,0,0,size,footerHeight);
  rawContext.restore();
  footerContext.drawImage(raw,-16,-16,size+32,footerHeight+32);
  blurFooter(footerContext,size,footerHeight);
  for(let y=0;y<footerHeight;y++){
    const alpha=(18+(120-18)*Math.pow(y/Math.max(1,footerHeight-1),1.15))/255;
    footerContext.fillStyle=`rgba(4,6,10,${alpha})`;footerContext.fillRect(0,y,size,1);
  }
  seam.width=size;seam.height=footerHeight;
  const seamContext=seam.getContext('2d');if(!seamContext)throw new Error('Canvas cover không khả dụng.');
  seamContext.drawImage(raw,0,0);seamContext.globalCompositeOperation='destination-in';
  const fade=seamContext.createLinearGradient(0,0,0,38);fade.addColorStop(0,'#000');fade.addColorStop(1,'transparent');
  seamContext.fillStyle=fade;seamContext.fillRect(0,0,size,footerHeight);footerContext.drawImage(seam,0,0);
  tileContext.drawImage(footer,0,size);
  return await canvasBlob(tile);
  } finally {
    if('close' in image&&typeof image.close==='function')image.close();
    else if(image instanceof HTMLImageElement)image.src='';
    for(const canvas of [tile,footer,raw,seam])canvas.width=canvas.height=0;
  }
}
async function fetchCoverAsset(key:string,updatedAt:string){
  const image=await fetch(API_BASE+'/playlist-covers/image?key='+encodeURIComponent(key)+'&v='+encodeURIComponent(updatedAt),{headers:{Authorization:'Bearer '+API_TOKEN},cache:'no-store'});
  if(!image.ok)throw new Error('Không tải được cover vừa lưu.');
  const blob=await image.blob();
  await savePlaylistCover({key,updatedAt,blob});
  return {src:URL.createObjectURL(blob),blob};
}
function ensurePlaylistTile(key:string,cover:CustomCover){
  if(cover.tileSrc||tileJobs.has(key))return;
  if(!cover.blob&&!cover.src)return;
  const updatedAt=cover.updatedAt;
  const loadBlob=cover.blob
    ? Promise.resolve(cover.blob)
    : fetch(cover.src).then(r=>{if(!r.ok)throw new Error('cover fetch failed');return r.blob();});
  const job=loadBlob.then(sourceBlob=>buildPlaylistTile(sourceBlob).then(tileBlob=>({sourceBlob,tileBlob}))).then(({sourceBlob,tileBlob})=>{
    const current=customCovers[key];
    if(!current||current.updatedAt!==updatedAt)return;
    customCovers={...customCovers,[key]:{...current,blob:current.blob||sourceBlob,tileSrc:URL.createObjectURL(tileBlob)}};publish();
  }).catch(()=>{}).finally(()=>tileJobs.delete(key));
  tileJobs.set(key,job);
}

export const playlistCoverSnapshot=()=>revision;
export const subscribePlaylistCovers=(listener:()=>void)=>{listeners.add(listener);void loadCustomPlaylistCovers();return()=>listeners.delete(listener);};
export function rememberCustomPlaylistCover(name:string,src:string,updatedAt=new Date().toISOString()){
  const key=coverKey(name);if(!key||!src)return;
  replaceCover(key,{src,updatedAt});persist();publish();
}
export async function refreshCustomPlaylistCover(name:string,serverKey:string,updatedAt:string){
  const key=coverKey(name),remoteKey=coverKey(serverKey);if(!key||!remoteKey||!updatedAt)throw new Error('Cover vừa lưu không hợp lệ.');
  replaceCover(key,{...await fetchCoverAsset(remoteKey,updatedAt),updatedAt});persist();publish();
}
export function loadCustomPlaylistCovers(force=false){
  if(loading)return loading;
  if(!force&&lastLoadedAt&&Date.now()-lastLoadedAt<60000)return Promise.resolve();
  loading=(async()=>{
    await restoreCovers();
    if(typeof navigator!=='undefined'&&navigator.onLine===false)return;
    const response=await fetch(API_BASE+'/playlist-covers',{headers:{Authorization:'Bearer '+API_TOKEN}});
    if(!response.ok)return;
    const data=await response.json() as {rows?:{key:string;updatedAt:string}[]};
    if(!Array.isArray(data.rows)||data.rows.some(row=>typeof row.key!=='string'||typeof row.updatedAt!=='string'))return;
    const remoteKeys=new Set((data.rows||[]).map(row=>coverKey(row.key)).filter(Boolean));
    let changed=false;
    for(const row of data.rows||[]){
      const key=coverKey(row.key),current=customCovers[key];
      if(!key||current?.updatedAt===row.updatedAt&&current.blob)continue;
      try{replaceCover(key,{...await fetchCoverAsset(key,row.updatedAt),updatedAt:row.updatedAt});changed=true;}catch{}
    }
    for(const key of Object.keys(customCovers))if(!remoteKeys.has(key)){changed=removeCover(key)||changed;await removeSavedPlaylistCover(key);}
    lastLoadedAt=Date.now();
    if(changed){persist();publish();}
  })().catch(()=>{}).finally(()=>{loading=null;});
  return loading;
}

const FIXED_PLAYLIST_COVERS:Readonly<Record<string,string>>=Object.freeze({
  'DC1974D6FD6AB3FF':'aephanemer-seated-v2.jpg',
  '1102474851152425574':'aephanemer-seated-v2.jpg',
  '2B083DB03402B3E1':'no-clear-mind-v1.jpg',
  '9098034683234148526':'no-clear-mind-v1.jpg',
  '6DE7854A421C6E3C':'04-sad-bal-collect-v1.jpg',
  '3479940263296112354':'04-sad-bal-collect-v1.jpg',
  'EFFFC41AA3AF542F':'02-post-r-collect-v1.jpg',
  '12269993976524347875':'02-post-r-collect-v1.jpg',
  'E1E185BE634ADA2B':'02-symp-goth-bal-collect-v1.jpg',
  '13640568555076915696':'02-symp-goth-bal-collect-v1.jpg',
  '9E5ADA2437C70D39':'01-melodeath-metal-collect-v1.jpg',
  '4777081261659436257':'01-melodeath-metal-collect-v1.jpg',
  '0184AC7CC50ACB6F':'06-1-wts-silver-leaves-v1.jpg',
  '6505937382104731725':'06-1-wts-silver-leaves-v1.jpg',
  'FE36662DAC67336D':'01-2-aep-instru-guitar-v2.jpg',
  'CB06A61DF3C804DD':'mono-everlasting-light-v1.jpg',
  '14214062419088603865':'mono-everlasting-light-v1.jpg',
  'E589BC050D49F84C':'04-3-sweet-vocal-v1.jpg',
  '1246328149749815365':'04-3-sweet-vocal-v1.jpg',
  '670495259403444178':'01-instru-metal-collect-v1.jpg',
  '5423522079908054541':'01-2-instru-melodeath-metal-v1.jpg',
  '15943323372359249375':'m01-atavistia-v1.jpg',
  '16881905157672714145':'m01-in-flames-v1.jpg',
  '18393980904464906316':'m01-old-melodeath-metal-v1.jpg',
  '7801372571263160719':'m09-melodeath-metal-v1.jpg',
  '2254862495284280931':'04-dark-folk-collect-v1.jpg',
  '16378440675204905236':'mono-best-v1.jpg',
  '12EDFB0634781E80':'01-7-journey-v1.jpg',
  '16666748559032352823':'01-7-journey-v1.jpg',
  '6577964635818223654':'01-2-aep-instru-guitar-v2.jpg',
  '799E5845AB5F2C63':'m01-in-flames-v1.jpg',
  '58E332CF28CC8274':'03-5-wts-melodeath-metal-v1.jpg',
  '9603423666145234379':'03-5-wts-melodeath-metal-v1.jpg',
  '645FEE07E58A9171':'m09-melodeath-neo-folk-metal-v1.jpg',
  '12773733100184938074':'m09-melodeath-neo-folk-metal-v1.jpg',
  '7915F0BBCCBA3FE1':'02-metal-bal-collect-v1.jpg',
  '6435168855043359101':'02-metal-bal-collect-v1.jpg',
  'BC05A40934DA95C3':'mono-stars-v1.jpg',
  '5930146842861006565':'mono-stars-v1.jpg',
  '679B9663C93FDC8A':'02-3-wts-melodeath-ballad-v1.jpg',
  '9603855872365013101':'02-3-wts-melodeath-ballad-v1.jpg',
  '448B0F40386DF2D1':'01-7-melodic-riffs-v1.jpg',
  '1245074062611951587':'01-7-melodic-riffs-v1.jpg',
  'BC039064D7B6C89A':'epica-plt-v1.jpg',
  '10683666652116806935':'epica-plt-v1.jpg',
  '977056A79AA2F401':'tyr-plt-v1.jpg',
  '16666386245666584043':'tyr-plt-v1.jpg',
  '8D01F9DA7E152EF8':'wintersun-plt-v1.jpg',
  '10160676951138053880':'wintersun-plt-v1.jpg',
  'name:aephanemer plt':'aephanemer-seated-v2.jpg',
  'name:no clear mind plt':'no-clear-mind-v1.jpg',
  'name:04 sad bal. collect':'04-sad-bal-collect-v1.jpg',
  'name:02 post-r. collect':'02-post-r-collect-v1.jpg',
  'name:02 symp./goth. bal. collect':'02-symp-goth-bal-collect-v1.jpg',
  'name:01 melodeath metal collect':'01-melodeath-metal-collect-v1.jpg',
  'name:06.1 wts silver leaves':'06-1-wts-silver-leaves-v1.jpg',
  'name:mono everlasting light':'mono-everlasting-light-v1.jpg',
  'name:04.3 sweet vocal':'04-3-sweet-vocal-v1.jpg',
  'name:01 instru metal collect':'01-instru-metal-collect-v1.jpg',
  'name:01.2 instru. melodeath metal':'01-2-instru-melodeath-metal-v1.jpg',
  'name:m01 atavistia plt':'m01-atavistia-v1.jpg',
  'name:m01 in flames plt':'m01-in-flames-v1.jpg',
  'name:m01 old melodeath metal':'m01-old-melodeath-metal-v1.jpg',
  'name:m09 melodeath metal':'m09-melodeath-metal-v1.jpg',
  'name:04 dark folk collect':'04-dark-folk-collect-v1.jpg',
  'name:mono best':'mono-best-v1.jpg',
  'name:01.7 journey':'01-7-journey-v1.jpg',
  'name:01.2 aep instru.':'01-2-aep-instru-guitar-v2.jpg',
  'name:03.5 wts melodeath metal':'03-5-wts-melodeath-metal-v1.jpg',
  'name:m09 melodeath neo-folk metal':'m09-melodeath-neo-folk-metal-v1.jpg',
  'name:02 metal bal. collect':'02-metal-bal-collect-v1.jpg',
  'name:mono stars':'mono-stars-v1.jpg',
  'name:02.3 wts melodeath ballad':'02-3-wts-melodeath-ballad-v1.jpg',
  'name:01.7 melodic riffs':'01-7-melodic-riffs-v1.jpg',
  'name:epica plt':'epica-plt-v1.jpg',
  'name:týr plt':'tyr-plt-v1.jpg',
  'name:wintersun plt':'wintersun-plt-v1.jpg',
  'name:dragonforce plt':'dragonforce-plt-v1.jpg',
});

export function fixedPlaylistCover(row:{id?:string;name:string}) {
  const custom=customCovers[coverKey(row.name)]?.src;
  if(custom)return custom;
  const nameKey=`name:${row.name.normalize('NFC').trim().toLocaleLowerCase('vi')}`;
  const file=(row.id&&FIXED_PLAYLIST_COVERS[row.id]) || FIXED_PLAYLIST_COVERS[nameKey];
  // Native shells serve public assets at the origin root, even on nested routes.
  const base=IOS_APP||MAC_APP||BROWSER_PREVIEW?'/':import.meta.env.BASE_URL;
  return file ? `${base}playlist-covers/${file}` : '';
}

export function fixedPlaylistTile(row:{id?:string;name:string}) {
  const key=coverKey(row.name),custom=customCovers[key];
  if(custom){ensurePlaylistTile(key,custom);return custom.tileSrc||custom.src;}
  const square=fixedPlaylistCover(row);
  return square ? square.replace(/\.jpg$/,'-tile.jpg') : '';
}
