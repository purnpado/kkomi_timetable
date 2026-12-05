import React, { lazy } from "react";
import { RefreshCw } from "lucide-react";

const CHUNK_RELOAD_KEY = "kkomi_chunk_reload_ts";

function isChunkLoadError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("dynamically imported module") ||
    msg.includes("importing a module script failed") ||
    msg.includes("loading chunk") ||
    msg.includes("chunkloaderror") ||
    msg.includes("failed to fetch")
  );
}

// lazyWithRetry는 서버 업데이트 직후 구버전 JS 청크 404로 인한 빈 화면을 방지하고
// 필요 시 최신 화면으로 1회 안전 자동 새로고침합니다.
export function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (err) {
      if (isChunkLoadError(err) && typeof window !== "undefined") {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
        if (Date.now() - last > 15000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return new Promise(() => {});
        }
      }
      throw err;
    }
  });
}

// ChunkErrorBoundary는 예기치 못한 렌더링·청크 로드 오류 시 빈 화면 대신 친근한 복구 안내를 표시합니다.
export class ChunkErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    if (isChunkLoadError(error) && typeof window !== "undefined") {
      const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
      if (Date.now() - last > 15000) {
        sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
        window.location.reload();
      }
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const isChunk = isChunkLoadError(this.state.error);
    return (
      <div className="card" style={{ maxWidth: 520, margin: "40px auto", textAlign: "center", padding: 28 }}>
        <img
          src="./kkomi-pixel-wink.jpg"
          alt="꼬미 안내"
          style={{ width: 68, height: 68, borderRadius: 18, objectFit: "cover", marginBottom: 12, boxShadow: "0 6px 18px rgba(59, 91, 219, 0.16)" }}
        />
        <h3 style={{ margin: "0 0 8px", fontSize: 18 }}>
          {isChunk ? "새 버전이 반영되었어요!" : "화면을 불러오는 중 잠시 문제가 생겼어요"}
        </h3>
        <p style={{ margin: "0 0 18px", fontSize: 13.5, color: "var(--muted)", lineHeight: 1.6 }}>
          {isChunk
            ? "업데이트 이후 화면 파일이 갱신되었습니다. 새로고침하면 최신 화면으로 바로 이어집니다."
            : String(this.state.error?.message || "일시적인 화면 오류입니다. 새로고침해 주세요.")}
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => window.location.reload()}
          style={{ margin: "0 auto" }}
        >
          <RefreshCw size={15} /> 최신 화면으로 새로고침
        </button>
      </div>
    );
  }
}
