// Commit only on release, unless scrolling or another gesture cancelled the tap.
export function createLyricTap(fire:(at:number)=>void) {
  let pending:{id:number;x:number;y:number;at:number}|undefined;
  const cancel=()=>{pending=undefined;};
  const move=(id:number,x:number,y:number)=>{if(pending&&(pending.id!==id||Math.hypot(x-pending.x,y-pending.y)>8))cancel();};
  return {cancel,move,
    start(id:number,x:number,y:number,at:number){pending={id,x,y,at};},
    end(id:number,x:number,y:number){move(id,x,y);const value=pending;cancel();if(value)fire(value.at);},
  };
}
