const params = new URLSearchParams(window.location.search);
const path = window.location.pathname.replace(/\/$/, "");
const desktopMode = params.has("desktop") || path.endsWith("/web") || path.endsWith("/web.html");

async function start() {
  if (params.has("embed") || desktopMode) {
    document.body.classList.add("browser-preview");
    if (desktopMode) document.body.classList.add("browser-desktop");
    await (await import("./lib/large-cache")).initializeLargeCache();
    await import("./app");
    if (desktopMode) await import("./css/desktop.scss");
    return;
  }

  await import("./css/browser.scss");
  const mockNowPlaying = params.get("nowPlaying") === "mock" ? "&nowPlaying=mock" : "";
  const version = params.get("version") === "2" ? "2" : "3";
  document.getElementById("app")!.innerHTML = `
    <main class="preview-stage" aria-label="Giao diện Sổ Nghe Nhạc">
      <div class="preview-version">VERSION ${version}</div><div class="phone"><iframe title="Sổ Nghe Nhạc" src="./?embed=1&version=${version}${mockNowPlaying}"></iframe></div>
    </main>`;
}

void start();
