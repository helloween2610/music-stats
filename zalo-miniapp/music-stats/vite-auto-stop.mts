import type { Plugin } from "vite";

/**
 * Prevents forgotten Vite preview dev servers from staying alive for days
 * and polling Cloudflare D1 in the background.
 * Set VITE_NO_AUTO_STOP=1 to disable during intentional long sessions.
 */
export function previewAutoStop(idleMinutes = 30, maxLifetimeMinutes = 120): Plugin {
  return {
    name: "preview-auto-stop",
    apply: "serve",
    configureServer(server) {
      const apiBase = process.env.VITE_API_BASE || "";
      const isLocalApi = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(apiBase);
      if (process.env.VITE_NO_AUTO_STOP === "1" || isLocalApi) return;
      let lastActivity = Date.now();
      const startedAt = lastActivity;
      const idleMs = idleMinutes * 60_000;
      const maxMs = maxLifetimeMinutes * 60_000;

      server.middlewares.use((_req, _res, next) => {
        lastActivity = Date.now();
        next();
      });

      const timer = setInterval(() => {
        const now = Date.now();
        const idle = now - lastActivity >= idleMs;
        const expired = now - startedAt >= maxMs;
        if (!idle && !expired) return;
        clearInterval(timer);
        const reason = idle ? `idle ${idleMinutes}m` : `max lifetime ${maxLifetimeMinutes}m`;
        console.log(`[preview-auto-stop] Closing Vite dev server (${reason}) to protect D1 quota.`);
        void server.close().finally(() => process.exit(0));
      }, 60_000);
      timer.unref?.();
    },
  };
}
