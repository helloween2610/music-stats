import { pathOf, Screen, TABS, TITLE, WEB_OVERVIEW_SCOPES } from "@/state";

export type PageTarget = { screen: Screen; id?: string | null };
export type PageParents = Record<string, PageTarget>;
export type VisitEntry = { page: PageTarget; scroll: number };
export type PersistedNavigation = {version:1;savedAt:number;current:VisitEntry;history:VisitEntry[]};

export const NAVIGATION_STORAGE_KEY='music-stats:navigation:v1';
const NAVIGATION_MAX_AGE=7*24*60*60*1000;
const TRANSIENT_SCREENS=new Set<Screen>(['search','notifications','player','widgetPreview']);
const SCREENS=new Set<Screen>(Object.keys(TITLE) as Screen[]);
const DETAILS_REQUIRING_ID=new Set<Screen>(['periodTop','playlist','song','artist','artistSongs','album']);

function safeVisit(value:any):VisitEntry|null {
  const screen=value?.page?.screen as Screen;
  if(!SCREENS.has(screen)||TRANSIENT_SCREENS.has(screen))return null;
  const rawId=value?.page?.id;
  const id=rawId==null?null:String(rawId);
  if((DETAILS_REQUIRING_ID.has(screen)&&!id)||id&&(!id.trim()||id.length>2048||/[?#]/.test(id)))return null;
  const scroll=Number(value?.scroll);
  return {page:{screen,...(id?{id}: {})},scroll:Number.isFinite(scroll)?Math.min(10_000_000,Math.max(0,scroll)):0};
}

export function persistedNavigation(history:VisitEntry[],current:PageTarget,currentScroll=0,savedAt=Date.now()):PersistedNavigation|null {
  const safeCurrent=safeVisit({page:current,scroll:currentScroll});
  if(!safeCurrent)return null;
  const safeHistory=history.map(entry=>safeVisit(entry)).filter((entry):entry is VisitEntry=>!!entry).slice(-64);
  return {version:1,savedAt,current:safeCurrent,history:safeHistory};
}

export function parsePersistedNavigation(raw:unknown,now=Date.now()):PersistedNavigation|null {
  let value:any=raw;
  if(typeof value==='string')try{value=JSON.parse(value);}catch{return null;}
  if(value?.version!==1||!Number.isFinite(Number(value.savedAt))||Number(value.savedAt)>now+60_000||now-Number(value.savedAt)>NAVIGATION_MAX_AGE)return null;
  const current=safeVisit(value.current);
  if(!current)return null;
  const history=Array.isArray(value.history)?value.history.map((entry:any)=>safeVisit(entry)).filter((entry:any):entry is VisitEntry=>!!entry).slice(-64):[];
  return {version:1,savedAt:Number(value.savedAt),current,history};
}

export function rememberVisit(history:VisitEntry[],page:PageTarget,scroll=0,limit=64):VisitEntry[] {
  const entry={page,scroll:Math.max(0,scroll)};
  const pagePath=pathOf(page.screen,page.id);
  const last=history[history.length-1];
  if(last&&pathOf(last.page.screen,last.page.id)===pagePath)return [...history.slice(0,-1),entry];
  return [...history,entry].slice(-limit);
}

export function previousVisit(history:VisitEntry[],current:PageTarget):{history:VisitEntry[];target:VisitEntry|null} {
  const next=[...history];
  const currentPath=pathOf(current.screen,current.id);
  while(next.length){
    const target=next.pop()!;
    if(pathOf(target.page.screen,target.page.id)!==currentPath)return {history:next,target};
  }
  return {history:next,target:null};
}

export function backVisit(history:VisitEntry[],current:PageTarget,fallback:PageTarget|null=null):{history:VisitEntry[];target:VisitEntry|null} {
  const previous=previousVisit(history,current);
  return previous.target||!fallback?previous:{history:previous.history,target:{page:fallback,scroll:0}};
}

export function backDestinationLabel(page:PageTarget|null):string {
  if(!page)return '';
  const id=String(page.id || '').trim();
  if(page.screen==='artist'||page.screen==='artistSongs')return id || TITLE[page.screen];
  if(page.screen==='album'&&id){
    try{
      const value=JSON.parse(id);
      if(Array.isArray(value)&&typeof value[1]==='string'&&value[1].trim())return value[1].trim();
    }catch{}
    const parts=id.split('~').map(part=>part.trim()).filter(Boolean);
    if(parts.length>1)return parts[parts.length-1];
  }
  return TITLE[page.screen];
}

const parentKey = (page:PageTarget,tab:number) => `${TABS[tab] || "today"}:${pathOf(page.screen,page.id)}`;
const savedParent = (page:PageTarget,tab:number,parents:PageParents) =>
  parents[parentKey(page,tab)] || parents[pathOf(page.screen,page.id)];
const saveParent = (parents:PageParents,page:PageTarget,parent:PageTarget,tab:number):PageParents =>
  ({...parents,[parentKey(page,tab)]:parent});

// Back follows page hierarchy. Filters and sibling detail pages never add levels.
export function parentPage(page: PageTarget, tab: number, parents: PageParents): PageTarget {
  switch (page.screen) {
    case "player": return savedParent(page,tab,parents) || { screen: TABS[tab] || "today" };
    case "recent": return { screen: "today" };
    case "reconciliation": return { screen: "settings" };
    case "bestAlbums": case "lovedPlaylists": return { screen: "today" };
    case "trendMonth": case "trendYear": return { screen: "trend" };
    case "savedReleases": return { screen: "releases" };
    case "periodTop": return savedParent(page,tab,parents) || { screen: page.id?.startsWith("monthSongs~") ? "today" : "overview" };
    case "top100": case "artistsAll": case "topPlaylistsAllTime": case "topGenres": return savedParent(page,tab,parents) || { screen: "overview" };
    case "genreArtists": return savedParent(page,tab,parents) || { screen: "topGenres" };
    case "rising": return { screen: "trend" };
    case "playlist": return savedParent(page,tab,parents) || { screen: "playlists" };
    case "playlists": case "rules": case "unmatched": return { screen: "library" };
    case "artistSongs": return savedParent(page,tab,parents) || {screen:"artist",id:page.id};
    case "song": case "artist": case "album": return savedParent(page,tab,parents) || { screen: TABS[tab] || "today" };
    default: return { screen: TABS[tab] || "today" };
  }
}

export function rememberParent(from: PageTarget, to: PageTarget, tab: number, parents: PageParents): PageParents {
  if (from.screen === "today" && to.screen === "periodTop") return saveParent(parents,to,from,tab);
  if (WEB_OVERVIEW_SCOPES[from.screen] && ["periodTop","top100","artistsAll","topPlaylistsAllTime","topGenres","genreArtists"].includes(to.screen)) return saveParent(parents,to,from,tab);
  if (from.screen === "artist" && to.screen === "artistSongs") return saveParent(parents,to,from,tab);
  if (from.screen === "artist" && to.screen === "album") return saveParent(parents,to,from,tab);
  if (to.screen === "player") return saveParent(parents,to,from,tab);
  if (to.screen !== "playlist" && to.screen !== "song" && to.screen !== "artist" && to.screen !== "artistSongs" && to.screen !== "album") return parents;
  const detail = ["song", "artist", "artistSongs", "album"].includes(from.screen);
  let parent = from.screen === "album" && to.screen === "song" ? from : detail ? parentPage(from, tab, parents) : from;
  // A song's album link may return to its parent album; never make that album its own parent.
  if(pathOf(parent.screen,parent.id)===pathOf(to.screen,to.id))parent=parentPage(parent,tab,parents);
  return saveParent(parents,to,parent,tab);
}
