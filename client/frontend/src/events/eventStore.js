import { Call, Events } from "@wailsio/runtime";
import {
  buildBrowserWebSocketUrl,
  detectWailsRuntime,
  getDefaultServerUrl,
  resolveRuntimeServerUrl,
} from "./runtimeEnv.js";
export { formatIncomingDomainEvent } from "./domainEventFormat.js";

const BRIDGE_SERVICE = "kkomi-timetable/client/internal/bridge.AppBridge";

const AUTH_TOKEN_KEY = "kkomi_auth_token";
const AUTO_LOGIN_KEY = "kkomi_auto_login";

function safeGetStorageItem(storage, key) {
  try {
    return storage && typeof storage.getItem === "function" ? storage.getItem(key) : "";
  } catch {
    return "";
  }
}

let authToken =
  safeGetStorageItem(typeof sessionStorage !== "undefined" ? sessionStorage : null, AUTH_TOKEN_KEY) ||
  (safeGetStorageItem(typeof localStorage !== "undefined" ? localStorage : null, AUTO_LOGIN_KEY) === "1"
    ? safeGetStorageItem(typeof localStorage !== "undefined" ? localStorage : null, AUTH_TOKEN_KEY)
    : "") ||
  "";
let desktopBridgeDetected = false;
let unauthorizedHandler = null;

export function getAuthToken() {
  return authToken;
}

export function setAuthToken(token, remember) {
  authToken = token || "";
  const shouldRemember = typeof remember === "boolean"
    ? remember
    : localStorage.getItem(AUTO_LOGIN_KEY) === "1";
  if (authToken) {
    sessionStorage.setItem(AUTH_TOKEN_KEY, authToken);
    if (shouldRemember) {
      localStorage.setItem(AUTH_TOKEN_KEY, authToken);
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } else {
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_TOKEN_KEY);
  }
}

export function clearAuthToken() {
  authToken = "";
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
}

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === "function" ? fn : null;
}

export function triggerUnauthorized() {
  if (unauthorizedHandler) unauthorizedHandler();
}

export { buildBrowserWebSocketUrl, getDefaultServerUrl };

export function isWailsRuntime() {
  return Boolean(desktopBridgeDetected || detectWailsRuntime());
}

// Wails 데스크톱 앱 또는 웹 브라우저 환경에 맞게 서버 기본 주소를 결정합니다.
export async function resolveServerUrl() {
  const { url, bridgeConfirmed } = await resolveRuntimeServerUrl({
    isDesktop: isWailsRuntime(),
    getBridgeServerUrl: () => Call.ByName(`${BRIDGE_SERVICE}.GetServerURL`),
  });
  if (bridgeConfirmed) {
    desktopBridgeDetected = true;
  }
  return url;
}

export async function connectDesktopBridge(serverUrl, teacherId, token = authToken) {
  try {
    localStorage.setItem("kkomi_server_url", serverUrl);
  } catch {
    // ignore storage errors
  }
  if (!isWailsRuntime()) return;
  try {
    await Call.ByName(`${BRIDGE_SERVICE}.ConnectServer`, serverUrl, teacherId, token || "");
    desktopBridgeDetected = true;
  } catch {
    // 브라우저 환경에서는 직접 WebSocket 연결
  }
}

export async function disconnectDesktopBridge() {
  if (!isWailsRuntime()) return;
  try {
    await Call.ByName(`${BRIDGE_SERVICE}.Disconnect`);
  } catch {
    // ignore in web browser mode
  }
}

export async function toggleSideDockBridge(enable) {
  if (!isWailsRuntime()) return;
  try {
    await Call.ByName(`${BRIDGE_SERVICE}.ToggleSideDockMode`, enable);
  } catch {
    // 웹 미리보기에서도 상태 전환 허용
  }
}

export async function applySelfUpdateBridge() {
  return Call.ByName(`${BRIDGE_SERVICE}.ApplySelfUpdate`);
}

export async function getClientVersionBridge() {
  if (!isWailsRuntime()) return "";
  try {
    return await Call.ByName(`${BRIDGE_SERVICE}.GetClientVersion`);
  } catch {
    return "";
  }
}

