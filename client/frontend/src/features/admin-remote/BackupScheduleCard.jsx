import React, { useEffect, useState } from "react";
import { CalendarClock, Play, Save } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { SwitchToggle } from "../../components/ui/SmartVisualKit";

const WEEKDAYS = [
  { v: 1, label: "월요일" },
  { v: 2, label: "화요일" },
  { v: 3, label: "수요일" },
  { v: 4, label: "목요일" },
  { v: 5, label: "금요일" },
  { v: 6, label: "토요일" },
  { v: 0, label: "일요일" },
];

// BackupScheduleCard는 주간 자동 백업 및 1개월(30일) 자동 정리 정책 설정 카드입니다.
export default function BackupScheduleCard({ serverUrl, user, onSaved, onNotify }) {
  const [cfg, setCfg] = useState({
    enabled: true,
    weekday: 5,
    hour: 17,
    minute: 30,
    retentionDays: 30,
    minKeepCount: 4,
    lastAutoAt: "",
    lastAutoFile: "",
    lastPrunedCount: 0,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch(serverUrl, "/api/system/backup-schedule", user.id)
      .then((res) => { if (active && res) setCfg(res); })
      .catch(() => {});
    return () => { active = false; };
  }, [serverUrl, user.id]);

  const handleSave = async (runNow = false) => {
    setSaving(true);
    try {
      const res = await apiFetch(serverUrl, "/api/system/backup-schedule", user.id, {
        method: "POST",
        body: JSON.stringify({ ...cfg, runNow }),
      });
      setCfg(res);
      onNotify(
        runNow ? "주간 자동 백업·정리 즉시 실행 완료" : "주간 자동 백업 정책 저장",
        runNow
          ? `자동 백업(${res.lastAutoFile || ""}) 생성 및 만료 백업 ${res.lastPrunedCount || 0}건 정리를 마쳤습니다.`
          : "설정한 요일·시각에 매주 자동 백업되고 1개월(30일) 지난 자동 백업은 자동 정리됩니다."
      );
      onSaved?.();
    } catch (err) {
      onNotify("자동 백업 설정 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
            <CalendarClock size={15} color="#3b5bdb" /> 주간 자동 백업 · 1개월 자동 정리
          </h3>
          <div style={{ fontSize: 12, color: "#64748b", marginTop: 2 }}>
            매주 1회 자동 암호화 백업 후 30일 지난 자동 백업만 정리합니다. (수동 백업은 영구 보호 · 최소 최근 4주분 유지)
          </div>
        </div>
        <SwitchToggle
          checked={Boolean(cfg.enabled)}
          onCheckedChange={(checked) => setCfg((prev) => ({ ...prev, enabled: checked }))}
          label={cfg.enabled ? "자동 백업 켜짐" : "자동 백업 꺼짐"}
        />
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
          요일
          <select
            className="select"
            style={{ width: 92, padding: "4px 6px", fontSize: 12 }}
            value={cfg.weekday}
            onChange={(e) => setCfg({ ...cfg, weekday: Number(e.target.value) })}
          >
            {WEEKDAYS.map((w) => <option key={w.v} value={w.v}>{w.label}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
          시각
          <input
            className="input"
            type="number"
            min={0}
            max={23}
            style={{ width: 52, padding: "4px 6px", fontSize: 12 }}
            value={cfg.hour}
            onChange={(e) => setCfg({ ...cfg, hour: Number(e.target.value) })}
          />
          :
          <input
            className="input"
            type="number"
            min={0}
            max={59}
            style={{ width: 52, padding: "4px 6px", fontSize: 12 }}
            value={cfg.minute}
            onChange={(e) => setCfg({ ...cfg, minute: Number(e.target.value) })}
          />
        </label>
        <label style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}>
          보관 기간
          <input
            className="input"
            type="number"
            min={7}
            max={365}
            style={{ width: 60, padding: "4px 6px", fontSize: 12 }}
            value={cfg.retentionDays}
            onChange={(e) => setCfg({ ...cfg, retentionDays: Number(e.target.value) })}
          />
          일
        </label>
        <button type="button" className="btn btn-sm btn-primary" disabled={saving} onClick={() => handleSave(false)}>
          <Save size={12} /> 정책 저장
        </button>
        <button type="button" className="btn btn-sm" disabled={saving} onClick={() => handleSave(true)}>
          <Play size={12} /> 지금 1회 실행·정리
        </button>
      </div>

      {cfg.lastAutoAt && (
        <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <span className="badge badge-green">최근 자동 백업: {cfg.lastAutoAt}</span>
          {cfg.lastAutoFile && <span className="badge badge-gray">{cfg.lastAutoFile}</span>}
          {cfg.lastPrunedCount > 0 && <span className="badge badge-amber">만료 자동 정리 {cfg.lastPrunedCount}건</span>}
        </div>
      )}
    </div>
  );
}
