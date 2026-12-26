// Keep stereo needle layers on the same physical-pixel phase after fitting.
// Otherwise a fractional half-width can rasterize identical strips differently.
export function vuPlaneLayout(width:number,height:number,faceHeight:number,left:number,top:number,dpr:number){
 const scale=Math.min(width/260.87,height/faceHeight);
 const ratio=Number.isFinite(dpr)&&dpr>0?dpr:1;
 const x=(width-260.87*scale)/2,y=(height-faceHeight*scale)/2;
 return {scale,x:Math.round((left+x)*ratio)/ratio-left,y:Math.round((top+y)*ratio)/ratio-top};
}
