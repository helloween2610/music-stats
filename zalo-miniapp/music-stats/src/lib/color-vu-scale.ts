export const BLUE_VU_TICKS=[[-20,60],[-10,87],[-7,111],[-5,133],[-3,156],[-1,177],[0,188],[1,200],[3,222],[5,247]];
export const DARK_VU_TICKS=[[-20,55],[-10,88],[-7,107],[-5,126],[-3,148],[-1,176],[0,196],[1,217],[2,239],[3,254]];
export function colorVUPoint(x:number,blue:boolean):[number,number]{return [x,(blue?83:86)+(x-150)**2*(blue?.0017:.0011)];}
export function colorVUNeedle(db:number,blue:boolean){
 const ticks=blue?BLUE_VU_TICKS:DARK_VU_TICKS;
 const value=Math.max(ticks[0][0],Math.min(ticks[ticks.length-1][0],db));
 let x=ticks[0][1];
 for(let i=1;i<ticks.length;i++)if(value<=ticks[i][0]){const [a,ax]=ticks[i-1],[b,bx]=ticks[i];x=ax+(bx-ax)*(value-a)/(b-a);break;}
 const [,y]=colorVUPoint(x,blue),dx=x-150,dy=(blue?161.5:155)-y;
 return {angle:Math.atan2(dx,dy)*180/Math.PI,radius:blue?101:96};
}
