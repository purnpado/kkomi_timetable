import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LOCAL_SERVER_URL,
  buildBrowserWebSocketUrl,
  detectWailsRuntime,
  getDefaultServerUrl,
  resolveRuntimeServerUrl,
} from "./runtimeEnv.js";

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test("일반 브라우저에 @wailsio/runtime이 생성한 window._wails가 있어도 detectWailsRuntime은 false를 반환한다", () => {
  const browserWindow = {
    location: { protocol: "http:", hostname: "127.0.0.1", port: "28090", origin: "http://127.0.0.1:28090" },
    chrome: { runtime: {} },
    _wails: {
      dispatchWailsEvent: () => {},
      setResizable: () => {},
    },
  };

  assert.equal(detectWailsRuntime(browserWindow), false);
});

test("실제 Wails WebView 환경(Windows/macOS/Linux/Android/주입 메타데이터/Wails 호스트)은 true로 판별한다", () => {
  assert.equal(
    detectWailsRuntime({
      location: { protocol: "http:", hostname: "localhost", port: "5173", origin: "http://localhost:5173" },
      chrome: { webview: { postMessage() {} } },
    }),
    true
  );

  assert.equal(
    detectWailsRuntime({
      location: { protocol: "http:", hostname: "localhost", port: "5173", origin: "http://localhost:5173" },
      webkit: { messageHandlers: { external: { postMessage() {} } } },
    }),
    true
  );

  assert.equal(
    detectWailsRuntime({
      location: { protocol: "https:", hostname: "appassets.androidplatform.net", port: "", origin: "https://appassets.androidplatform.net" },
      wails: { invokeAsync() {} },
    }),
    true
  );

  assert.equal(
    detectWailsRuntime({
      location: { protocol: "http:", hostname: "127.0.0.1", port: "18090", origin: "http://127.0.0.1:18090" },
      _wails: { environment: { OS: "darwin", Arch: "arm64" } },
    }),
    true
  );

  assert.equal(
    detectWailsRuntime({
      location: { protocol: "wails:", hostname: "wails.localhost", port: "", origin: "wails://wails.localhost" },
    }),
    true
  );

  assert.equal(
    detectWailsRuntime({
      location: { protocol: "http:", hostname: "wails.localhost", port: "", origin: "http://wails.localhost" },
    }),
    true
  );
});

test("일반 브라우저는 저장된 과거 서버 주소보다 접속한 origin/포트를 우선하고 브릿지 호출을 시도하지 않는다", async () => {
  const browserWindow = {
    location: { protocol: "http:", hostname: "127.0.0.1", port: "28090", origin: "http://127.0.0.1:28090" },
    _wails: { dispatchWailsEvent: () => {} },
  };
  const storage = makeMemoryStorage({ kkomi_server_url: "http://127.0.0.1:18090" });
  let bridgeCalled = false;

  assert.equal(getDefaultServerUrl({ win: browserWindow, storage }), "http://127.0.0.1:28090");

  const resolved = await resolveRuntimeServerUrl({
    win: browserWindow,
    storage,
    getBridgeServerUrl: async () => {
      bridgeCalled = true;
      return "http://192.168.0.5:18090";
    },
  });

  assert.equal(bridgeCalled, false);
  assert.equal(resolved.bridgeConfirmed, false);
  assert.equal(resolved.url, "http://127.0.0.1:28090");
});

test("Vite 개발 서버(5173) 브라우저 접속은 저장된 주소 또는 기본 로컬 서버 주소를 사용한다", () => {
  const viteWindow = {
    location: { protocol: "http:", hostname: "localhost", port: "5173", origin: "http://localhost:5173" },
  };

  assert.equal(getDefaultServerUrl({ win: viteWindow, storage: makeMemoryStorage() }), DEFAULT_LOCAL_SERVER_URL);
  assert.equal(
    getDefaultServerUrl({
      win: viteWindow,
      storage: makeMemoryStorage({ kkomi_server_url: "http://192.168.0.12:18090" }),
    }),
    "http://192.168.0.12:18090"
  );
});

