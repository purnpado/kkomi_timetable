// runtimeEnv.js는 실제 Wails 데스크톱 앱과 일반 웹 브라우저를 신뢰성 있게 구분하고,
// 각 환경에 맞는 서버 주소 및 브라우저 WebSocket 주소를 계산합니다.

export const DEFAULT_LOCAL_SERVER_URL = "http://127.0.0.1:18090";

function isWailsAssetLocation(loc) {
  if (!loc) return false;
  const protocol = String(loc.protocol || "").toLowerCase();
  const hostname = String(loc.hostname || "").toLowerCase();
  if (protocol === "wails:") return true;
  if (hostname === "wails.localhost" || hostname.endsWith(".wails.localhost")) return true;
  return false;
}

// @wailsio/runtime import는 일반 브라우저에서도 window._wails.dispatchWailsEvent 등을 생성하므로,
// window._wails 존재 여부만으로는 판별하지 않고 네이티브 WebView 브릿지·주입 메타데이터·Wails 호스트로 판별합니다.
export function detectWailsRuntime(win = typeof window !== "undefined" ? window : undefined) {
  if (!win || typeof win !== "object") return false;
  try {
    if (typeof win.chrome?.webview?.postMessage === "function") return true;
    if (typeof win.webkit?.messageHandlers?.external?.postMessage === "function") return true;
    if (typeof win.wails?.invoke === "function" || typeof win.wails?.invokeAsync === "function") return true;
    const envOS = win._wails?.environment?.OS;
    if (typeof envOS === "string" && envOS.trim().length > 0) return true;
    if (win._wails?.flags && typeof win._wails.flags === "object") return true;
    if (isWailsAssetLocation(win.location)) return true;
  } catch {
    return false;
  }
  return false;
}

function readSavedServerUrl(storage) {
  if (!storage || typeof storage.getItem !== "function") return "";
  try {
    return String(storage.getItem("kkomi_server_url") || "").trim();
  } catch {
    return "";
  }
}

export function getDefaultServerUrl({
  win = typeof window !== "undefined" ? window : undefined,
  storage = typeof localStorage !== "undefined" ? localStorage : undefined,
  isDesktop,
} = {}) {
  const desktop = typeof isDesktop === "boolean" ? isDesktop : detectWailsRuntime(win);
  const saved = readSavedServerUrl(storage);

  if (!desktop) {
    const loc = win?.location;
    const protocol = String(loc?.protocol || "").toLowerCase();
    const port = String(loc?.port || "");
    if (protocol === "http:" || protocol === "https:") {
      if (port === "5173") return saved || DEFAULT_LOCAL_SERVER_URL;
      if (loc?.origin && loc.origin !== "null") return loc.origin;
    }
  }

  if (saved) return saved;
  return DEFAULT_LOCAL_SERVER_URL;
}

export async function resolveRuntimeServerUrl({
  win = typeof window !== "undefined" ? window : undefined,
  storage = typeof localStorage !== "undefined" ? localStorage : undefined,
  isDesktop,
  getBridgeServerUrl,
} = {}) {
  const desktop = typeof isDesktop === "boolean" ? isDesktop : detectWailsRuntime(win);
  const saved = readSavedServerUrl(storage);

  if (desktop && typeof getBridgeServerUrl === "function") {
    try {
      const url = await getBridgeServerUrl();
      const trimmed = typeof url === "string" ? url.trim() : "";
      if (saved) return { url: saved, bridgeConfirmed: true };
      if (trimmed) return { url: trimmed, bridgeConfirmed: true };
      return { url: DEFAULT_LOCAL_SERVER_URL, bridgeConfirmed: true };
    } catch {
      // 브릿지 호출 실패 시 기본 주소 폴백
    }
  }

  return {
    url: getDefaultServerUrl({ win, storage, isDesktop: desktop }),
    bridgeConfirmed: false,
  };
}

export function buildBrowserWebSocketUrl(
  serverUrl,
  { token = "", teacherId = "", win = typeof window !== "undefined" ? window : undefined } = {}
) {
  const fallback = getDefaultServerUrl({ win, storage: null, isDesktop: false });
  const rawBase = String(serverUrl || fallback).trim() || fallback;
  const normalizedBase = /^https?:\/\//i.test(rawBase) ? rawBase : `http://${rawBase}`;
  const url = new URL(normalizedBase);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.search = "";
  url.hash = "";
  if (token) {
    url.searchParams.set("token", String(token));
  } else if (teacherId) {
    url.searchParams.set("teacherId", String(teacherId));
  }
  return url.toString();
}
