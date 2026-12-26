// Cache the repeating stereo-pair gradient. A single path reveals both channels.
export function neonSurface(canvas:HTMLCanvasElement,count:number){
  const ctx=canvas.getContext('2d');
  const tile=document.createElement('canvas');
  tile.width=128;tile.height=1;
  const ink=tile.getContext('2d');
  if(!ctx||!ink)return null;
  let pair=0,accent='',pattern:CanvasPattern|null=null;
  let feet=new Path2D();
  function palette(){
    const next=getComputedStyle(canvas).getPropertyValue('--accent').trim()||'#ffcc00';
    if(next===accent&&pattern)return;
    accent=next;
    const gradient=ink!.createLinearGradient(.14*128,0,.86*128,0);
    gradient.addColorStop(0,'#d6d6dc');
    gradient.addColorStop(1,`color-mix(in srgb, ${accent} 88%, #000)`);
    ink!.fillStyle=gradient;ink!.fillRect(0,0,128,1);
    pattern=ctx!.createPattern(tile,'repeat');
    pattern?.setTransform(new DOMMatrix().scale(pair/128,1));
  }
  function resize(){
    const box=canvas.getBoundingClientRect(),scale=Math.min(devicePixelRatio,2);
    canvas.width=Math.max(1,Math.round(box.width*scale));
    canvas.height=Math.max(1,Math.round(box.height*scale));
    pair=canvas.width/Math.max(1,count);
    feet=new Path2D();
    for(let b=0;b<count;b++){
      feet.rect((b+.14)*pair,canvas.height*169/170,.72*pair,canvas.height/170);
    }
    pattern=null;palette();
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  const theme=new MutationObserver(palette);
  for(const node of [document.documentElement,document.body])theme.observe(node,{attributes:true,attributeFilter:['class','style']});
  return {
    paint(levels:number[][]){
      const h=canvas.height;
      ctx.clearRect(0,0,canvas.width,h);
      const bars=new Path2D();
      for(let b=0;b<count;b++)for(let ch=0;ch<2;ch++){
        const height=levels[ch]?.[b]*h;
        if(height>0)bars.rect((b+.14+ch*.36)*pair,h-height,.36*pair,height);
      }
      if(pattern){ctx.fillStyle=pattern;ctx.fill(bars);}
      ctx.fillStyle='rgba(214,201,159,.35)';ctx.fill(feet);
    },
    dispose(){observer.disconnect();theme.disconnect();}
  };
}