test("실제 Wails 앱은 브릿지 GetServerURL을 호출하고 저장된 주소 우선·브릿지 주소 폴백 동작을 보존한다", async () => {
  const wailsWindow = {
    location: { protocol: "wails:", hostname: "wails.localhost", port: "", origin: "wails://wails.localhost" },
    webkit: { messageHandlers: { external: { postMessage() {} } } },
  };

  const fromBridge = await resolveRuntimeServerUrl({
    win: wailsWindow,
    storage: makeMemoryStorage(),
    getBridgeServerUrl: async () => "http://10.0.0.20:18090",
  });
  assert.equal(fromBridge.bridgeConfirmed, true);
  assert.equal(fromBridge.url, "http://10.0.0.20:18090");

  const fromSaved = await resolveRuntimeServerUrl({
    win: wailsWindow,
    storage: makeMemoryStorage({ kkomi_server_url: "http://192.168.1.50:18090" }),
    getBridgeServerUrl: async () => "http://10.0.0.20:18090",
  });
  assert.equal(fromSaved.bridgeConfirmed, true);
  assert.equal(fromSaved.url, "http://192.168.1.50:18090");
});

test("buildBrowserWebSocketUrl은 접속 origin/포트와 프로토콜(ws/wss), 인증 파라미터를 정확히 조합한다", () => {
  assert.equal(
    buildBrowserWebSocketUrl("http://127.0.0.1:28090/", { token: "abc+/=1", teacherId: "t01" }),
    "ws://127.0.0.1:28090/ws?token=abc%2B%2F%3D1"
  );

  assert.equal(
    buildBrowserWebSocketUrl("https://school.example.kr:8443", { teacherId: "t02" }),
    "wss://school.example.kr:8443/ws?teacherId=t02"
  );

  const browserWindow = {
    location: { protocol: "http:", hostname: "127.0.0.1", port: "31234", origin: "http://127.0.0.1:31234" },
  };
  assert.equal(
    buildBrowserWebSocketUrl("", { token: "tok1", win: browserWindow }),
    "ws://127.0.0.1:31234/ws?token=tok1"
  );
});

test("실제 @wailsio/runtime import로 window._wails가 생성된 일반 브라우저에서도 eventStore.isWailsRuntime()은 false이고 resolveServerUrl()은 접속 origin을 반환한다", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevSessionStorage = globalThis.sessionStorage;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevFetch = globalThis.fetch;

  try {
    const fetchCalls = [];
    globalThis.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), method: init?.method || "GET" });
      return { ok: false, status: 404, headers: { get: () => "" }, text: async () => "not found" };
    };
    globalThis.window = {
      location: { protocol: "http:", hostname: "127.0.0.1", port: "29123", origin: "http://127.0.0.1:29123" },
      addEventListener() {},
      removeEventListener() {},
      setInterval() {
        return 0;
      },
      clearInterval() {},
    };
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
      documentElement: {
        style: {},
        addEventListener() {},
        removeEventListener() {},
      },
    };
    globalThis.MouseEvent = class MouseEvent {};
    globalThis.localStorage = makeMemoryStorage({ kkomi_server_url: "http://127.0.0.1:18090" });
    globalThis.sessionStorage = makeMemoryStorage();

    const eventStore = await import(`./eventStore.js?browser-sim=${Date.now()}`);

    // @wailsio/runtime import가 실제로 window._wails를 생성했는지 먼저 확인
    assert.equal(Boolean(globalThis.window._wails), true);
    assert.equal(typeof globalThis.window._wails.dispatchWailsEvent, "function");

    // 그럼에도 일반 브라우저로 판별되어야 하며, Wails runtime RPC 호출 없이 접속 origin을 반환해야 함
    assert.equal(eventStore.isWailsRuntime(), false);
    assert.equal(await eventStore.resolveServerUrl(), "http://127.0.0.1:29123");
    await eventStore.connectDesktopBridge("http://127.0.0.1:29123", "t01", "tok");
    const unsub = eventStore.subscribeDesktopEvents(() => {}, () => {});
    assert.equal(typeof unsub, "function");
    unsub();
    assert.equal(eventStore.isWailsRuntime(), false);
    assert.equal(
      fetchCalls.some((c) => c.url.includes("/wails/runtime")),
      false
    );
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.localStorage = prevLocalStorage;
    globalThis.sessionStorage = prevSessionStorage;
    globalThis.MouseEvent = prevMouseEvent;
    globalThis.fetch = prevFetch;
  }
});