export async function printDesktopWindow() {
  if (!isWailsRuntime()) {
    window.print();
    return;
  }
  try {
    await Call.ByName(`${BRIDGE_SERVICE}.PrintWindow`);
  } catch {
    window.print();
  }
}

export function subscribeDesktopEvents(onDomainEvent, onDockChange) {
  if (!isWailsRuntime()) {
    return () => {};
  }
  const cleanups = [];
  try {
    cleanups.push(
      Events.On("kkomi:domain-event", (ev) => {
        if (ev?.data) onDomainEvent(ev.data);
      })
    );
    cleanups.push(
      Events.On("kkomi:dock-mode", (ev) => {
        if (typeof ev?.data === "boolean") onDockChange(ev.data);
      })
    );
  } catch {
    // 웹 브라우저 모드에서는 직접 WebSocket 구독 사용
  }
  return () => cleanups.forEach((fn) => typeof fn === "function" && fn());
}

// getWorkspaceMode / setWorkspaceMode는 현재 탭의 작업공간("live" 운영 | "draft" 다음 학년도 준비실)을 관리합니다.
export function getWorkspaceMode() {
  try {
    return sessionStorage.getItem("kkomi_workspace_mode") === "draft" ? "draft" : "live";
  } catch {
    return "live";
  }
}

export function setWorkspaceMode(mode) {
  const next = mode === "draft" ? "draft" : "live";
  try {
    sessionStorage.setItem("kkomi_workspace_mode", next);
  } catch {
    // ignore storage errors
  }
  return next;
}

function toSafeHeaderValue(val) {
  const s = String(val ?? "");
  return /^[\x20-\x7E]*$/.test(s) ? s : encodeURIComponent(s);
}

