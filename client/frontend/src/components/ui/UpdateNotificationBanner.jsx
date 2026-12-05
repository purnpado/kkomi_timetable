import React, { useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { apiFetch, applySelfUpdateBridge, emitUpdateProgress, getClientVersionBridge, hasRole, isWailsRuntime, waitServerRestartAndReload } from "../../events/eventStore";

function parseVerParts(v) {
  const clean = String(v || "").trim().replace(/^[vV]/, "").split("+")[0];
  const [core, pre = ""] = clean.split("-", 2);
  const nums = core.split(".").map((n) => parseInt(n, 10) || 0);
  return { nums, pre: pre.toLowerCase() };
}

function isVerNewer(remoteVer, localVer) {
  if (!remoteVer || !localVer) return false;
  const r = parseVerParts(remoteVer);
  const c = parseVerParts(localVer);
  const len = Math.max(r.nums.length, c.nums.length);
  for (let i = 0; i < len; i++) {
    const rv = r.nums[i] || 0;
    const cv = c.nums[i] || 0;
    if (rv !== cv) return rv > cv;
  }
  if (r.pre === c.pre) return false;
  if (!r.pre) return true;
  if (!c.pre) return false;
  const rParts = r.pre.split(".");
  const cParts = c.pre.split(".");
  for (let i = 0; i < Math.max(rParts.length, cParts.length); i++) {
    const rp = rParts[i] || "";
    const cp = cParts[i] || "";
    if (rp === cp) continue;
    const rn = Number(rp);
    const cn = Number(cp);
    if (!Number.isNaN(rn) && !Number.isNaN(cn)) return rn > cn;
    return rp > cp;
  }
  return false;
}

// UpdateNotificationBanner는 로그인 시 및 실시간 WebSocket 이벤트로 Gitea/GitHub 또는 서버 패치를 자동 감지해 알립니다.
export default function UpdateNotificationBanner({
  serverUrl,
  user,
  wsUpdateEvent,
  onDismissWsEvent,
  onNotify,
  variant = "banner",
}) {
  const [clientVersion, setClientVersion] = useState("");
  const [checkData, setCheckData] = useState(null);
  const [dismissedTag, setDismissedTag] = useState("");
  const [busy, setBusy] = useState(false);

  const isMaster = hasRole(user, "MASTER");
  const inDesktop = isWailsRuntime();

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;
    getClientVersionBridge().then((v) => {
      if (alive && v) setClientVersion(v);
    });
    apiFetch(serverUrl, "/api/system/release-check", user.id)
      .then((res) => {
        if (alive && res) setCheckData(res);
      })
      .catch(() => {
        // 오프라인/토큰 미등록 시 조용히 대기
      });
    return () => { alive = false; };
  }, [serverUrl, user?.id]);

  const remote = checkData?.release;
  const serverPatch = checkData?.clientPatch;
  const localVer = clientVersion || checkData?.serverVersion || "";

  const hasRemoteUpdate = Boolean(remote?.hasUpdate);
  const serverAheadOfClient = Boolean(
    inDesktop && clientVersion && checkData?.serverVersion && isVerNewer(checkData.serverVersion, clientVersion)
  );
  const hasPatchUpdate = Boolean(
    inDesktop && ((serverPatch?.version && localVer && isVerNewer(serverPatch.version, localVer)) || serverAheadOfClient)
  );
  const hasWsUpdate = Boolean(wsUpdateEvent);

  const targetTag = wsUpdateEvent?.tagName || wsUpdateEvent?.version || remote?.tagName || serverPatch?.version || (serverAheadOfClient ? checkData?.serverVersion : "") || "";
  if ((!hasRemoteUpdate && !hasPatchUpdate && !hasWsUpdate) || (targetTag && dismissedTag === targetTag)) {
    return null;
  }

  const provider = wsUpdateEvent?.provider || remote?.provider || checkData?.config?.provider || "gitea";
  const channelBadge = provider === "github" ? "GitHub 릴리즈" : "Gitea 프리뷰";
  const displayVer = remote?.tagName || serverPatch?.version || (serverAheadOfClient ? checkData?.serverVersion : "") || wsUpdateEvent?.version || "최신";

  const handleOneClickUpdate = async () => {
    setBusy(true);
    emitUpdateProgress({
      open: true,
      status: "running",
      stepIndex: 0,
      percent: 15,
      targetVersion: displayVer,
      message: `최신 릴리즈(${displayVer})를 내려받고 무결성을 검증하고 있습니다...`,
    });
    try {
      if (isMaster && hasRemoteUpdate && !hasPatchUpdate) {
        const res = await apiFetch(serverUrl, "/api/system/release-update", user.id, {
          method: "POST",
          body: JSON.stringify({ target: "all" }),
        });
        emitUpdateProgress({
          open: true,
          status: "running",
          stepIndex: 2,
          percent: 68,
          targetVersion: displayVer,
          message: `${res.status || `새 버전(${displayVer}) 적용 완료!`} 서버가 안전하게 재시작되는 중입니다...`,
        });
        const prevVer = checkData?.serverVersion || localVer;
        const prevBootId = res?.bootId || "";
        if (inDesktop) {
          setTimeout(async () => {
            try {
              await applySelfUpdateBridge();
              emitUpdateProgress({
                open: true,
                status: "done",
                stepIndex: 3,
                percent: 100,
                targetVersion: displayVer,
                message: `클라이언트 패치(${displayVer}) 적용 완료! 새 버전으로 다시 시작합니다...`,
              });
            } catch {
              // 클라이언트 교체를 건너뛴 경우에도 서버 재기동을 감지해 자동 새로고침합니다.
              waitServerRestartAndReload(serverUrl, {
                previousVersion: prevVer,
                targetVersion: displayVer,
                previousBootId: prevBootId,
                restartDelayMs: 1500,
              });
            }
          }, 1200);
        } else {
          waitServerRestartAndReload(serverUrl, {
            previousVersion: prevVer,
            targetVersion: displayVer,
            previousBootId: prevBootId,
            restartDelayMs: 1500,
          });
        }
      } else if (inDesktop) {
        emitUpdateProgress({ open: true, status: "running", stepIndex: 1, percent: 55, targetVersion: displayVer, message: "클라이언트 패치를 적용하고 재실행합니다..." });
        await applySelfUpdateBridge();
        onNotify?.("클라이언트 패치 적용", "새 버전을 내려받아 재실행합니다.");
      }
    } catch (err) {
      emitUpdateProgress({
        open: true,
        status: "error",
        percent: 100,
        targetVersion: displayVer,
        message: err?.message || "업데이트 확인/적용 중 오류가 발생했습니다.",
      });
      onNotify?.("업데이트 적용 안내", err?.message || "업데이트 확인/적용 중 오류가 발생했습니다.", true);
    } finally {
      setBusy(false);
    }
  };

  if (variant === "sidebar") {
    return (
      <div className="sidebar-update-pill no-print">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 800, color: "#0c855a" }}>
            <Download size={13} /> 새 버전 {displayVer}
          </span>
          <button
            type="button"
            title="알림 닫기"
            style={{ border: 0, background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13, lineHeight: 1, padding: "0 2px" }}
            onClick={() => {
              setDismissedTag(targetTag || "dismissed");
              onDismissWsEvent?.();
            }}
          >
            ×
          </button>
        </div>
        <div style={{ fontSize: 10.5, color: "#4a5568", fontWeight: 600 }}>
          {channelBadge}{localVer ? ` · 현재 v${localVer}` : ""}
        </div>
        <div style={{ display: "flex", gap: 5 }}>
          {(inDesktop || (isMaster && hasRemoteUpdate)) && (
            <button
              type="button"
              className="btn btn-sm btn-green"
              style={{ flex: 1, justifyContent: "center", padding: "4px 6px", fontSize: 11 }}
              disabled={busy}
              onClick={handleOneClickUpdate}
            >
              <RefreshCw size={11} /> {busy ? "적용 중..." : "원클릭 업데이트"}
            </button>
          )}
          {remote?.htmlUrl && (
            <a
              href={remote.htmlUrl}
              target="_blank"
              rel="noreferrer"
              className="sidebar-ghost-btn"
              style={{ flex: "0 0 auto", padding: "4px 7px", fontSize: 11, textDecoration: "none" }}
            >
              <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="admin-summary-bar no-print" style={{ background: "#e6fcf5", borderBottomColor: "#63e6be", gap: 10, flexWrap: "wrap" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Download size={15} color="#087f5b" />
        <span className="badge badge-green">{channelBadge}</span>
        <b>새 버전({displayVer}) 업데이트가 준비되었습니다.</b>
        {localVer && <span style={{ fontSize: 12, color: "#475569" }}>(현재 v{localVer})</span>}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {(inDesktop || (isMaster && hasRemoteUpdate)) && (
          <button type="button" className="btn btn-sm btn-green" disabled={busy} onClick={handleOneClickUpdate}>
            <RefreshCw size={12} /> {busy ? "업데이트 적용 중..." : "지금 원클릭 업데이트"}
          </button>
        )}
        {remote?.htmlUrl && (
          <a href={remote.htmlUrl} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ textDecoration: "none" }}>
            <ExternalLink size={12} /> 변경내역
          </a>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setDismissedTag(targetTag || "dismissed");
            onDismissWsEvent?.();
          }}
        >
          닫기
        </button>
      </div>
    </div>
  );
}
