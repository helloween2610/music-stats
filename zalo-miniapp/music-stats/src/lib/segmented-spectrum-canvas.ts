export function spectrumLitRows(level:number,phosphor:boolean) {
  return Math.floor(Math.max(0,Math.min(1,level))*(phosphor?21:28));
}

// Rasterize the static LED grid once per resize. Animation only copies bounded
// column slices; no animated SVG clip paths or per-cell DOM updates.
export function segmentedSpectrumCanvas(canvas:HTMLCanvasElement,phosphor:boolean,channel:number,count:number) {
  const ctx=canvas.getContext('2d');
  const sheet=document.createElement('canvas');
  let last:number[]=[],peaks:number[]=[],color='#78bed1',painted='';
  const paint=(levels:number[],held:number[])=>{
    last=levels;peaks=held;
    if(!ctx||!canvas.width||!canvas.height)return;
    const lit=levels.map(v=>spectrumLitRows(v,phosphor));
    const peakRows=held.map(v=>spectrumLitRows(v,phosphor));
    const key=lit.join(',')+(phosphor?'':':'+peakRows.join(','));
    if(key===painted)return;
    painted=key;
    const rowStep=phosphor?8:6,rowStart=phosphor?4:3.5,rowCount=phosphor?21:28;
    const sx=canvas.width/308,sy=canvas.height/170,step=296/count,width=step*.72;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.globalAlpha=.09;ctx.drawImage(sheet,0,0);ctx.globalAlpha=1;
    for(let b=0;b<count;b++){
      const x=(12+b*step+(step-width)/2-(channel?12:0))*sx;
      const n=lit[b]||0,y=(rowStart+(rowCount-n)*rowStep)*sy;
      const h=canvas.height-y;
      if(n>0)ctx.drawImage(sheet,x,y,width*sx,h,x,y,width*sx,h);
      if(phosphor&&n>0){
        // The trail follows the same grid; never fill the gaps between cells.
        for(let row=1;row<=4&&n+row<=rowCount;row++){
          const top=(rowStart+(rowCount-n-row)*rowStep)*sy;
          ctx.globalAlpha=.7*(1-row/5);
          ctx.drawImage(sheet,x,top,width*sx,6*sy,x,top,width*sx,6*sy);
        }
        ctx.globalAlpha=1;
      }else if(!phosphor&&(peakRows[b]||0)>0){
        const top=rowStart+(rowCount-peakRows[b])*rowStep;
        ctx.fillStyle='#f3ffe9';ctx.fillRect(x,(top-1.2)*sy,width*sx,1.2*sy);
      }
    }
  };
  const resize=()=>{
    const box=canvas.getBoundingClientRect(),dpr=Math.min(2,window.devicePixelRatio||1);
    canvas.width=sheet.width=Math.max(1,Math.round(box.width*dpr));
    canvas.height=sheet.height=Math.max(1,Math.round(box.height*dpr));
    const ink=sheet.getContext('2d')!;
    const sx=canvas.width/308,sy=canvas.height/170;
    color=getComputedStyle(canvas).color;
    const gradient=ink.createLinearGradient(0,canvas.height,0,0);
    if(phosphor){gradient.addColorStop(0,`color-mix(in srgb, ${color} 65%, white)`);gradient.addColorStop(.62,color);gradient.addColorStop(1,`color-mix(in srgb, ${color} 80%, #080c12)`);}
    else{gradient.addColorStop(0,color);gradient.addColorStop(71/170,color);gradient.addColorStop(71/170,'#e5cb16');gradient.addColorStop(113/170,'#e5cb16');gradient.addColorStop(113/170,'#f54b26');gradient.addColorStop(1,'#f54b26');}
    ink.fillStyle=gradient;
    const step=296/count,width=step*.72;
    for(let b=0;b<count;b++)for(let y=phosphor?4:3.5;y<170;y+=phosphor?8:6){
      ink.fillRect((12+b*step+(step-width)/2-(channel?12:0))*sx,y*sy,width*sx,Math.min(phosphor?6:4.5,170-y)*sy);
    }
    painted='';paint(last,peaks);
  };
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  return {paint,dispose:()=>observer.disconnect()};
}
