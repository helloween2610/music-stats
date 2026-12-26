import bundledCoverTones from './bundled-cover-title-tones.json';
const coverTitleColors={
  gold:'var(--meta-gold)',purple:'var(--meta-purple)',sage:'var(--meta-sage)',
  cyan:'var(--meta-cyan)',gray:'var(--meta-gray)',
  silver:'#e1e3e6',ivory:'#fff1cf',rose:'#ffb3b3',peach:'#ffd0ad',pink:'#f4bddd',lavender:'#c8c5ff',mint:'#b5ead8',
};
export type CoverTitleTone=keyof typeof coverTitleColors;
export const coverTitleColor=(tone:CoverTitleTone)=>coverTitleColors[tone];
const cache=new Map<string,CoverTitleTone>();
// Art-directed accents for covers whose small focal highlights lose to broad cool scenery.
export function curatedCoverTitleTone(name:string):CoverTitleTone|undefined {
  const key=name.normalize('NFC').trim().toLowerCase();
  if(key==='02.7 sirens')return 'lavender';
  if(key==='01.2 aep instru.')return 'gold';
  if(key==='a dream of wilderness'||key==='aephanemer plt')return 'gold';
  if(key==='07.7 voa modern tides')return 'mint';
  if(key==='06.7 voa tender waves'||key==='time')return 'mint';
  if(/^hymn to the immortal wind(?:$|\s*[–—-])/.test(key))return 'sage';
  if(key==='m01 in flames plt'||key==='the jester race')return 'rose';
  if(key==='metallica plt'||key==='mono best')return 'silver';
  if(key==='01.7 voa epic seas')return 'mint';
  if(key==='utopie')return 'sage';
  if(key==='02.1 nostalgia')return 'cyan';
  if(key==='mono everlasting light')return 'ivory';
  if(key==='týr plt')return 'sage';
  return undefined;
}
// Bundled artwork uses one precomputed palette on all runtimes, before image load.
// Uploaded/custom artwork still uses the small, bounded runtime sampler.
export const cachedCoverTitleTone=(url:string):CoverTitleTone|undefined=>{
  const path=url.split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/,'');
  return (bundledCoverTones as Record<string,CoverTitleTone>)[path]||cache.get(url);
};

// Weighted hue votes keep neutral snow/shadows from hiding the artwork's accent.
export function coverTitleTone(pixels:ArrayLike<number>):CoverTitleTone {
  const votes={gold:0,purple:0,sage:0,cyan:0,rose:0,peach:0,pink:0,lavender:0,mint:0};let chroma=0,count=0;
  for(let i=0;i<pixels.length;i+=4){
    if(pixels[i+3]<128)continue;
    const r=pixels[i]/255,g=pixels[i+1]/255,b=pixels[i+2]/255;
    const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
    if(max<.12||max>.96)continue;
    count++;chroma+=delta;
    if(delta<.06)continue;
    let hue=max===r?((g-b)/delta)%6:max===g?(b-r)/delta+2:(r-g)/delta+4;
    hue=(hue*60+360)%360;
    const tone=hue<15||hue>=350?'rose':hue<40?'peach':hue<75?'gold':hue<150?'sage':hue<175?'mint':hue<220?'cyan':hue<270?'lavender':hue<305?'purple':'pink';
    votes[tone]+=delta*delta*(delta/max)*Math.sqrt(max);
  }
  if(!count||chroma/count<.045)return 'gray';
  return (Object.keys(votes) as Array<keyof typeof votes>).reduce((a,b)=>votes[a]>=votes[b]?a:b);
}
export function sampleCoverTitleTone(img:HTMLImageElement):CoverTitleTone {
  const key=img.currentSrc||img.src;
  const existing=cachedCoverTitleTone(key);if(existing)return existing;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=24;
  try {
    const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return 'gray';
    // Exclude the blurred caption extension at the bottom of the tile.
    ctx.drawImage(img,0,0,img.naturalWidth,img.naturalHeight*.8,0,0,24,24);
    const tone=coverTitleTone(ctx.getImageData(0,0,24,24).data);
    if(cache.size>=128)cache.delete(cache.keys().next().value!);
    cache.set(key,tone);return tone;
  } catch {return 'gray';}
  finally {canvas.width=canvas.height=0;}
}
