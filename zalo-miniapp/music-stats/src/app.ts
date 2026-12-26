import {installButtonClickSounds} from '@/lib/button-click-sound';
const removeButtonClickSounds = installButtonClickSounds();
if (import.meta.hot) import.meta.hot.dispose(removeButtonClickSounds);
import {largeCacheHealth} from './lib/large-cache';
import {registerMemoryProbe} from './lib/memory-diagnostics';
registerMemoryProbe('large-cache',()=>({...largeCacheHealth}));
import {syncRandomPlayback} from '@/lib/random-playback';
import {syncAlbumFavorites} from '@/lib/album-favorites';
// ZaUI stylesheet
import "zmp-ui/zaui.css";
// Tailwind stylesheet
import "@/css/tailwind.scss";
// Your stylesheet
import "@/css/app.scss";
import "@/lib/appearance-preferences";
import "@/lib/interface-preferences";
import "@/lib/presentation-preferences-sync";

// React core
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

// Mount the app
import Layout from "@/components/layout";
import { IOS_APP, IPAD_LAYOUT, MAC_APP, MAC_DESKTOP } from "@/config";
import {
  disableLegacyOfflineSnapshot, restoreOfflineStores, suspendLegacyOfflineSnapshotWrites,
} from '@/lib/offline-snapshot';
import { hasStoredLocalStatsMirrorMarker, hasVerifiedLocalStatsMirror } from '@/lib/local-stats-read';
import { preparePlaylistRosterOffline } from '@/lib/playlists';
import { createPlaylistRosterStartupScheduler } from '@/lib/playlist-roster-startup';
import {refreshAlbumGroups} from '@/lib/album-group-settings';

// Expose app configuration
import appConfig from "../app-config.json";

class AppErrorBoundary extends React.Component<{ children?: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("App render failed", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return React.createElement("main", {
      style: { color: "#f6f6f7", padding: 32, fontFamily: "system-ui", whiteSpace: "pre-wrap" },
    }, `Không mở được giao diện.\n${this.state.error.message}`);
  }
}

if (!window.APP_CONFIG) {
  window.APP_CONFIG = appConfig as any;
}
function lockIOSViewportZoom() {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "viewport";
    document.head.appendChild(meta);
  }
  meta.content = "width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
  document.addEventListener("gesturestart", event => event.preventDefault(), { passive: false } as AddEventListenerOptions);
  document.addEventListener("gesturechange", event => event.preventDefault(), { passive: false } as AddEventListenerOptions);
  // AppBridgeViewController already disables native pinch zoom. A cancellable
  // touchmove listener here would also serialize ordinary scrolling with JS.
}
if (IOS_APP) {
  document.body.classList.add("ios-app");
  if (IPAD_LAYOUT) document.body.classList.add("ipad-app");
  lockIOSViewportZoom();
}
if (IPAD_LAYOUT) document.body.classList.add("ipad-app");
if (MAC_DESKTOP) {
  document.body.classList.add("browser-preview", "browser-desktop", "mac-ipad-desktop");
  if (MAC_APP) document.body.classList.add("mac-native-app");
  if (/\/mac(?:\.html)?\/?$/.test(window.location.pathname)) {
    window.history.replaceState(window.history.state, "", `/${window.location.search}${window.location.hash}`);
  }
}
async function mount() {
  // mac.html rewrites to `/` so a direct reload must restore the desktop shell too.
  if (MAC_DESKTOP) await import("@/css/desktop.scss");
  // Suspend legacy writes immediately, but never gate first paint on bridge
  // readiness or a potentially multi-megabyte legacy file read.
  if (IOS_APP) suspendLegacyOfflineSnapshotWrites();
  const root = createRoot(document.getElementById("app")!);
  flushSync(() => root.render(React.createElement(AppErrorBoundary, null, React.createElement(Layout))));
  if (IOS_APP) {
    // Native plugin registration and SQLite initialization may trail the first
    // JavaScript task. Retire the old file as soon as the authoritative mirror
    // responds; writes remain suspended throughout these retries.
    void (async () => {
      // Yield a rendering opportunity before any migration/readiness work.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (!hasStoredLocalStatsMirrorMarker() && !await hasVerifiedLocalStatsMirror().catch(() => false)) {
        await restoreOfflineStores();
      }
      for (let attempt = 0; attempt < 8; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 750));
        if (await hasVerifiedLocalStatsMirror().catch(() => false)) {
          await disableLegacyOfflineSnapshot();
          return;
        }
      }
    })();
  }
  // Album aliases are display/stat grouping rules only. Hydrate their last good
  // value synchronously at module load, then reconcile from native SQLite (or
  // the server in browser preview) after first paint without delaying Home.
  void refreshAlbumGroups().catch(()=>{});
  void syncAlbumFavorites();
  void syncRandomPlayback();
  if (IOS_APP || MAC_APP) {
    const requestIdle=(window as any).requestIdleCallback as undefined|((callback:()=>void,options:{timeout:number})=>number);
    const cancelIdle=(window as any).cancelIdleCallback as undefined|((handle:number)=>void);
    const rosterStartup=createPlaylistRosterStartupScheduler({
      attempt:preparePlaylistRosterOffline,
      isOnline:()=>navigator.onLine!==false,
      isHidden:()=>document.hidden,
      requestIdle:requestIdle?.bind(window),
      cancelIdle:cancelIdle?.bind(window),
    });
    // Visible data paints first, then roster seeding starts independently.
    // Native SQLite already contains every primary Stats page. Seed the
    // separate full playlist roster after first paint on both native shells;
    // once its verified SQLite row exists, later starts are local-only. Keep
    // whole-app preparation out of startup so hidden aggregate reads do not
    // queue ahead of the page the user is actually opening.
    rosterStartup.start();
    window.addEventListener('online',()=>{rosterStartup.online();});
    document.addEventListener('visibilitychange', () => {
      if(document.hidden)rosterStartup.pause();
      else rosterStartup.resume();
    });
  }
}
void mount();
