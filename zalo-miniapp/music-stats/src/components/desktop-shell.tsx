import monoLogo from '@/assets/mono-logo.jpg';
import { MAC_DESKTOP } from '@/config';
import { type Screen, TAB_ICONS } from '@/state';
import { Icon } from 'zmp-ui';
import { prevYm } from '@/lib/fmt';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { readInterfacePreferences, subscribeInterfacePreferences, type NavigationSectionId } from '@/lib/interface-preferences';
import { readFeatureFlags, subscribeFeatureFlags } from '@/lib/feature-flags';

const MAC_SIDEBAR_COLLAPSED_KEY='music-stats:mac-sidebar-collapsed';

export function desktopPeriodTitle(screen:Screen,today:string):string|undefined {
  const month=(ym:string)=>`M${ym.slice(5,7)}/${ym.slice(2,4)}`;
  if(screen==='overviewLastMonth')return month(prevYm(today));
  if(screen==='overviewThisMonth')return month(today);
  if(screen==='overviewThisYear')return `Y${today.slice(0,4)}`;
  return undefined;
}

type DesktopNavLink = { screen: Screen; id?: string; label: string; path: string; icon?: typeof TAB_ICONS[number]; subpage?: boolean };

const links: DesktopNavLink[] = [
  {screen:'today', label:'Hôm nay', path:'M3 10 12 3l9 7v10H3ZM9 20v-7h6v7'},
  {screen:'insights', label:'Insights', path:'M12 3l2.4 5.8L20.5 11l-6.1 2.2L12 19l-2.4-5.8L3.5 11l6.1-2.2L12 3Z'},
  {screen:'memories', label:'Memories', path:'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'},
  {screen:'trend', label:'Diễn biến', path:'m3 17 6-6 4 3 8-10M15 4h6v6'},
  {screen:'overviewLastMonth', label:'Last Month', path:'M4 4v16h16M8 16v-4m4 4V8m4 8V5'},
  {screen:'overviewThisMonth', label:'This Month', path:'M4 4v16h16M8 16v-4m4 4V8m4 8V5'},
  {screen:'overviewThisYear', label:'This Year', path:'M4 4v16h16M8 16v-4m4 4V8m4 8V5'},
  {screen:'overviewAllTime', label:'All Time', path:'M4 4v16h16M8 16v-4m4 4V8m4 8V5'},
  {screen:'top100', label:'Top 100 Song', path:'M9 18V5l10-2v13M9 18a3 2 0 1 1-3-2c2 0 3 1 3 2Zm10-2a3 2 0 1 1-3-2c2 0 3 1 3 2ZM9 9l10-2'},
  {screen:'periodTop', id:'albums~all', label:'Top 24 Album', path:'M4 3h16v18H4ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 12h.01'},
  {screen:'artistsAll', label:'Top 32 Artist', path:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2'},
  {screen:'topPlaylistsAllTime', label:'Top Playlist', path:'M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z'},
  {screen:'topGenres', label:'Top 12 Genre', path:'M12 3 4 9l8 6 8-6-8-6ZM4 15l8 6 8-6'},
  {screen:'releaseYears', label:'Năm phát hành', path:'M4 20h16M6 17v-5m6 5V5m6 12V9'},
  {screen:'releases', label:'Phát hành', path:'M4 5h16v16H4ZM8 3v4m8-4v4M4 11h16m-12 4h3m2 3h3'},
  {screen:'playlists', label:'Playlist', path:'M3 5h12M3 10h12M3 15h7m8-5v9m0-9 4 1m-4 8a3 2 0 1 1-3-2c2 0 3 1 3 2'},
  {screen:'settings', label:'Cài đặt', path:'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19.4 15a1.8 1.8 0 0 0 .36 1.98l.04.04-1.7 2.95-.06-.02a1.8 1.8 0 0 0-2.04.28l-.04.04-3.4-1.96a1.8 1.8 0 0 0-1.12 0l-3.4 1.96-.04-.04a1.8 1.8 0 0 0-2.04-.28l-.06.02-1.7-2.95.04-.04A1.8 1.8 0 0 0 4.6 15v-4a1.8 1.8 0 0 0-.36-1.98L4.2 8.98l1.7-2.95.06.02a1.8 1.8 0 0 0 2.04-.28l.04-.04 3.4 1.96c.36-.12.76-.12 1.12 0l3.4-1.96.04.04a1.8 1.8 0 0 0 2.04.28l.06-.02 1.7 2.95-.04.04A1.8 1.8 0 0 0 19.4 11v4Z'},
];

const linkFor = (screen:Screen,id?:string) => links.find(item=>item.screen===screen&&item.id===id)!;

function macLinks(today:string): DesktopNavLink[] {
  const month=Number(today.slice(5,7));
  const year=today.slice(0,4);
  return [
    linkFor('today'),
    linkFor('insights'),
    linkFor('trend'),
    {...linkFor('overviewThisMonth'),icon:TAB_ICONS[0],label:`Tháng ${month}`},
    {...linkFor('overviewThisYear'),icon:TAB_ICONS[1],label:`Năm ${year}`},
    {...linkFor('overviewAllTime'),icon:TAB_ICONS[2],label:'All time'},
    {...linkFor('top100'),subpage:true},
    {...linkFor('artistsAll'),label:'Top 24 Artist',subpage:true},
    {...linkFor('periodTop','albums~all'),label:'Top 21 Album',subpage:true},
    {...linkFor('topPlaylistsAllTime'),label:'Top 18 Playlist',subpage:true},
    {...linkFor('topGenres'),label:'Top 12 Genre',subpage:true},
    linkFor('settings'),
  ];
}

export function DesktopNavigation({screen,id,open,today,footerAction,back,playbackLinks}:{playbackLinks?:ReactNode;screen:Screen;id?:string|null;open:(s:Screen,id?:string)=>void;today:string;footerAction?:ReactNode;back?:()=>void}) {
  const interfacePreferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const featureFlags=useSyncExternalStore(subscribeFeatureFlags,readFeatureFlags,readFeatureFlags);
  const sourceLinks=(MAC_DESKTOP?macLinks(today):links).filter(item=>(item.screen!=='insights'||featureFlags.insights));
  const navigationGroup=(item:DesktopNavLink):NavigationSectionId=>{
    if(item.screen==='today'||item.screen==='insights')return 'today';
    if(item.screen==='trend'||item.screen==='memories')return 'trend';
    if(['overviewLastMonth','overviewThisMonth','overviewThisYear','overviewAllTime','top100','artistsAll','periodTop','topPlaylistsAllTime','topGenres'].includes(item.screen))return 'overview';
    if(['releaseYears','releases','savedReleases'].includes(item.screen))return 'releases';
    if(item.screen==='playlists')return 'playlists';
    return 'settings';
  };
  const navLinks=interfacePreferences.version===3
    ? sourceLinks.filter(item=>interfacePreferences.navigation.find(group=>group.id===navigationGroup(item))?.visible!==false)
      .map((item,index)=>({item,index,order:interfacePreferences.navigation.findIndex(group=>group.id===navigationGroup(item))}))
      .sort((a,b)=>a.order-b.order||a.index-b.index).map(entry=>entry.item)
    : sourceLinks;
  const [sidebarCollapsed,setSidebarCollapsed]=useState(()=>{
    if(!MAC_DESKTOP||typeof window==='undefined')return false;
    try{return window.localStorage.getItem(MAC_SIDEBAR_COLLAPSED_KEY)==='1';}catch{return false;}
  });
  useEffect(()=>{
    if(!MAC_DESKTOP)return;
    document.body.classList.toggle('mac-sidebar-collapsed',sidebarCollapsed);
    try{window.localStorage.setItem(MAC_SIDEBAR_COLLAPSED_KEY,sidebarCollapsed?'1':'0');}catch{}
  },[sidebarCollapsed]);
  useEffect(()=>()=>document.body.classList.remove('mac-sidebar-collapsed'),[]);

  useEffect(()=>{
    if(!MAC_DESKTOP)return;
    const toggle=(e:KeyboardEvent)=>{
      if(e.code!=='KeyC'||!e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||e.defaultPrevented||e.isComposing)return;
      if((e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]')||document.querySelector('dialog[open],[aria-modal="true"]'))return;
      e.preventDefault();
      if(!e.repeat)setSidebarCollapsed(value=>!value);
    };
    window.addEventListener('keydown',toggle);
    return ()=>window.removeEventListener('keydown',toggle);
  },[]);
  const isGeneral=(item:DesktopNavLink)=>item.screen==='today'||item.screen==='insights'||item.screen==='settings';
  const renderLink=(item:DesktopNavLink)=>{const active=screen===item.screen&&(!item.id||id?.startsWith(item.id+'~'));return <button key={`${item.screen}:${item.id||''}`} tabIndex={sidebarCollapsed?-1:undefined} aria-description={MAC_DESKTOP?item.label:desktopPeriodTitle(item.screen,today) || item.label} className={`${active?'active':''}${item.subpage?' web-nav-subpage':''}`.trim()} aria-current={active?'page':undefined} onClick={()=>open(item.screen,item.id ? `${item.id}~${today}` : undefined)}>
        {item.icon ? <Icon icon={item.icon} size={19} aria-hidden="true"/> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d={item.path}/></svg>}<span>{MAC_DESKTOP?item.label:desktopPeriodTitle(item.screen,today) || item.label}</span>
      </button>};

  return <>
    <aside ref={node=>{if(node)node.inert=sidebarCollapsed;}} className="web-sidebar"  aria-hidden={sidebarCollapsed||undefined}>
      <button className="web-brand" tabIndex={sidebarCollapsed?-1:undefined} onClick={()=>open('today')} aria-label="Sổ Nghe Nhạc — Hôm nay"><img className="web-brand-logo" src={monoLogo} alt="MONO"/></button>

      <nav aria-label="Điều hướng chính">
        {MAC_DESKTOP ? <>
          <div role="group" aria-label="Chung">{navLinks.filter(isGeneral).map(renderLink)}</div>
          <div role="group" aria-label="Phát nhạc và playlist" className="mac-play-links">{playbackLinks}</div>
          <div role="group" aria-label="Thống kê">{navLinks.filter(item=>!isGeneral(item)).map(renderLink)}</div>
        </> : navLinks.map(renderLink)}
      </nav>
      <div className="web-sidebar-footer">{footerAction||<span className="web-brand-mark small">♫</span>}{!MAC_DESKTOP&&<span>Nghe. Khám phá. Nhìn lại.<small>Music Stats · Web</small></span>}</div>
    </aside>
    {MAC_DESKTOP&&<><button className="mac-sidebar-toggle mac-sidebar-back" type="button" aria-label="Quay lại" aria-description="Quay lại" disabled={!back} onClick={back}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 5-7 7 7 7M5 12h15"/></svg></button><button className="mac-sidebar-toggle" type="button" aria-keyshortcuts="Alt+C" title="Ẩn/hiện điều hướng (⌥C)" aria-label={sidebarCollapsed?'Mở điều hướng':'Ẩn điều hướng'} aria-description={sidebarCollapsed?'Mở điều hướng':'Ẩn điều hướng'} aria-expanded={!sidebarCollapsed} onClick={()=>setSidebarCollapsed(value=>!value)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={sidebarCollapsed?'m9 5 7 7-7 7':'m15 5-7 7 7 7'}/></svg>
    </button></>}
  </>;
}

export function DesktopHeader({title,back,backLabel,showTitle=true,actions,leadingActions}:{title:string;back?:()=>void;backLabel?:string;showTitle?:boolean;actions?:ReactNode;leadingActions?:ReactNode}) {
  return <header className="web-header"><div>{back&&<button className="web-header-back" onClick={back} aria-label={`Quay lại${backLabel?` ${backLabel}`:''}`}><span aria-hidden="true">←</span>{backLabel&&<span className="web-header-back-label">{backLabel}</span>}</button>}<h1 className={showTitle?'':'header-current-title-visually-hidden'}>{title}</h1>{leadingActions}</div>{actions&&<div className="web-header-actions">{actions}</div>}</header>;
}
