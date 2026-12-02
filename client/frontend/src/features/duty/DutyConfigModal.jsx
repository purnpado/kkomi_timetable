import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Plus, RotateCcw, Save, Settings2, Trash2, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";

// DutyConfigModal은 생활·안전지도 유형·구역·시간대·면제 교사·하루 전 알림 설정 모달입니다.
export default function DutyConfigModal({ open, onOpenChange, config, teachers = [], serverUrl, user, onSaved, onNotify }) {
  const [form, setForm] = useState(null);

  useEffect(() => {
    if (open && config) {
      setForm({
        ...config,
        types: (config.types || []).map((t) => ({ ...t, zonesText: (t.zones || []).join(", ") })),
        exemptTeacherIds: [...(config.exemptTeacherIds || [])],
      });
    }
  }, [open, config]);

  if (!form) return null;

  const updateType = (idx, patch) => {
    setForm((prev) => ({
      ...prev,
      types: prev.types.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    }));
  };

  const addType = () => {
    setForm((prev) => ({
      ...prev,
      types: [
        ...prev.types,
        {
          id: `duty-${Date.now()}`,
          name: "새 생활지도",
          timeRange: "08:00~08:30",
          zones: ["정문"],
          zonesText: "정문",
          weekdays: [1, 2, 3, 4, 5],
          enabled: true,
        },
      ],
    }));
  };

  const removeType = (idx) => {
    setForm((prev) => ({ ...prev, types: prev.types.filter((_, i) => i !== idx) }));
  };

  const toggleExempt = (tid) => {
    setForm((prev) => {
      const has = prev.exemptTeacherIds.includes(tid);
      return {
        ...prev,
        exemptTeacherIds: has ? prev.exemptTeacherIds.filter((id) => id !== tid) : [...prev.exemptTeacherIds, tid],
      };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        id: "default",
        alertDayBefore: Boolean(form.alertDayBefore),
        exemptTeacherIds: form.exemptTeacherIds,
        types: form.types.map((t) => ({
          id: t.id,
          name: t.name.trim(),
          timeRange: (t.timeRange || "").trim(),
          zones: (t.zonesText || "").split(",").map((z) => z.trim()).filter(Boolean),
          weekdays: t.weekdays?.length ? t.weekdays : [1, 2, 3, 4, 5],
          enabled: Boolean(t.enabled),
          excludePeriod4: Boolean(t.excludePeriod4),
        })),
      };
      await apiFetch(serverUrl, "/api/duty/config", user.id, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onNotify?.("생활·안전지도 설정 저장", "지도 유형·구역·면제 교사 설정이 반영되었습니다.");
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      onNotify?.("설정 저장 실패", err.message, true);
    }
  };

  const handleResetDefault = async () => {
    try {
      const def = await apiFetch(serverUrl, "/api/duty/config/reset", user.id, { method: "POST" });
      setForm({
        ...def,
        types: (def.types || []).map((t) => ({ ...t, zonesText: (t.zones || []).join(", ") })),
        exemptTeacherIds: [...(def.exemptTeacherIds || [])],
      });
      onNotify?.("기본 프리셋 복원 완료", "지도 유형·구역 설정이 기본값으로 복원되었습니다.");
      onSaved?.();
    } catch (err) {
      onNotify?.("복원 실패", err.message, true);
    }
  };

  const faculty = teachers.filter((t) => t.username !== "admin" && t.username !== "purnpadosori" && !t.isParentHonorary);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ maxWidth: 720, maxHeight: "86vh", overflowY: "auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <Settings2 size={17} color="#3b5bdb" /> 생활·안전지도 유형 · 구역 · 면제자 설정
            </Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="btn btn-sm"><X size={14} /></button>
            </Dialog.Close>
          </div>

          <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={Boolean(form.alertDayBefore)}
                  onChange={(e) => setForm({ ...form, alertDayBefore: e.target.checked })}
                />
                하루 전(다음 등교일 D-1) 사전 알림 활성화 (대시보드 + 실시간 알림)
              </label>
              <button type="button" className="btn btn-sm" onClick={addType}>
                <Plus size={13} /> 지도 유형 추가
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {form.types.map((t, idx) => (
                <div key={t.id || idx} className="surface-flat" style={{ display: "grid", gridTemplateColumns: "auto 1fr 125px 1.2fr auto", gap: 8, alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(t.enabled)}
                    title="이 지도 유형 사용"
                    onChange={(e) => updateType(idx, { enabled: e.target.checked })}
                  />
                  <input className="input" value={t.name} onChange={(e) => updateType(idx, { name: e.target.value })} placeholder="지도명 (예: 급식지도)" required />
                  <input className="input" value={t.timeRange || ""} onChange={(e) => updateType(idx, { timeRange: e.target.value })} placeholder="08:00~08:30" />
                  <input className="input" value={t.zonesText || ""} onChange={(e) => updateType(idx, { zonesText: e.target.value })} placeholder="구역 (쉼표 구분: 정문, 후문)" />
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => removeType(idx)} title="삭제">
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>

            <div className="surface-flat" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700 }}>자동 편성 제외(면제) 교사 선택 ({form.exemptTeacherIds.length}명)</div>
              <div style={{ fontSize: 11.5, color: "#64748b" }}>교장·교감·행정실·영양교사는 자동 제외되며, 추가로 면제할 교사(임산부·원로·보직 등)를 선택하세요.</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxHeight: 150, overflowY: "auto", paddingTop: 4 }}>
                {faculty.map((tc) => {
                  const checked = form.exemptTeacherIds.includes(tc.id);
                  return (
                    <label
                      key={tc.id}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        padding: "3px 8px",
                        borderRadius: 999,
                        border: checked ? "1px solid #ef4444" : "1px solid #cbd5e1",
                        background: checked ? "#fef2f2" : "#fff",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggleExempt(tc.id)} />
                      {tc.name}
                    </label>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <button type="button" className="btn btn-sm btn-danger" onClick={handleResetDefault}>
                <RotateCcw size={13} /> 기본 유형으로 초기화
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn" onClick={() => onOpenChange(false)}>취소</button>
                <button type="submit" className="btn btn-primary"><Save size={14} /> 설정 저장</button>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
