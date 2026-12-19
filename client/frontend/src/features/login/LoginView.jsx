import React, { useEffect, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { CalendarDays, Info, KeyRound, RefreshCw, Server, ShieldCheck, UserCheck } from "lucide-react";
import { apiFetch, connectDesktopBridge, getDefaultServerUrl, setAuthToken } from "../../events/eventStore";
import AppTooltip from "../../components/ui/AppTooltip";

// LoginView는 교무실 공용 서버 연결 및 [과목·성명 간편 선택 / 직접 입력(동명이인 구분)] 로그인을 제공합니다.
export default function LoginView({ initialServerUrl, onLoginSuccess }) {
  const [serverUrl, setServerUrl] = useState(() => initialServerUrl || getDefaultServerUrl());
  const [loginMode, setLoginMode] = useState(() => localStorage.getItem("kkomi_last_login_mode") || "select"); // "select" | "manual"
  const [directory, setDirectory] = useState([]);
  const [dirStatus, setDirStatus] = useState("");
  const [publicDemo, setPublicDemo] = useState(false);

  const [selectedSubject, setSelectedSubject] = useState(() => localStorage.getItem("kkomi_last_subject") || "ALL");
  const [selectedUsername, setSelectedUsername] = useState(() => localStorage.getItem("kkomi_last_user") || "admin");

  const [manualName, setManualName] = useState(() => localStorage.getItem("kkomi_last_name") || localStorage.getItem("kkomi_last_user") || "");
  const [manualSubject, setManualSubject] = useState(() => localStorage.getItem("kkomi_last_subject_name") || "");
  const [rememberLogin, setRememberLogin] = useState(() => localStorage.getItem("kkomi_auto_login") === "1");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const hasSavedProfile = Boolean(localStorage.getItem("kkomi_last_user"));

  const normalizedServer = (srv = serverUrl) => (srv.startsWith("http") ? srv : `http://${srv}`).replace(/\/+$/, "");

  const loadDirectory = async (srv = serverUrl) => {
    const base = normalizedServer(srv);
    try {
      const [list, health] = await Promise.all([
        apiFetch(base, "/api/auth/directory", ""),
        apiFetch(base, "/api/health", "").catch(() => null),
      ]);
      setDirectory(list || []);
      setPublicDemo(Boolean(health?.publicDemo));
      setDirStatus(`교사 ${list?.length || 0}명 연결됨`);
      if (list && list.length > 0) {
        const savedUser = localStorage.getItem("kkomi_last_user") || "";
        const matched = list.find((t) => t.username === selectedUsername)
          || list.find((t) => t.username === savedUser)
          || list[0];
        if (matched) {
          setSelectedUsername(matched.username);
          if (matched.subject) {
            setSelectedSubject(matched.subject);
          }
        }
      }
    } catch {
      setDirectory([]);
      setPublicDemo(false);
      setDirStatus("서버 연결 대기 중");
    }
  };

  useEffect(() => {
    if (initialServerUrl) setServerUrl(initialServerUrl);
    loadDirectory(initialServerUrl || serverUrl);
  }, [initialServerUrl]);

  const subjectOptions = useMemo(() => {
    const s = new Set();
    directory.forEach((t) => {
      if (t.subject) s.add(t.subject);
    });
    return ["ALL", ...Array.from(s)];
  }, [directory]);

  const filteredTeachers = useMemo(() => {
    if (selectedSubject === "ALL") return directory;
    return directory.filter((t) => t.subject === selectedSubject);
  }, [directory, selectedSubject]);

  const isFreshSetup = directory.length === 1 && directory[0]?.username === "admin";

  const performLogin = async (payload) => {
    setError("");
    setLoading(true);
    try {
      const normalized = normalizedServer();
      const user = await apiFetch(normalized, "/api/auth/login", "", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      localStorage.setItem("kkomi_auto_login", rememberLogin ? "1" : "0");
      if (user?.token) {
        setAuthToken(user.token, rememberLogin);
      }
      const resolvedSubject = user.subject || (selectedSubject !== "ALL" ? selectedSubject : manualSubject.trim()) || "";
      localStorage.setItem("kkomi_last_user", user.username || "");
      localStorage.setItem("kkomi_last_name", user.name || user.username || "");
      localStorage.setItem("kkomi_last_subject", resolvedSubject || "ALL");
      localStorage.setItem("kkomi_last_subject_name", resolvedSubject);
      localStorage.setItem("kkomi_last_login_mode", loginMode);
      await connectDesktopBridge(normalized, user.id, user.token || "");
      onLoginSuccess(normalized, user);
    } catch (err) {
      setError(err.message || "서버 연결 또는 로그인에 실패했습니다.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (loginMode === "select" && directory.length > 0) {
      const chosen = directory.find((t) => t.username === selectedUsername) || filteredTeachers[0];
      performLogin({
        username: chosen?.username || selectedUsername,
        subject: selectedSubject === "ALL" ? chosen?.subject || "" : selectedSubject,
        password,
      });
      return;
    }
    performLogin({
      username: manualName.trim(),
      name: manualName.trim(),
      subject: manualSubject.trim(),
      password,
    });
  };

  return (
    <div className="login-scene">
      <div className="login-shell">
        <div className="login-hero">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span className="badge badge-amber" style={{ background: "#fff0e6", color: "#cc4a1b", borderColor: "#ffd4be" }}>
              🐾 꼬미시간 · 스마트 교무실
            </span>
            <span className="badge badge-green">반응형 웹·앱</span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, textAlign: "center" }}>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 10 }}>
              <img
                src="./kkomi-pixel-study.jpg"
                alt="수업 꼬미"
                style={{ width: 58, height: 58, borderRadius: 16, objectFit: "cover", border: "3px solid #fff", imageRendering: "pixelated", transform: "rotate(-8deg)", boxShadow: "0 6px 14px rgba(42,36,33,0.12)" }}
              />
              <img
                src="./kkomi-pixel-wink.jpg"
                alt="꼬미시간 도트 꼬미"
                style={{ width: 108, height: 108, borderRadius: 28, objectFit: "cover", border: "4px solid #fff", imageRendering: "pixelated", transform: "rotate(-2deg)", boxShadow: "0 10px 24px rgba(255,123,71,0.24)" }}
              />
              <img
                src="./kkomi-pixel-lunch.jpg"
                alt="급식 꼬미"
                style={{ width: 58, height: 58, borderRadius: 16, objectFit: "cover", border: "3px solid #fff", imageRendering: "pixelated", transform: "rotate(8deg)", boxShadow: "0 6px 14px rgba(42,36,33,0.12)" }}
              />
            </div>
            <div style={{ background: "#fff", border: "2px solid #ffd4be", borderRadius: 16, padding: "9px 15px", fontSize: 13.5, fontWeight: 800, color: "#5c3a21", boxShadow: "0 4px 0 rgba(255,212,190,0.6)" }}>
              “야옹~ 선생님, 오늘도 기분 좋은 하루 보내세요!”
            </div>
            <div style={{ fontSize: 21, fontWeight: 900, letterSpacing: "-0.02em", lineHeight: 1.35 }}>
              복잡한 시간표·결보강·행사를
              <br />
              <span style={{ color: "#e05d2b" }}>다이어리처럼 가볍게!</span>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
              <span className="badge badge-blue">실시간 결보강</span>
              <span className="badge badge-amber">주중·월중 행사</span>
              <span className="badge badge-green">학생 교실보드</span>
            </div>
          </div>

          <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", fontWeight: 600 }}>
            교무실 PC · 태블릿 · 스마트폰 어디서나 딱 맞게 열려요
          </div>
        </div>

        <div className="login-form-pane">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 21, fontWeight: 900 }}>반가워요, 선생님! 👋</h1>
              <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                꼬미시간 (KkomiTimetable) 교무 통합 솔루션
              </div>
            </div>
            <span className="badge badge-green">{dirStatus || "확인 중"}</span>
          </div>

          {publicDemo && (
            <div style={{ padding: "10px 12px", borderRadius: 14, background: "#fffcf2", border: "1.5px solid #fae39c" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5, fontWeight: 800, color: "#b4690e" }}>
                  공개 웹 체험 서버 · 역할별 원클릭 로그인
                </span>
                <span className="badge badge-amber">비밀번호: 1234</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
                {[
                  { username: "kim", label: "김교무 (교무부장·최고관리자)" },
                  { username: "timetable", label: "이수업 (시간표 담당·일과계)" },
                  { username: "internal", label: "박평가 (교내 시험감독 담당)" },
                  { username: "t06", label: "강국어 (일반 교사·1-2 담임)" },
                ].map((acc) => (
                  <button
                    key={acc.username}
                    type="button"
                    className="btn btn-sm"
                    disabled={loading}
                    style={{ justifyContent: "center", background: "#ffffff" }}
                    onClick={() => performLogin({ username: acc.username, password: "1234" })}
                  >
                    {acc.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <Tabs.Root value={loginMode} onValueChange={setLoginMode}>
            <Tabs.List className="radix-tabs-list" aria-label="로그인 방식 선택" style={{ width: "100%" }}>
              <Tabs.Trigger value="select" className="radix-tabs-trigger" style={{ flex: 1, justifyContent: "center" }}>
                <UserCheck size={14} /> 간편 선택 로그인
              </Tabs.Trigger>
              <Tabs.Trigger value="manual" className="radix-tabs-trigger" style={{ flex: 1, justifyContent: "center" }}>
                직접 입력 로그인
              </Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 11 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                <Server size={12} style={{ verticalAlign: "middle" }} /> 교무실 메인 서버 주소 (업무망 LAN)
              </label>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  onBlur={() => loadDirectory(serverUrl)}
                  placeholder="예: http://192.168.0.10:18090"
                />
                <AppTooltip content="서버 연결 및 교사 목록 새로고침">
                  <button type="button" className="btn btn-sm" onClick={() => loadDirectory(serverUrl)} aria-label="교사 목록 새로고침">
                    <RefreshCw size={14} />
                  </button>
                </AppTooltip>
              </div>
            </div>

          {loginMode === "select" && directory.length > 0 ? (
            <div className="grid-2">
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: "block", marginBottom: 4 }}>1. 담당과목 선택</label>
                <select
                  className="select"
                  value={selectedSubject}
                  onChange={(e) => {
                    const subj = e.target.value;
                    setSelectedSubject(subj);
                    const nextList = subj === "ALL" ? directory : directory.filter((t) => t.subject === subj);
                    if (nextList.length > 0) setSelectedUsername(nextList[0].username);
                  }}
                >
                  {subjectOptions.map((s) => (
                    <option key={s} value={s}>{s === "ALL" ? "전체 교과 보기" : s}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: "block", marginBottom: 4 }}>2. 교사 성명 선택</label>
                <select className="select" value={selectedUsername} onChange={(e) => setSelectedUsername(e.target.value)}>
                  {filteredTeachers.map((t) => (
                    <option key={t.id} value={t.username}>
                      {t.name} ({t.subject}{t.homeroomClass ? ` · ${t.homeroomClass}` : ""} · {t.username})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="grid-2">
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: "block", marginBottom: 4 }}>담당과목 (동명이인 구분)</label>
                <input className="input" value={manualSubject} onChange={(e) => setManualSubject(e.target.value)} placeholder="예: 국어 (선택 입력)" />
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, display: "block", marginBottom: 4 }}>성명 또는 아이디</label>
                <input className="input" value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="예: 홍길동 또는 admin" />
              </div>
            </div>
          )}

          <div>
            <label style={{ fontSize: 12, fontWeight: 700, display: "block", marginBottom: 4 }}>
              <KeyRound size={12} style={{ verticalAlign: "middle" }} /> 비밀번호
            </label>
            <input
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="비밀번호 입력"
              autoFocus={hasSavedProfile}
              required
            />
          </div>

          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12.5, color: "#475569", cursor: "pointer", userSelect: "none", padding: "2px 2px" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={rememberLogin}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setRememberLogin(checked);
                  localStorage.setItem("kkomi_auto_login", checked ? "1" : "0");
                }}
              />
              자동 로그인 유지
            </span>
            <span className="badge badge-blue" style={{ fontSize: 11 }}>
              {rememberLogin ? "개인 PC 권장 · 재실행 시 자동 접속" : "미체크 시 비밀번호만 다시 입력"}
            </span>
          </label>

          {error && <div className="badge badge-red" style={{ padding: "8px 12px", borderRadius: 8 }}>{error}</div>}

          <button type="submit" className="btn btn-primary" style={{ justifyContent: "center", padding: "13px 16px", fontSize: 14.5 }} disabled={loading}>
            <ShieldCheck size={17} /> {loading ? "연결 중..." : "🐾 꼬미시간 들어가기 →"}
          </button>
        </form>

        {isFreshSetup && (
          <div style={{ padding: "10px 12px", borderRadius: 12, background: "#fffcf2", border: "1.5px solid #fae39c", fontSize: 12, color: "#5c534a", display: "flex", gap: 8, alignItems: "flex-start" }}>
            <Info size={15} color="#e05d2b" style={{ flexShrink: 0, marginTop: 1 }} />
            <span>최초 설치 상태입니다. 기본 최고관리자(<b>admin</b>) 계정으로 로그인한 뒤 비밀번호를 변경하고 교사 명렬표를 등록해 주세요.</span>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
