export type PlayPresentation = 'normal'|'lyrics'|'meter';
export const PLAY_PRESENTATION_EVENT='stats:play-presentation';
let pending:{mode:PlayPresentation;title:string;artist:string;expires:number}|undefined;
export function requestPlayPresentation(mode:PlayPresentation,title:string,artist:string){
 pending={mode,title,artist,expires:Date.now()+30000};
 window.dispatchEvent(new Event(PLAY_PRESENTATION_EVENT));
}
export function consumePlayPresentation(title:string,artist:string){
 if(pending&&Date.now()>pending.expires)pending=undefined;
 if(!pending||pending.title!==title||pending.artist!==artist)return;
 const mode=pending.mode;pending=undefined;return mode;
}