// apiFetch는 Authorization Bearer 세션 토큰을 자동 포함해 서버 API를 호출합니다.
export async function apiFetch(serverUrl, path, teacherId, options = {}) {
  const fallbackBase = getDefaultServerUrl();
  const base = (serverUrl || fallbackBase).replace(/\/+$/, "");
  const headers = {
    ...(options.headers || {}),
  };
  if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  if (authToken) {
    headers.Authorization = `Bearer ${toSafeHeaderValue(authToken)}`;
  }
  if (teacherId) headers["X-Teacher-ID"] = toSafeHeaderValue(teacherId);
  if (getWorkspaceMode() === "draft" && !headers["X-Workspace"]) {
    headers["X-Workspace"] = "draft";
  }

  const { retryOnNetworkError = false, ...fetchOptions } = options || {};
  const isRetryableMethod = !fetchOptions.method || /^(GET|HEAD|PUT|DELETE)$/i.test(fetchOptions.method);
  const maxAttempts = retryOnNetworkError || isRetryableMethod ? 2 : 1;

  let res = null;
  let lastNetErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      res = await fetch(`${base}${path}`, { ...fetchOptions, headers });
      lastNetErr = null;
      break;
    } catch (err) {
      lastNetErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
    }
  }
  if (lastNetErr || !res) {
    const rawMsg = String(lastNetErr?.message || "");
    if (/load failed|failed to fetch|networkerror/i.test(rawMsg)) {
      throw new Error("서버와 연결이 일시적으로 끊겼습니다. 잠시 후 다시 시도해 주세요.");
    }
    throw lastNetErr || new Error("서버 응답을 받지 못했습니다.");
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (res.status === 401 && !path.startsWith("/api/auth/login") && unauthorizedHandler) {
    unauthorizedHandler();
  }
  if (!res.ok) {
    const err = new Error(data?.error || `요청 오류 (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// 현재 시각이 시종시간표 기준 수업 중인지 판별합니다. (수업 중 방해 금지 모드, 주말 및 점심/휴식 구간 제외)
export function checkInClassNow(bellSchedule = []) {
  const now = new Date();
  const dow = now.getDay();
  if (dow === 0 || dow === 6) {
    return { inClass: false, periodLabel: "주말 (실시간 알림)" };
  }
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  for (const b of bellSchedule) {
    if (hhmm >= b.startTime && hhmm <= b.endTime) {
      if (b.isBreak || b.period <= 0) {
        return { inClass: false, periodLabel: b.label || "점심시간" };
      }
      return { inClass: true, periodLabel: b.label };
    }
  }
  return { inClass: false, periodLabel: "쉬는 시간 / 일과 전후" };
}

export const TEACHER_TYPES = [
  { value: "SUBJECT", label: "교과 교사", shortLabel: "교과", defaultHasClasses: true, defaultSubstituteExempt: false, defaultPosition: "평교사", defaultSubject: "국어" },
  { value: "PART_TIME", label: "시간강사", shortLabel: "강사", defaultHasClasses: true, defaultSubstituteExempt: true, defaultPosition: "시간강사", defaultSubject: "국어" },
  { value: "SPECIAL", label: "특수 교사", shortLabel: "특수", defaultHasClasses: false, defaultSubstituteExempt: true, defaultPosition: "특수교사", defaultSubject: "특수학급" },
  { value: "HEALTH", label: "보건 교사", shortLabel: "보건", defaultHasClasses: false, defaultSubstituteExempt: true, defaultPosition: "보건교사", defaultSubject: "보건" },
  { value: "COUNSELOR", label: "전문상담 교사", shortLabel: "상담", defaultHasClasses: false, defaultSubstituteExempt: true, defaultPosition: "전문상담교사", defaultSubject: "전문상담" },
  { value: "LIBRARIAN", label: "사서 교사", shortLabel: "사서", defaultHasClasses: false, defaultSubstituteExempt: true, defaultPosition: "사서교사", defaultSubject: "사서" },
  { value: "NUTRITION", label: "영양 교사", shortLabel: "영양", defaultHasClasses: false, defaultSubstituteExempt: true, defaultPosition: "영양교사", defaultSubject: "영양" },
  { value: "OTHER", label: "기타 비교과", shortLabel: "기타", defaultHasClasses: false, defaultSubstituteExempt: true, defaultPosition: "비교과 교사", defaultSubject: "비교과" },
];

export function getTeacherTypeMeta(type) {
  return TEACHER_TYPES.find((item) => item.value === type) || TEACHER_TYPES[0];
}

export function isSystemAdminAccount(t) {
  if (!t) return false;
  const uname = String(t.username || "").trim().toLowerCase();
  return (uname === "admin" || uname === "purnpadosori") && (t.name === "최고관리자" || t.name === "시스템 관리자" || t.subject === "시스템" || t.subject === "행정/총괄");
}

export function isFacultyTeacher(t) {
  return Boolean(t) && !t.isParentHonorary && !isSystemAdminAccount(t);
}

export function effectiveTeacherType(t) {
  if (!t) return "SUBJECT";
  const explicit = String(t.teacherType || "").trim().toUpperCase();
  if (TEACHER_TYPES.some((item) => item.value === explicit)) return explicit;
  if (isSystemAdminAccount(t) || t.isParentHonorary) return "OTHER";
  const joined = `${t.position || ""} ${t.subject || ""}`.toLowerCase();
  if (joined.includes("시간강사") || joined.includes("강사")) return "PART_TIME";
  if (joined.includes("특수")) return "SPECIAL";
  if (joined.includes("보건")) return "HEALTH";
  if (joined.includes("상담") || joined.includes("위클래스") || joined.includes("wee")) return "COUNSELOR";
  if (joined.includes("사서") || joined.includes("도서관")) return "LIBRARIAN";
  if (joined.includes("영양")) return "NUTRITION";
  return "SUBJECT";
}

export function hasRegularClasses(t) {
  if (!isFacultyTeacher(t) || t.inactive) return false;
  if (typeof t.hasClasses === "boolean") return t.hasClasses;
  const typ = effectiveTeacherType(t);
  return typ === "SUBJECT" || typ === "PART_TIME";
}

export function isSubstituteExcluded(t) {
  if (!isFacultyTeacher(t) || t.inactive) return true;
  if (typeof t.substituteExempt === "boolean") return t.substituteExempt;
  return effectiveTeacherType(t) !== "SUBJECT";
}

export function emitUpdateProgress(patch) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kkomi:update-progress", { detail: patch }));
  }
}

let activeRestartPollId = 0;

function normalizeVerText(v) {
  const s = String(v || "").trim().replace(/^[vV]/, "");
  return s === "최신" ? "" : s;
}

export function waitServerRestartAndReload(serverUrl, options = {}) {
  const pollId = ++activeRestartPollId;
  const maxWaitMs = typeof options === "number" ? options : options.maxWaitMs || 60000;
  const previousVersion = typeof options === "object" ? normalizeVerText(options.previousVersion) : "";
  const targetVersion = typeof options === "object" ? normalizeVerText(options.targetVersion) : "";
  const previousBootId = typeof options === "object" ? String(options.previousBootId || "").trim() : "";
  const initialDelayMs = typeof options === "object" && Number(options.restartDelayMs) > 0 ? Number(options.restartDelayMs) : 1500;
  const base = String(serverUrl || window.location.origin).replace(/\/$/, "");
  const start = Date.now();
  let sawOffline = false;
  let notifiedOffline = false;
  let polls = 0;

  const finishAndReload = (curVer, fallbackMsg) => {
    if (pollId !== activeRestartPollId) return;
    activeRestartPollId += 1;
    emitUpdateProgress({
      open: true,
      status: "done",
      stepIndex: 3,
      percent: 100,
      message: curVer
        ? `v${curVer} 서버 연결 완료! 최신 화면을 불러옵니다.`
        : fallbackMsg || "서버 재시작이 완료되어 최신 화면을 불러옵니다.",
    });
    setTimeout(() => window.location.reload(), 650);
  };

  const poll = async () => {
    if (pollId !== activeRestartPollId) return;
    polls += 1;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      const resp = await fetch(`${base}/api/health?t=${Date.now()}`, {
        cache: "no-store",
        signal: controller ? controller.signal : undefined,
      });
      if (timeoutId) clearTimeout(timeoutId);
      if (resp.ok) {
        let curVer = "";
        let curBootId = "";
        try {
          const data = await resp.json();
          curVer = normalizeVerText(data?.version);
          curBootId = String(data?.bootId || "").trim();
        } catch {
          // ignore
        }
        const bootChanged = Boolean(previousBootId && curBootId && curBootId !== previousBootId);
        const versionChanged = Boolean(previousVersion && curVer && curVer !== previousVersion);
        const reachedTarget = Boolean(targetVersion && curVer && curVer === targetVersion && (!previousVersion || previousVersion !== targetVersion || sawOffline || bootChanged));
        const noVersionBaseline = !previousBootId && !previousVersion && !targetVersion && polls >= 4;
        if (bootChanged || versionChanged || reachedTarget || sawOffline || noVersionBaseline) {
          finishAndReload(curVer);
          return;
        }
      } else {
        sawOffline = true;
      }
    } catch {
      if (timeoutId) clearTimeout(timeoutId);
      sawOffline = true;
    }

    if (sawOffline && !notifiedOffline) {
      notifiedOffline = true;
      emitUpdateProgress({
        open: true,
        status: "running",
        stepIndex: 2,
        percent: 82,
        message: "서버가 새 버전으로 재시작 중입니다. 다시 연결되는 즉시 최신 화면을 불러옵니다...",
      });
    }

    if (Date.now() - start < maxWaitMs) {
      setTimeout(poll, 700);
    } else {
      finishAndReload("", "서버 재연결 대기 시간이 지나 최신 화면을 새로 불러옵니다.");
    }
  };
  setTimeout(poll, initialDelayMs);
}

export const ROLE_LABELS = {
  MASTER: "최고관리자",
  TIMETABLE_ADMIN: "시간표 담당",
  INTERNAL_EXAM_ADMIN: "교내감독 담당",
  EXTERNAL_EXAM_ADMIN: "외부감독 담당",
  EVENT_ADMIN: "행사 담당",
  DUTY_ADMIN: "생활지도 담당",
  TEACHER: "일반 교사",
};

export function formatUserDisplayName(user) {
  if (!user) return "";
  if (user.username === "admin" || user.name === "최고관리자") return "최고관리자";
  return `${user.name} 선생님`;
}

export function hasRole(user, ...roles) {
  if (!user || !Array.isArray(user.roles)) return false;
  if (user.roles.includes("MASTER")) return true;
  return roles.some((r) => user.roles.includes(r));
}
