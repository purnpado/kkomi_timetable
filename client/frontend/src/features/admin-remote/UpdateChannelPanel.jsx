import React, { useEffect, useState } from "react";
import { CloudDownload, KeyRound, RefreshCw, Save, UploadCloud } from "lucide-react";
import { apiFetch, applySelfUpdateBridge, emitUpdateProgress, isWailsRuntime, waitServerRestartAndReload } from "../../events/eventStore";
import { StatusDot, SwitchToggle } from "../../components/ui/SmartVisualKit";

// UpdateChannelPanel은 공식 GitHub 자동 업데이트 및 원클릭 무중단 업데이트를 제공합니다. (내부 Gitea 채널은 체험/개발 모드에서만 노출)
export default function UpdateChannelPanel({ serverUrl, serverVersion = "", user, isPublicDemo = false, onNotify }) {
  const [cfg, setCfg] = useState({
    provider: "github",
    giteaBaseUrl: "",
    giteaRepo: "",
    githubRepo: "purnpado/kkomi_timetable",
    includePrerelease: true,
    autoCheck: true,
    hasAuthToken: false,
    tokenSource: "NONE",
    allowInternalChannel: false,
  });
  const [tokenInput, setTokenInput] = useState("");
  const [releaseInfo, setReleaseInfo] = useState(null);
  const [checkErr, setCheckErr] = useState("");
  const [busy, setBusy] = useState(false);

  const loadStatus = async (force = false) => {
    setBusy(true);
    setCheckErr("");
    try {
      const data = await apiFetch(serverUrl, `/api/system/release-check${force ? "?force=1" : ""}`, user.id);
      if (data?.config) setCfg(data.config);
      if (data?.release) setReleaseInfo(data.release);
      if (data?.error) setCheckErr(data.error);
      return data;
    } catch (err) {
      setCheckErr(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    loadStatus(false);
  }, [serverUrl, user?.id]);

  const handleSaveConfig = async (override = {}) => {
    setBusy(true);
    try {
      const payload = {
        provider: override.provider ?? cfg.provider,
        giteaBaseUrl: cfg.giteaBaseUrl,
        giteaRepo: cfg.giteaRepo,
        githubRepo: cfg.githubRepo,
        includePrerelease: override.includePrerelease ?? cfg.includePrerelease,
        autoCheck: override.autoCheck ?? cfg.autoCheck,
        authToken: tokenInput.trim() || undefined,
        clearToken: Boolean(override.clearToken),
      };
      const saved = await apiFetch(serverUrl, "/api/system/update-config", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setCfg(saved);
      setTokenInput("");
      onNotify("업데이트 채널 저장 완료", `${saved.provider === "github" ? "GitHub 정식" : "Gitea 프리뷰"} 채널 설정이 반영되었습니다.`);
      await loadStatus(true);
    } catch (err) {
      onNotify("채널 설정 저장 실패", err.message, true);
      setBusy(false);
    }
  };

  const handleCheckNow = async () => {
    const data = await loadStatus(true);
    if (data?.release) {
      const r = data.release;
      onNotify(
        "최신 릴리즈 확인 완료",
        r.hasUpdate ? `새 버전 ${r.tagName} 감지됨 (현재 v${r.currentVersion})` : `최신 버전(${r.tagName})을 사용 중입니다.`
      );
    } else if (data?.error) {
      onNotify("릴리즈 확인 안내", data.error, true);
    }
  };

  const handleApplyRemote = async (target) => {
    setBusy(true);
    const targetVer = releaseInfo?.tagName || "최신";
    if (target !== "client") {
      emitUpdateProgress({
        open: true,
        status: "running",
        stepIndex: 0,
        percent: 15,
        targetVersion: targetVer,
        message: `${targetVer} 패키지를 내려받고 서버 업데이트를 준비하고 있습니다...`,
      });
    }
    try {
      const res = await apiFetch(serverUrl, "/api/system/release-update", user.id, {
        method: "POST",
        body: JSON.stringify({ target }),
      });
      if (target !== "client") {
        emitUpdateProgress({
          open: true,
          status: "running",
          stepIndex: 2,
          percent: 68,
          targetVersion: targetVer,
          message: `${res.status || "새 버전이 적용되었습니다."} 서버가 재시작되면 자동으로 새 화면이 열립니다.`,
        });
        const waitOpts = {
          previousVersion: serverVersion,
          targetVersion: targetVer,
          previousBootId: res?.bootId || "",
          restartDelayMs: target === "all" ? 1500 : 800,
        };
        if (target === "all" && isWailsRuntime()) {
          setTimeout(async () => {
            try {
              await applySelfUpdateBridge();
              emitUpdateProgress({
                open: true,
                status: "done",
                stepIndex: 3,
                percent: 100,
                targetVersion: targetVer,
                message: `클라이언트 패치(${targetVer}) 적용 완료! 새 버전으로 다시 시작합니다...`,
              });
            } catch {
              waitServerRestartAndReload(serverUrl, { ...waitOpts, restartDelayMs: 1500 });
            }
          }, 1200);
        } else {
          waitServerRestartAndReload(serverUrl, waitOpts);
        }
      } else {
        onNotify("클라이언트 패치 배포 완료", res.status || "클라이언트 패치가 배포되었습니다.", true);
      }
    } catch (err) {
      if (target !== "client") {
        emitUpdateProgress({ open: true, status: "error", percent: 100, targetVersion: targetVer, message: err.message });
      }
      onNotify("원격 자동 업데이트 실패", err.message, true);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadBinary = async (endpoint, file) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    form.append("version", serverVersion || "0.2.1-rc.3");
    try {
      const res = await apiFetch(serverUrl, endpoint, user.id, { method: "POST", body: form });
      onNotify("바이너리 원격 업데이트 전달", res.status || "패치가 등록되었습니다.", true);
    } catch (err) {
      onNotify("업로드 실패", err.message, true);
    }
  };

  const showInternalChannel = Boolean(cfg.allowInternalChannel || isPublicDemo);
  const activeRepo = showInternalChannel && cfg.provider === "gitea"
    ? `${cfg.giteaBaseUrl}/${cfg.giteaRepo}`
    : `github.com/${cfg.githubRepo}`;

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>
          <UploadCloud size={15} style={{ verticalAlign: "middle" }} />{" "}
          {showInternalChannel ? "자동 업데이트 채널 (GitHub 공개 배포 기본)" : "자동 업데이트 (공식 배포 서버)"}
        </h3>
        {showInternalChannel && (
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className={`btn btn-sm ${cfg.provider === "github" ? "btn-primary" : ""}`} disabled={busy} onClick={() => handleSaveConfig({ provider: "github" })}>
              GitHub (기본 · 토큰 불필요)
            </button>
            <button type="button" className={`btn btn-sm ${cfg.provider === "gitea" ? "btn-primary" : ""}`} disabled={busy} onClick={() => handleSaveConfig({ provider: "gitea" })}>
              Gitea (내부 프리뷰)
            </button>
          </div>
        )}
      </div>

      <div style={{ padding: 12, borderRadius: 10, background: "#f8fafc", border: "1px solid #cbd5e1", display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span><b>배포 저장소:</b> {activeRepo} {serverVersion ? `(현재 v${serverVersion})` : ""}</span>
          {releaseInfo ? (
            <span className={`badge ${releaseInfo.hasUpdate ? "badge-amber" : "badge-green"}`}>
              <StatusDot tone={releaseInfo.hasUpdate ? "amber" : "green"} label={`최신: ${releaseInfo.tagName} ${releaseInfo.hasUpdate ? "(업데이트 가능)" : "(최신 상태)"}`} />
            </span>
          ) : checkErr ? (
            <span className="badge badge-red">확인 필요: {checkErr}</span>
          ) : null}
        </div>

        {showInternalChannel && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: 11.5, color: "#475569" }}>Gitea 주소</span>
              <input className="input" value={cfg.giteaBaseUrl || ""} onChange={(e) => setCfg({ ...cfg, giteaBaseUrl: e.target.value })} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: 11.5, color: "#475569" }}>Gitea 저장소</span>
              <input className="input" value={cfg.giteaRepo || ""} onChange={(e) => setCfg({ ...cfg, giteaRepo: e.target.value })} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: 11.5, color: "#475569" }}>GitHub 저장소</span>
              <input className="input" value={cfg.githubRepo || ""} onChange={(e) => setCfg({ ...cfg, githubRepo: e.target.value })} />
            </label>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <SwitchToggle checked={cfg.autoCheck} onCheckedChange={(v) => setCfg({ ...cfg, autoCheck: v })} label="기동·로그인 시 자동 새 버전 감지" />
          <SwitchToggle checked={cfg.includePrerelease} onCheckedChange={(v) => setCfg({ ...cfg, includePrerelease: v })} label="프리뷰(-rc) 버전 포함" />
          {!showInternalChannel && (
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSaveConfig({ provider: "github" })}>
              <Save size={12} /> 자동 감지 설정 저장
            </button>
          )}
        </div>

        {showInternalChannel && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <KeyRound size={14} color="#475569" />
            <span className={`badge ${cfg.hasAuthToken ? "badge-green" : "badge-amber"}`}>
              {cfg.hasAuthToken ? `토큰 등록됨 (${cfg.tokenSource})` : "토큰 미설정 (비공개 Gitea는 토큰 필요)"}
            </span>
            <input
              type="password"
              className="input"
              style={{ flex: 1, minWidth: 180 }}
              placeholder="새 Gitea 읽기 토큰 입력 (변경 시에만 입력)"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
            />
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleSaveConfig()}>
              <Save size={12} /> 채널·토큰 저장
            </button>
            {cfg.hasAuthToken && (
              <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => handleSaveConfig({ clearToken: true })}>
                토큰 지우기
              </button>
            )}
          </div>
        )}

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", paddingTop: 4 }}>
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleCheckNow}>
            <CloudDownload size={13} /> 지금 새 버전 확인
          </button>
          <button type="button" className="btn btn-sm btn-green" disabled={busy} onClick={() => handleApplyRemote("all")}>
            원클릭 통합 업데이트 (서버+클라이언트)
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleApplyRemote("client")}>
            클라이언트 패치만 배포
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => handleApplyRemote("server")}>
            서버만 무중단 업데이트
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10, fontSize: 12.5 }}>
        <div>
          <b>수동 1. 메인 서버 교체 (<code>꼬미시간서버.exe</code>)</b>
          <input type="file" style={{ display: "block", marginTop: 4 }} onChange={(e) => handleUploadBinary("/api/system/server-update", e.target.files?.[0])} />
        </div>
        <div>
          <b>수동 2. 교사용 클라이언트 패치 (<code>꼬미시간.exe</code>)</b>
          <input type="file" style={{ display: "block", marginTop: 4 }} onChange={(e) => handleUploadBinary("/api/system/client-patch", e.target.files?.[0])} />
        </div>
      </div>

      <button
        type="button"
        className="btn btn-sm"
        style={{ alignSelf: "flex-start" }}
        onClick={async () => {
          try {
            await applySelfUpdateBridge();
          } catch (err) {
            onNotify("클라이언트 패치 확인", err?.message || "서버 및 원격에 새 패치가 없습니다.");
          }
        }}
      >
        <RefreshCw size={13} /> 내 클라이언트 즉시 패치 적용
      </button>
    </div>
  );
}
