export const VISUAL_CONTROLS_EVENT='stats:visual-controls';
export const VISUAL_STYLE_EVENT='stats:visual-style';
let visual={vu:false,lyrics:false};
export const readPlayerVisualState=()=>visual;
export function publishPlayerVisualState(vu:boolean,lyrics:boolean){
 if(visual.vu===vu&&visual.lyrics===lyrics)return;
 visual={vu,lyrics};window.dispatchEvent(new Event(VISUAL_CONTROLS_EVENT));
}
export function readLyricsStyle():'static'|'synced'{
 try{return localStorage.getItem('stats:lyrics-style')==='synced'?'synced':'static';}catch{return 'static';}
}
export function saveLyricsStyle(value:'static'|'synced'){
 try{localStorage.setItem('stats:lyrics-style',value);}catch{/* Keep the current UI usable. */}
 window.dispatchEvent(new CustomEvent(VISUAL_STYLE_EVENT,{detail:'lyrics'}));
}
