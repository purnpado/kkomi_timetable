import React, { useState } from "react";
import { CheckCircle2, ExternalLink, Monitor, Search, Utensils } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// NeisSchoolMealConfigBox는 1단계 학교 설정에서 나이스 학교 검색 및 오늘/내일 급식 표시(ON/OFF)를 설정하는 패널입니다.
export default function NeisSchoolMealConfigBox({ serverUrl, user, config, onChangeConfig, onNotify }) {
  const [query, setQuery] = useState(config?.schoolName || "");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);

  const handleSearch = async () => {
    const q = (query || config?.schoolName || "").trim();
    if (q.length < 2) {
      onNotify?.("학교명 입력", "검색할 학교명을 2글자 이상 입력해 주세요.", true);
      return;
    }
    setSearching(true);
    try {
      const res = await apiFetch(serverUrl, `/api/neis/schools?q=${encodeURIComponent(q)}`, user.id);
      const list = res?.schools || [];
      setResults(list);
      if (list.length === 0) {
        onNotify?.("검색 결과 없음", `'${q}'에 해당하는 학교를 나이스에서 찾지 못했습니다.`, true);
      }
    } catch (err) {
      onNotify?.("나이스 학교 검색 실패", err.message, true);
    } finally {
      setSearching(false);
    }
  };

  const handleSelectSchool = (s) => {
    onChangeConfig({
      ...config,
      schoolName: s.schoolName,
      schoolLevel: s.schoolLevel || config.schoolLevel,
      neisOfficeCode: s.officeCode,
      neisSchoolCode: s.schoolCode,
      enableMealWidget: true,
    });
    setQuery(s.schoolName);
    setResults([]);
    onNotify?.("나이스 학교 연동 선택됨", `${s.schoolName} (${s.officeCode}/${s.schoolCode})가 선택되었습니다. [1단계 저장]을 눌러 확정하세요.`);
  };

  const linked = Boolean(config?.neisOfficeCode && config?.neisSchoolCode);
  const boardEnabled = config?.enableClassroomBoard !== false;

  return (
    <>
    <div className="surface-flat" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
      <div>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b", display: "flex", alignItems: "center", gap: 5 }}>
          <Monitor size={14} color="#3b5bdb" /> 교실 학생용 공개 보드 (전자칠판 · 태블릿 · 스마트폰)
        </div>
        <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
          로그인 없이 학급별 시간표·변경 내역·급식·행사·담임 알림장만 안전하게 보여줍니다. (주소: <code>/?board=1-1</code>)
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <div className="segmented-control" role="group" aria-label="교실 학생용 보드 사용 여부">
          <button type="button" className={`segmented-btn ${!boardEnabled ? "active" : ""}`} onClick={() => onChangeConfig({ ...config, enableClassroomBoard: false })}>
            사용 안 함
          </button>
          <button type="button" className={`segmented-btn ${boardEnabled ? "active" : ""}`} onClick={() => onChangeConfig({ ...config, enableClassroomBoard: true })}>
            사용 (공개 보드)
          </button>
        </div>
        {boardEnabled && (
          <a href="/?board=1-1" target="_blank" rel="noreferrer" className="btn btn-sm" style={{ textDecoration: "none" }}>
            <ExternalLink size={12} /> 미리보기
          </a>
        )}
      </div>
    </div>

    <div className="surface-flat" style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b", display: "flex", alignItems: "center", gap: 5 }}>
            <Utensils size={14} color="#ea580c" /> 오늘의 급식 식단 표시 (나이스 Open API 무료 연동)
          </div>
          <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
            별도 API 키 발급 없이 학교 검색 1번만으로 대시보드와 미니 위젯에 오늘·내일 급식 메뉴를 자동 표시합니다.
          </div>
        </div>
        <div className="segmented-control" role="group" aria-label="오늘의 급식 표시 여부">
          <button
            type="button"
            className={`segmented-btn ${!config.enableMealWidget ? "active" : ""}`}
            onClick={() => onChangeConfig({ ...config, enableMealWidget: false })}
          >
            표시 안 함
          </button>
          <button
            type="button"
            className={`segmented-btn ${config.enableMealWidget ? "active" : ""}`}
            onClick={() => onChangeConfig({ ...config, enableMealWidget: true })}
          >
            표시 (대시보드·위젯)
          </button>
        </div>
      </div>

      {config.enableMealWidget && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 4, borderTop: "1px dashed #cbd5e1" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input
              className="input"
              style={{ width: 210 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSearch(); } }}
              placeholder="나이스 학교명 검색 (예: 두광중학교)"
            />
            <button type="button" className="btn btn-sm btn-primary" disabled={searching} onClick={handleSearch}>
              <Search size={13} /> {searching ? "검색 중..." : "나이스 학교 검색"}
            </button>
            {linked ? (
              <span className="badge badge-green" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <CheckCircle2 size={12} /> 연동됨 ({config.neisOfficeCode} · {config.neisSchoolCode})
              </span>
            ) : (
              <span className="badge badge-amber">학교를 검색해 선택해 주세요</span>
            )}
            <input
              className="input"
              style={{ width: 190, marginLeft: "auto", fontSize: 11.5 }}
              type="password"
              value={config.neisApiKey || ""}
              onChange={(e) => onChangeConfig({ ...config, neisApiKey: e.target.value })}
              placeholder="나이스 API 키 (선택 · 비우면 무료 자동)"
              title="비워두어도 나이스 공식 공개 키로 오늘/내일 급식이 정상 조회됩니다."
            />
          </div>

          {results.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {results.map((s) => (
                <button
                  key={`${s.officeCode}-${s.schoolCode}`}
                  type="button"
                  className="btn btn-sm"
                  style={{ justifyContent: "space-between", textAlign: "left", background: "#ffffff" }}
                  onClick={() => handleSelectSchool(s)}
                >
                  <span>
                    <b>{s.schoolName}</b> <span style={{ color: "#64748b", fontSize: 11.5 }}>({s.officeName} · {s.schoolKind})</span>
                  </span>
                  <span style={{ fontSize: 11, color: "#64748b" }}>{s.address}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
    </>
  );
}
