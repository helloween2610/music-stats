import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { previewAutoStop } from "./vite-auto-stop.mts";

function iosNativeBundle(): Plugin {
  const diagnostics = process.env.STATS_MOTION_DIAGNOSTICS === "1";
  const inject = [
    { tag: "style", children: ".opening-logo{width:120px;height:120px}", injectTo: "head" as const },
    ...(diagnostics ? [{ tag: "script", attrs: { src: "./menu-motion.js" }, injectTo: "body" as const }] : []),
  ];

  return {
    name: "ios-native-bundle",
    transformIndexHtml: { order: "post", handler: () => inject },
    generateBundle() {
      if (diagnostics) {
        this.emitFile({ type: "asset", fileName: "menu-motion.js", source: readFileSync(new URL("./ios/diagnostics/menu-motion.js", import.meta.url), "utf8") });
      }
    },
    closeBundle() {
      // iPhone disables motion covers completely; strip .mp4 files from dist-ios to shrink the bundle.
      for (const dir of ["dist-ios/playlist-covers", "dist-ios/album-covers"]) {
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir)) {
          if (entry.toLowerCase().endsWith(".mp4")) {
            rmSync(join(dir, entry), { force: true });
          }
        }
      }
    },
  };
}

function iosViewportLock(): Plugin {
  return {
    name: "ios-viewport-lock",
    transformIndexHtml(html) {
      return html.replace(
        /<meta name="viewport" content="[^"]*"\s*\/>/,
        '<meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />',
      );
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [previewAutoStop(), react(), iosNativeBundle(), iosViewportLock()],
  base: "./",
  envDir: process.cwd(),
  define: {
    "import.meta.env.VITE_IOS_APP": JSON.stringify("true"),
    "import.meta.env.VITE_BROWSER_PREVIEW": JSON.stringify(command === "serve" ? "true" : "false"),
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    outDir: "dist-ios",
    rollupOptions: {
      input: { index: "index.html" },
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) return "vendor-react";
          if (id.includes("node_modules/zmp-")) return "vendor-zmp";
          if (id.includes("node_modules/html-to-image")) return "vendor-export";
        },
      },
    },
  },
}));
