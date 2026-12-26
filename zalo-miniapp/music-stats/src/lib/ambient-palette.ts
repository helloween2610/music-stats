type Hsl={h:number;s:number;l:number};
type Rgb={r:number;g:number;b:number};

const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));

function rgbToHsl(red:number,green:number,blue:number):Hsl {
  const r=red/255,g=green/255,b=blue/255;
  const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min;
  let h=0;
  if(delta){
    if(max===r)h=60*(((g-b)/delta)%6);
    else if(max===g)h=60*((b-r)/delta+2);
    else h=60*((r-g)/delta+4);
  }
  if(h<0)h+=360;
  const l=(max+min)/2;
  const s=delta===0?0:delta/(1-Math.abs(2*l-1));
  return {h,s:s*100,l:l*100};
}

export function ambientFlatPalette(pixels:Uint8ClampedArray,width:number,height:number,muted=true,byPopulation=false) {
  const samples:Rgb[]=[];
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=(y*width+x)*4;
    if(pixels[offset+3]<96)continue;
    samples.push({r:pixels[offset],g:pixels[offset+1],b:pixels[offset+2]});
  }
  if(!samples.length)samples.push({r:30,g:30,b:34});
  const average=samples.reduce((sum,color)=>({r:sum.r+color.r,g:sum.g+color.g,b:sum.b+color.b}),{r:0,g:0,b:0});
  average.r/=samples.length; average.g/=samples.length; average.b/=samples.length;
  const shadowSamples=[...samples]
    .sort((a,b)=>luminance(a)-luminance(b))
    .slice(0,Math.max(1,Math.ceil(samples.length*.35)));
  const shadow=shadowSamples.reduce((sum,color)=>({r:sum.r+color.r,g:sum.g+color.g,b:sum.b+color.b}),{r:0,g:0,b:0});
  shadow.r/=shadowSamples.length; shadow.g/=shadowSamples.length; shadow.b/=shadowSamples.length;
  const centers:Rgb[]=[samples.reduce((best,color)=>distance(color,average)>distance(best,average)?color:best,samples[0])];
  while(centers.length<9){
    centers.push(samples.reduce((best,color)=>nearestDistance(color,centers)>nearestDistance(best,centers)?color:best,samples[0]));
  }
  for(let iteration=0;iteration<6;iteration++){
    const groups=centers.map(()=>({r:0,g:0,b:0,count:0}));
    for(const color of samples){
      let nearest=0;
      for(let index=1;index<centers.length;index++)if(distance(color,centers[index])<distance(color,centers[nearest]))nearest=index;
      const group=groups[nearest];
      group.r+=color.r; group.g+=color.g; group.b+=color.b; group.count++;
    }
    groups.forEach((group,index)=>{
      if(group.count)centers[index]={r:group.r/group.count,g:group.g/group.count,b:group.b/group.count};
    });
  }
  const populations=centers.map(()=>0);
  if(byPopulation)for(const color of samples){
    let nearest=0;
    for(let i=1;i<centers.length;i++)if(distance(color,centers[i])<distance(color,centers[nearest]))nearest=i;
    populations[nearest]++;
  }
  const shadowTone=rgbToHsl(shadow.r,shadow.g,shadow.b);
  return centers
    .map((color,index)=>({...rgbToHsl(color.r,color.g,color.b),population:populations[index]}))
    .sort((a,b)=>byPopulation?b.population-a.population:a.h-b.h || b.s-a.s)
    .map(color=>{
      if(!muted)return `hsl(${Math.round(color.h)} ${Math.round(color.s)}% ${Math.round(color.l)}%)`;
      const hue=Math.round(color.h);
      const saturation=Math.round(clamp(color.s*.42+shadowTone.s*.18,10,42));
      const lightness=Math.round(clamp(color.l*.32+shadowTone.l*.68,8,17));
      return `hsl(${hue} ${saturation}% ${lightness}% / .5)`;
    });
}

const luminance=(color:Rgb)=>color.r*.2126+color.g*.7152+color.b*.0722;
const distance=(a:Rgb,b:Rgb)=>(a.r-b.r)**2+(a.g-b.g)**2+(a.b-b.b)**2;
const nearestDistance=(color:Rgb,centers:Rgb[])=>Math.min(...centers.map(center=>distance(color,center)));
