import React, { useEffect, useState } from "react";
import { MapPin, Save } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import { HelpTip } from "../../components/ui/SmartVisualKit";

// MoveRoomQuickCard는 교과 교사 본인이 교실보드 이동수업 안내를 직접 켜고 끄는 대시보드 인라인 위젯입니다.
// 평상시에는 학급 교실 수업이 우선 표시되며, 이동수업이 필요한 날에만 스위치를 켜 교실보드에 즉시 반영합니다.
export default function MoveRoomQuickCard({ serverUrl, user, onNotify }) {
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [roomName, setRoomName] = useState("");
  const [scope, setScope] = useState("today");
  const [activeRoom, setActiveRoom] = useState("");
  const [roomOptions, setRoomOptions] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!serverUrl || !user?.id) return;
    let alive = true;
    apiFetch(serverUrl, "/api/teachers/move-room", user.id)
      .then((res) => {
        if (!alive || !res) return;
        setEnabled(Boolean(res.enabled));
        setRoomName(res.roomName || "");
        setScope(res.scope === "always" ? "always" : "today");
        setActiveRoom(res.activeRoom || "");
        setRoomOptions(Array.isArray(res.roomOptions) ? res.roomOptions : []);
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [serverUrl, user?.id]);

  if (!user?.id || !loaded) return null;

  const saveMoveRoom = async (nextEnabled, nextRoom, nextScope) => {
    const trimmedRoom = String(nextRoom || "").trim();
    if (nextEnabled && !trimmedRoom) {
      onNotify?.("이동 장소 입력 필요", "이동수업을 켤 때는 이동할 교실·특별실 이름을 입력해 주세요.", true);
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch(serverUrl, "/api/teachers/move-room", user.id, {
        method: "POST",
        body: JSON.stringify({ enabled: nextEnabled, roomName: trimmedRoom, scope: nextScope }),
      });
      setEnabled(Boolean(res?.enabled));
      setActiveRoom(res?.activeRoom || "");
      if (res?.roomName) setRoomName(res.roomName);
      setScope(res?.scope === "always" ? "always" : "today");
      if (res?.enabled) {
        const scopeTxt = res.scope === "always" ? "계속 유지" : "오늘만 적용";
        onNotify?.("이동수업 안내 켜짐", `교실보드에 '${res.activeRoom}' 이동수업으로 표시됩니다. (${scopeTxt})`);
      } else {
        onNotify?.("이동수업 안내 꺼짐", "평상시 학급 교실 수업으로 교실보드에 표시됩니다.");
      }
    } catch (err) {
      onNotify?.("이동수업 설정 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = () => {
    const next = !enabled;
    setEnabled(next);
    if (!next) {
      saveMoveRoom(false, roomName, scope);
    } else if (roomName.trim()) {
      saveMoveRoom(true, roomName, scope);
    }
  };

  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px dashed #cbd5e1" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <MapPin size={14} color={activeRoom ? "#0284c7" : "#64748b"} />
          <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e293b" }}>교실보드 이동수업 안내</span>
          {activeRoom ? (
            <span className="badge badge-blue" style={{ fontSize: 11 }}>
              📍 이동 · {activeRoom} ({scope === "always" ? "계속" : "오늘만"})
            </span>
          ) : (
            <span className="badge badge-gray" style={{ fontSize: 11 }}>
              🏫 학급 교실 우선
            </span>
          )}
          <HelpTip
            label="이동수업 안내 사용법"
            text="평소에는 학급 교실에서 수업하는 것으로 표시됩니다. 실험·특별실 수업 등 이동이 필요할 때만 켜두면 학생용 교실보드에 이동 장소가 바로 표시됩니다. '오늘만 적용'을 선택하면 다음 날 자동으로 꺼집니다."
          />
        </div>
        <button
          type="button"
          className={`btn btn-sm ${enabled ? "btn-primary" : ""}`}
          disabled={saving}
          onClick={handleToggle}
          style={{ fontSize: 11.5 }}
        >
          {enabled ? "이동수업 ON (끄기)" : "이동수업 켜기"}
        </button>
      </div>

      {enabled && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: 10, padding: "8px 10px" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 130, fontSize: 12, padding: "4px 8px", background: "#fff" }}
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              placeholder="이동 교실 입력 (예: 과학실1, 체육관)"
            />
            <div style={{ display: "inline-flex", border: "1px solid #cbd5e1", borderRadius: 8, overflow: "hidden", background: "#fff" }}>
              <button
                type="button"
                onClick={() => setScope("today")}
                style={{
                  border: "none",
                  padding: "4px 8px",
                  fontSize: 11.5,
                  fontWeight: scope === "today" ? 700 : 500,
                  background: scope === "today" ? "#0284c7" : "transparent",
                  color: scope === "today" ? "#fff" : "#475569",
                  cursor: "pointer",
                }}
              >
                오늘만
              </button>
              <button
                type="button"
                onClick={() => setScope("always")}
                style={{
                  border: "none",
                  padding: "4px 8px",
                  fontSize: 11.5,
                  fontWeight: scope === "always" ? 700 : 500,
                  background: scope === "always" ? "#0284c7" : "transparent",
                  color: scope === "always" ? "#fff" : "#475569",
                  cursor: "pointer",
                }}
              >
                계속 유지
              </button>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={saving}
              onClick={() => saveMoveRoom(true, roomName, scope)}
            >
              <Save size={12} /> 적용
            </button>
          </div>
          {roomOptions.length > 0 && (
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "#0369a1", fontWeight: 600 }}>빠른 선택:</span>
              {roomOptions.slice(0, 8).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setRoomName(opt)}
                  style={{
                    border: roomName === opt ? "1px solid #0284c7" : "1px solid #bae6fd",
                    background: roomName === opt ? "#e0f2fe" : "#fff",
                    color: "#0369a1",
                    borderRadius: 999,
                    padding: "2px 8px",
                    fontSize: 11,
                    cursor: "pointer",
                    fontWeight: roomName === opt ? 700 : 500,
                  }}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
