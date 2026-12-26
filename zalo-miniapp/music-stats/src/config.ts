// Kết nối server thống kê (Cloudflare Worker).
// Token mặc định là token chỉ đọc (như bản thiết kế). Bản build riêng của chủ app đặt
// VITE_API_TOKEN = USER_TOKEN trong file .env (không đưa lên git): đọc mọi thứ, hai nút đồng bộ,
// ghép bài chưa khớp và công tắc gộp remaster. Ghi đè thêm được VITE_API_BASE / VITE_DATA_SOURCE.
const env = (import.meta as any).env || {};
export const BROWSER_PREVIEW = import.meta.env.VITE_BROWSER_PREVIEW === "true";
export const IOS_APP = import.meta.env.VITE_IOS_APP === "true";
const locationLike = typeof window === "undefined" ? null : window.location;
const previewPath = locationLike?.pathname.replace(/\/$/, "") || "";
const previewParams = new URLSearchParams(locationLike?.search || "");
const shellBridgePort = typeof window === "undefined" ? undefined : (window as Window & {statsMacBridgePort?:number}).statsMacBridgePort;
const hasDesktopBodyClass = typeof document !== "undefined" && !!document.body?.classList.contains("browser-desktop");
export const MAC_DESKTOP = BROWSER_PREVIEW && (!!shellBridgePort || hasDesktopBodyClass || previewPath.endsWith("/mac") || previewPath.endsWith("/mac.html") || previewPath.endsWith("/mac-full-preview.html") || previewParams.get("mac") === "1");
export const DESKTOP_SHELL = BROWSER_PREVIEW && (MAC_DESKTOP || previewPath.endsWith("/web") || previewPath.endsWith("/web.html") || previewParams.has("desktop"));
export const DESKTOP_WEB = DESKTOP_SHELL && !MAC_DESKTOP;
export const MAC_APP = MAC_DESKTOP && (!!shellBridgePort || previewParams.get("native") === "1");
const nativeBridgePort = shellBridgePort ? String(shellBridgePort) : previewParams.get("bridgePort");
export const MAC_NATIVE_BRIDGE = MAC_APP && /^\d+$/.test(nativeBridgePort || "");
export const NATIVE_LOOPBACK_ORIGIN = MAC_NATIVE_BRIDGE
  ? `http://127.0.0.1:${nativeBridgePort}`
  : "http://127.0.0.1:8765";
const navigatorLike = typeof navigator === "undefined" ? null : navigator;
const isIPadDevice = !!navigatorLike && (/iPad/i.test(navigatorLike.userAgent) || (navigatorLike.platform === "MacIntel" && navigatorLike.maxTouchPoints > 1));
export const IPAD_LAYOUT = (IOS_APP && isIPadDevice)
  || (BROWSER_PREVIEW && previewParams.get("ipad") === "1");
export const IPAD_CONTENT_LAYOUT = IPAD_LAYOUT || MAC_DESKTOP;

export const API_BASE: string = String(
  env.VITE_API_BASE || "https://stats.helloween2610.workers.dev",
).replace(/\/$/, "");

export const API_TOKEN: string = String(
  env.VITE_API_TOKEN || "read_4bME54OBq-6uTgVOi81e9c6WHZNcM1rN",
);

// "Server": gọi server, lỗi thì giữ dữ liệu thành công gần nhất. "Mẫu": chế độ demo thủ công.
export const DATA_SOURCE: "Server" | "Mẫu" =
  !BROWSER_PREVIEW && env.VITE_DATA_SOURCE === "Mẫu" ? "Mẫu" : "Server";

export const FETCH_TIMEOUT_MS = 12000;

// Token chỉ đọc không ghép bài / đổi quy tắc được: khi đó hai việc này chỉ mô phỏng trên máy.
export const CAN_WRITE = !API_TOKEN.startsWith("read_");
