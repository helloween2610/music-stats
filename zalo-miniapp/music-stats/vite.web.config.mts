import {readFileSync,existsSync} from 'node:fs';
import {standaloneRouter} from "./standalone-router.mts";
import { discoveryPreview } from "./discovery-preview.mts";
import { previewAutoStop } from "./vite-auto-stop.mts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// Shared Mac WebKit bundle and development browser preview; no standalone Zalo release.
export default defineConfig({
  plugins: [previewAutoStop(), standaloneRouter(), react(), discoveryPreview(), {
    name:'offline-browser-preview',
    enforce:'pre',
    apply:'serve',
    // UI-only fixture: never included in native/release builds or persisted data.
    transform(code,id){
      if(!id.split('?')[0].endsWith('/src/screens/main.tsx'))return;
      const original=/const offlineUnavailable\s*=\s*!networkOnline\s*&&\s*r\.isCloudItem\s*===\s*true;/;
      if(!original.test(code))return;
      return {code:code.replace(original,`const offlineUnavailable=!networkOnline&&(r.isCloudItem===true || (document.documentElement.dataset.previewOfflineDownloads==='1' && ['while your lips are still red','pirates will return','la maritza'].includes(String(r.title||'').trim().toLowerCase())));`),map:null};
    },
    transformIndexHtml: {
      order:'pre',
      handler(html,ctx){
        if(new URL(ctx.originalUrl||ctx.path,'http://localhost').searchParams.get('offline')!=='1')return html;
        return html.replace('<head>',`<head>
          <meta http-equiv="Content-Security-Policy" content="connect-src 'none'; img-src 'self' data: blob:; media-src 'none'; frame-src 'none'; font-src 'self' data:;">
          <script>
            document.documentElement.dataset.previewOfflineDownloads='1';
            Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
            window.fetch=()=>Promise.reject(new TypeError('Offline preview: network disabled'));
            XMLHttpRequest.prototype.send=function(){throw new DOMException('Offline preview: network disabled','NetworkError');};
            document.addEventListener('DOMContentLoaded',()=>{
              const badge=document.createElement('div');badge.textContent='PREVIEW OFFLINE · 3 bài giả lập chưa tải';badge.setAttribute('role','status');
              badge.style.cssText='position:fixed;z-index:2147483647;bottom:4px;left:4px;padding:3px 7px;background:#222;color:#ffe3a3;font:10px system-ui;pointer-events:none';
              document.body.appendChild(badge);
            });
          </script>`);
      },
    },
  }, {
    name:'preview-document-base',
    configurePreviewServer(server){
      server.middlewares.use((req,res,next)=>{
        if(req.method!=='GET'||!req.headers.accept?.includes('text/html'))return next();
        const path=new URL(req.url||'/','http://localhost').pathname;
        if(path.startsWith('/assets/')||path.startsWith('/__'))return next();
        const entry=['/browser.html','/web.html','/mac.html','/mac-full-preview.html'].includes(path)?path.slice(1):'index.html';
        const file=new URL('./dist-web/'+entry,import.meta.url);
        if(!existsSync(file))return next();
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.end(readFileSync(file,'utf8').replace('<head>','<head><base href="/">'));
      });
    },
  }],
  base: "./",
  // Browser shell uses the same server and persistent cache as the Zalo app.
  define: {
    "import.meta.env.VITE_BROWSER_PREVIEW": JSON.stringify("true"),
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    outDir: "dist-web",
    // The large shared UI bundle currently miscompiles when esbuild minifies it,
    // leaving the production React root empty in Safari/WebKit. These assets are
    // bundled locally in the macOS app, so reliability matters more than transfer size.
    minify: false,
    rollupOptions: {
      input: {
        index: "index.html",
        browser: "browser.html",
        web: "web.html",
        mac: "mac.html",
        macFullPreview: "mac-full-preview.html",
      },
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) return "vendor-react";
          if (id.includes("node_modules/zmp-")) return "vendor-zmp";
          if (id.includes("node_modules/html-to-image")) return "vendor-export";
        },
      },
    },
  },
});
