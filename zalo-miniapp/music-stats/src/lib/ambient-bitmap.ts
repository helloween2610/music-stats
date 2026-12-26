import {registerMemoryProbe} from './memory-diagnostics';
// Small CPU-filtered artwork avoids viewport-sized WebKit filter surfaces.
export const AMBIENT_BITMAP_SIZE=64;
export function softenAmbientPixels(input:Uint8ClampedArray,width:number,height:number) {
  let pixels=new Uint8ClampedArray(input);
  const radius=5;
  for(let pass=0;pass<3;pass++)for(const horizontal of [true,false]){
    const next=new Uint8ClampedArray(pixels.length);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++)for(let c=0;c<4;c++){
      let sum=0;
      for(let k=-radius;k<=radius;k++){
        const sx=horizontal?Math.max(0,Math.min(width-1,x+k)):x;
        const sy=horizontal?y:Math.max(0,Math.min(height-1,y+k));
        sum+=pixels[(sy*width+sx)*4+c];
      }
      next[(y*width+x)*4+c]=sum/(radius*2+1);
    }
    pixels=next;
  }
  for(let i=0;i<pixels.length;i+=4){
    const gray=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
    for(let c=0;c<3;c++)pixels[i+c]=Math.max(0,Math.min(255,(gray+(pixels[i+c]-gray)*1.48)*.7));
  }
  return pixels;
}

type AmbientBitmap={src:string;paletteSource:string};
const cache=new Map<string,AmbientBitmap>();
let serial:Promise<unknown>=Promise.resolve();
let pending=0;
registerMemoryProbe('ambient',()=>({entries:cache.size,pending}));
// Only one source decode at a time, even during fast route transitions.
export function ambientBitmap(source:string,signal?:AbortSignal):Promise<AmbientBitmap> {
  pending++;
  const run=serial.then(async()=>{
    if(signal?.aborted)throw new Error('Ambient image cancelled');
    const cached=cache.get(source);
    if(cached){cache.delete(source);cache.set(source,cached);return cached;}
    const image=new Image();
    image.crossOrigin='anonymous';image.decoding='async';
    const canvas=document.createElement('canvas');
    try {
      await new Promise<void>((resolve,reject)=>{
        const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);image.onload=image.onerror=null;};
        const abort=()=>{cleanup();image.src='';reject(new Error('Ambient image cancelled'));};
        const timer=setTimeout(()=>{cleanup();image.src='';reject(new Error('Ambient image timeout'));},8000);
        signal?.addEventListener('abort',abort,{once:true});
        image.onload=()=>{cleanup();resolve();};
        image.onerror=()=>{cleanup();reject(new Error('Ambient image unavailable'));};
        image.src=source;
      });
      canvas.width=canvas.height=AMBIENT_BITMAP_SIZE;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      if(!context)throw new Error('Ambient canvas unavailable');
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const paletteSource=canvas.toDataURL('image/png');
      const data=context.getImageData(0,0,canvas.width,canvas.height);
      data.data.set(softenAmbientPixels(data.data,canvas.width,canvas.height));
      context.putImageData(data,0,0);
      const result={src:canvas.toDataURL('image/png'),paletteSource};
      cache.set(source,result);
      while(cache.size>16)cache.delete(cache.keys().next().value!);
      return result;
    } finally {
      image.onload=image.onerror=null;image.src='';
      canvas.width=canvas.height=0;
    }
  });
  void run.finally(()=>pending--).catch(()=>{});
  serial=run.catch(()=>{});
  return run;
}
