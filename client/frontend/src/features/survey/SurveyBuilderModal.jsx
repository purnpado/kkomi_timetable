import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDown, ArrowUp, Copy, Eye, ImagePlus, Link2, Paperclip, Plus, Save, Sparkles, Table, Trash2, X } from "lucide-react";
import { apiFetch } from "../../events/eventStore";
import SurveyRespondModal from "./SurveyRespondModal";

const QUESTION_TYPES = [
  { value: "SINGLE", label: "단일 선택 (객관식)" },
  { value: "MULTI", label: "복수 선택 (체크박스)" },
  { value: "SCALE", label: "5점 척도 (만족도)" },
  { value: "GRID", label: "표형 설문 (행×열 그리드)" },
  { value: "DROPDOWN", label: "드롭다운 선택" },
  { value: "SHORT", label: "단답형 (한 줄)" },
  { value: "LONG", label: "서술형 (자유 의견)" },
];

const TEMPLATES = [
  {
    name: "찬반 투표",
    data: {
      title: "안건 찬반 의견 수렴",
      anonymous: true,
      showResultToAll: true,
      questions: [
        { id: "q-1", type: "SINGLE", title: "본 안건에 대한 의견을 선택해 주세요.", required: true, options: ["찬성", "반대", "보류/기권"] },
        { id: "q-2", type: "LONG", title: "추가 의견이 있으면 자유롭게 작성해 주세요.", required: false },
      ],
    },
  },
  {
    name: "만족도 5점 척도",
    data: {
      title: "교직원 행사·연수 만족도 조사",
      anonymous: true,
      showResultToAll: false,
      questions: [
        { id: "q-1", type: "SCALE", title: "전반적인 만족도를 선택해 주세요.", required: true, scaleMin: 1, scaleMax: 5, scaleMinLabel: "매우 불만족", scaleMaxLabel: "매우 만족" },
        { id: "q-2", type: "GRID", title: "세부 항목별 평가를 선택해 주세요.", required: true, gridRows: ["운영 적절성", "시간 배분", "현장 도움도"], gridCols: ["매우 그렇다", "그렇다", "보통", "그렇지 않다"] },
        { id: "q-3", type: "LONG", title: "개선할 점이나 건의 사항을 적어주세요.", required: false },
      ],
    },
  },
  {
    name: "신학년도 희망 조사(기명)",
    data: {
      title: "신학년도 담임·업무부서 희망 조사",
      anonymous: false,
      allowEdit: true,
      showResultToAll: false,
      questions: [
        { id: "q-1", type: "SINGLE", title: "희망 학년(담임)을 선택해 주세요.", required: true, options: ["1학년", "2학년", "3학년", "비담임 희망"] },
        { id: "q-2", type: "MULTI", title: "희망 업무부서를 최대 2개 선택해 주세요.", required: true, maxSelect: 2, options: ["교무기획부", "연구부", "학생생활안전부", "진로진학부", "창의체험부"] },
        { id: "q-3", type: "SHORT", title: "특이사항 또는 요청 사항", required: false },
      ],
    },
  },
];

function makeBlankQuestion(type = "SINGLE") {
  return {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    title: "",
    description: "",
    required: true,
    options: ["선택지 1", "선택지 2"],
    maxSelect: 0,
    scaleMin: 1,
    scaleMax: 5,
    scaleMinLabel: "매우 그렇지 않다",
    scaleMaxLabel: "매우 그렇다",
    gridRows: ["항목 1", "항목 2"],
    gridCols: ["매우 그렇다", "그렇다", "보통", "그렇지 않다"],
    imageUrl: "",
    tableData: [],
  };
}

// SurveyBuilderModal은 구글폼/네이버설문 형태의 7종 문항·이미지·표 첨부 교직원 설문 폼빌더 모달입니다.
export default function SurveyBuilderModal({ open, onOpenChange, serverUrl, user, editingSurvey, departments = [], onSaved, onNotify }) {
  const [form, setForm] = useState({
    id: "", title: "", description: "", anonymous: true, allowEdit: true, showResultToAll: false,
    allowPublicLink: true, publicNameMode: "BOTH",
    targetScope: "ALL", targetDept: "", startAt: "", deadline: "", bannerImage: "", bannerTable: [], attachments: [],
    questions: [makeBlankQuestion("SINGLE")],
  });
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingSurvey) {
      setForm({
        id: editingSurvey.id || "",
        title: editingSurvey.title || "",
        description: editingSurvey.description || "",
        anonymous: Boolean(editingSurvey.anonymous),
        allowEdit: Boolean(editingSurvey.allowEdit),
        showResultToAll: Boolean(editingSurvey.showResultToAll),
        allowPublicLink: Boolean(editingSurvey.allowPublicLink),
        publicNameMode: editingSurvey.publicNameMode || "BOTH",
        targetScope: editingSurvey.targetScope || "ALL",
        targetDept: editingSurvey.targetDept || "",
        startAt: editingSurvey.startAt || "",
        deadline: editingSurvey.deadline || "",
        bannerImage: editingSurvey.bannerImage || "",
        bannerTable: Array.isArray(editingSurvey.bannerTable) ? editingSurvey.bannerTable : [],
        attachments: Array.isArray(editingSurvey.attachments) ? editingSurvey.attachments : [],
        questions: (editingSurvey.questions || []).length > 0 ? editingSurvey.questions : [makeBlankQuestion("SINGLE")],
      });
    } else {
      setForm({
        id: "", title: "", description: "", anonymous: true, allowEdit: true, showResultToAll: false,
        allowPublicLink: true, publicNameMode: "BOTH",
        targetScope: "ALL", targetDept: "", startAt: "", deadline: "", bannerImage: "", bannerTable: [], attachments: [],
        questions: [makeBlankQuestion("SINGLE")],
      });
    }
  }, [open, editingSurvey]);

  const uploadAsset = async (file, onResult) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await apiFetch(serverUrl, "/api/surveys/assets", user.id, { method: "POST", body: fd });
      if (res?.url) onResult(res);
    } catch (err) {
      onNotify?.("파일 첨부 실패", err.message, true);
    }
  };
  const uploadImage = (file, onUrl) => uploadAsset(file, (res) => onUrl(res.url));

  const updateQuestion = (idx, patch) => {
    setForm((prev) => ({
      ...prev,
      questions: prev.questions.map((q, i) => (i === idx ? { ...q, ...patch } : q)),
    }));
  };

  const moveQuestion = (idx, dir) => {
    setForm((prev) => {
      const arr = [...prev.questions];
      const next = idx + dir;
      if (next < 0 || next >= arr.length) return prev;
      [arr[idx], arr[next]] = [arr[next], arr[idx]];
      return { ...prev, questions: arr };
    });
  };

  const duplicateQuestion = (idx) => {
    setForm((prev) => {
      const src = prev.questions[idx];
      const copy = { ...src, id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` };
      const arr = [...prev.questions];
      arr.splice(idx + 1, 0, copy);
      return { ...prev, questions: arr };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const isEdit = Boolean(form.id);
      await apiFetch(serverUrl, "/api/surveys", user.id, {
        method: isEdit ? "PUT" : "POST",
        body: JSON.stringify(form),
      });
      onNotify?.(isEdit ? "설문 수정 완료" : "새 설문 등록 완료", `'${form.title}' 설문이 저장되었습니다.`);
      onOpenChange(false);
      onSaved?.();
    } catch (err) {
      onNotify?.("설문 저장 실패", err.message, true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="radix-dialog-overlay" />
        <Dialog.Content className="radix-dialog-content" style={{ width: "min(860px, 96vw)", maxHeight: "90vh", overflowY: "auto", padding: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <Dialog.Title style={{ margin: 0, fontSize: 16, fontWeight: 900 }}>
              {form.id ? "설문조사 수정" : "새 교직원 설문 만들기 (폼빌더)"}
            </Dialog.Title>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button type="button" className="btn btn-sm" onClick={() => setPreviewOpen(true)}>
                <Eye size={13} /> 미리보기
              </button>
              <button type="button" className="btn btn-sm" onClick={() => onOpenChange(false)}><X size={14} /> 닫기</button>
            </div>
          </div>

          {!form.id && (
            <div className="surface-flat" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", padding: "7px 10px", marginBottom: 12 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", display: "inline-flex", alignItems: "center", gap: 4 }}>
                <Sparkles size={13} color="#f97316" /> 빠른 템플릿:
              </span>
              {TEMPLATES.map((tpl) => (
                <button
                  key={tpl.name}
                  type="button"
                  className="btn btn-sm"
                  style={{ fontSize: 11.5 }}
                  onClick={() => setForm((p) => ({ ...p, ...tpl.data, questions: tpl.data.questions.map((q) => ({ ...makeBlankQuestion(q.type), ...q })) }))}
                >
                  {tpl.name}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="card" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 9 }}>
              <input className="input" style={{ fontSize: 15, fontWeight: 800 }} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="설문 제목 (예: 2학기 체험학습 일정 의견 수렴)" required />
              <textarea className="input" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="설문 안내 문구 (선택)" />
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 700, cursor: "pointer" }}>
                  <input type="checkbox" checked={form.anonymous} onChange={(e) => setForm({ ...form, anonymous: e.target.checked })} />
                  익명 설문 (응답자 비식별 분리 저장)
                </label>
                {!form.anonymous && (
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" checked={form.allowEdit} onChange={(e) => setForm({ ...form, allowEdit: e.target.checked })} />
                    마감 전 응답 수정 허용
                  </label>
                )}
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input type="checkbox" checked={form.showResultToAll} onChange={(e) => setForm({ ...form, showResultToAll: e.target.checked })} />
                  전교직원 결과 통계 공개
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 700, color: "#1d4ed8", cursor: "pointer" }}>
                  <input type="checkbox" checked={form.allowPublicLink} onChange={(e) => setForm({ ...form, allowPublicLink: e.target.checked })} />
                  <Link2 size={12} /> 교육메신저 외부 링크 응답 허용 (로그인 불필요)
                </label>
                {form.allowPublicLink && !form.anonymous && (
                  <select className="select" style={{ width: 175, fontSize: 11.5, padding: "3px 7px" }} value={form.publicNameMode} onChange={(e) => setForm({ ...form, publicNameMode: e.target.value })}>
                    <option value="BOTH">기명 방식: 명단 선택+수기</option>
                    <option value="DROPDOWN">기명 방식: 교사 명단 선택만</option>
                    <option value="MANUAL">기명 방식: 성명 수기 입력만</option>
                  </select>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
                <select className="select" style={{ width: 125 }} value={form.targetScope} onChange={(e) => setForm({ ...form, targetScope: e.target.value })}>
                  <option value="ALL">대상: 전교직원</option>
                  <option value="DEPT">대상: 특정 부서</option>
                </select>
                {form.targetScope === "DEPT" && (
                  <select className="select" style={{ width: 140 }} value={form.targetDept} onChange={(e) => setForm({ ...form, targetDept: e.target.value })}>
                    <option value="">부서 선택</option>
                    {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                )}
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  시작:
                  <input className="input" type="datetime-local" style={{ width: 175, padding: "3px 6px", fontSize: 11.5 }} value={(form.startAt || "").replace(" ", "T")} onChange={(e) => setForm({ ...form, startAt: e.target.value.replace("T", " ") })} />
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  마감:
                  <input className="input" type="datetime-local" style={{ width: 175, padding: "3px 6px", fontSize: 11.5 }} value={(form.deadline || "").replace(" ", "T")} onChange={(e) => setForm({ ...form, deadline: e.target.value.replace("T", " ") })} />
                </label>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                  <ImagePlus size={13} /> 안내 이미지
                  <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { uploadImage(e.target.files?.[0], (u) => setForm((p) => ({ ...p, bannerImage: u }))); e.target.value = ""; }} />
                </label>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setForm((p) => ({ ...p, bannerTable: p.bannerTable.length > 0 ? [] : [["구분", "내용"], ["항목1", "설명1"]] }))}
                >
                  <Table size={13} /> {form.bannerTable.length > 0 ? "안내 표 제거" : "안내 표 추가"}
                </button>
                <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                  <Paperclip size={13} /> 참고 파일 첨부 (한글·PDF·엑셀)
                  <input type="file" accept=".hwpx,.hwp,.pdf,.xlsx,.xls,.docx,.doc,.pptx,.ppt,.zip,.txt,.csv,image/*" style={{ display: "none" }} onChange={(e) => { uploadAsset(e.target.files?.[0], (res) => setForm((p) => ({ ...p, attachments: [...(p.attachments || []), { name: res.name || "첨부파일", url: res.url, size: res.size || 0 }] }))); e.target.value = ""; }} />
                </label>
              </div>
              {Array.isArray(form.attachments) && form.attachments.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "6px 8px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                  {form.attachments.map((att, ai) => (
                    <span key={ai} className="badge badge-blue" style={{ gap: 5, fontSize: 11.5 }}>
                      <Paperclip size={11} /> {att.name}
                      <button type="button" style={{ border: 0, background: "none", cursor: "pointer", color: "#e11d48", fontWeight: 800, padding: 0 }} onClick={() => setForm((p) => ({ ...p, attachments: p.attachments.filter((_, i) => i !== ai) }))}>×</button>
                    </span>
                  ))}
                </div>
              )}
              {form.bannerImage && (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <img src={`${serverUrl}${form.bannerImage}`} alt="안내 이미지" style={{ maxHeight: 110, borderRadius: 8, border: "1px solid #e2e8f0" }} />
                  <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, bannerImage: "" })}>이미지 삭제</button>
                </div>
              )}
              {form.bannerTable.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, background: "#f8fafc", padding: 8, borderRadius: 8 }}>
                  {form.bannerTable.map((row, rIdx) => (
                    <div key={rIdx} style={{ display: "flex", gap: 4 }}>
                      {row.map((cell, cIdx) => (
                        <input
                          key={cIdx}
                          className="input"
                          style={{ flex: 1, padding: "3px 6px", fontSize: 11.5, fontWeight: rIdx === 0 ? 700 : 400 }}
                          value={cell}
                          onChange={(e) => setForm((p) => ({ ...p, bannerTable: p.bannerTable.map((rw, ri) => (ri === rIdx ? rw.map((cl, ci) => (ci === cIdx ? e.target.value : cl)) : rw)) }))}
                        />
                      ))}
                    </div>
                  ))}
                  <div style={{ display: "flex", gap: 6 }}>
                    <button type="button" className="btn btn-sm" onClick={() => setForm((p) => ({ ...p, bannerTable: [...p.bannerTable, p.bannerTable[0].map(() => "")] }))}>+ 행 추가</button>
                    <button type="button" className="btn btn-sm" onClick={() => setForm((p) => ({ ...p, bannerTable: p.bannerTable.map((rw) => [...rw, ""]) }))}>+ 열 추가</button>
                  </div>
                </div>
              )}
            </div>

            {form.questions.map((q, idx) => (
              <div key={q.id} className="card" style={{ padding: 12, borderLeft: "4px solid #3b82f6", display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="badge badge-blue">Q{idx + 1}</span>
                    <select className="select" style={{ width: 175, fontSize: 12, padding: "4px 7px" }} value={q.type} onChange={(e) => updateQuestion(idx, { type: e.target.value })}>
                      {QUESTION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, cursor: "pointer" }}>
                      <input type="checkbox" checked={Boolean(q.required)} onChange={(e) => updateQuestion(idx, { required: e.target.checked })} /> 필수
                    </label>
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    <label className="btn btn-sm" style={{ cursor: "pointer", padding: "3px 6px" }} title="문항 이미지 첨부">
                      <ImagePlus size={12} />
                      <input type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { uploadImage(e.target.files?.[0], (u) => updateQuestion(idx, { imageUrl: u })); e.target.value = ""; }} />
                    </label>
                    <button type="button" className="btn btn-sm" style={{ padding: "3px 6px" }} onClick={() => moveQuestion(idx, -1)} disabled={idx === 0}><ArrowUp size={12} /></button>
                    <button type="button" className="btn btn-sm" style={{ padding: "3px 6px" }} onClick={() => moveQuestion(idx, 1)} disabled={idx === form.questions.length - 1}><ArrowDown size={12} /></button>
                    <button type="button" className="btn btn-sm" style={{ padding: "3px 6px" }} onClick={() => duplicateQuestion(idx)} title="문항 복제"><Copy size={12} /></button>
                    <button type="button" className="btn btn-sm" style={{ padding: "3px 6px", color: "#e11d48" }} disabled={form.questions.length <= 1} onClick={() => setForm((p) => ({ ...p, questions: p.questions.filter((_, i) => i !== idx) }))}><Trash2 size={12} /></button>
                  </div>
                </div>

                <input className="input" style={{ fontWeight: 700 }} value={q.title} onChange={(e) => updateQuestion(idx, { title: e.target.value })} placeholder="질문 내용을 입력하세요" required />
                {q.imageUrl && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <img src={`${serverUrl}${q.imageUrl}`} alt="문항 이미지" style={{ maxHeight: 110, borderRadius: 8, border: "1px solid #e2e8f0" }} />
                    <button type="button" className="btn btn-sm" onClick={() => updateQuestion(idx, { imageUrl: "" })}>삭제</button>
                  </div>
                )}

                {["SINGLE", "MULTI", "DROPDOWN"].includes(q.type) && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                    {(q.options || []).map((opt, oIdx) => (
                      <div key={oIdx} style={{ display: "flex", gap: 5 }}>
                        <input className="input" style={{ flex: 1, fontSize: 12, padding: "4px 8px" }} value={opt} onChange={(e) => updateQuestion(idx, { options: q.options.map((o, i) => (i === oIdx ? e.target.value : o)) })} placeholder={`선택지 ${oIdx + 1}`} />
                        <button type="button" className="btn btn-sm" disabled={q.options.length <= 2} onClick={() => updateQuestion(idx, { options: q.options.filter((_, i) => i !== oIdx) })}>×</button>
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <button type="button" className="btn btn-sm" onClick={() => updateQuestion(idx, { options: [...(q.options || []), `선택지 ${(q.options || []).length + 1}`] })}>+ 선택지 추가</button>
                      {q.type === "MULTI" && (
                        <label style={{ fontSize: 11.5, color: "#475569", display: "inline-flex", alignItems: "center", gap: 4 }}>
                          최대 선택 수 (0=무제한):
                          <input type="number" min={0} max={20} className="input" style={{ width: 52, padding: "2px 6px", fontSize: 11.5 }} value={q.maxSelect || 0} onChange={(e) => updateQuestion(idx, { maxSelect: Number(e.target.value) || 0 })} />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {q.type === "SCALE" && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
                    <span>1점 라벨:</span>
                    <input className="input" style={{ width: 150, padding: "3px 7px", fontSize: 12 }} value={q.scaleMinLabel || ""} onChange={(e) => updateQuestion(idx, { scaleMinLabel: e.target.value })} />
                    <span>5점 라벨:</span>
                    <input className="input" style={{ width: 150, padding: "3px 7px", fontSize: 12 }} value={q.scaleMaxLabel || ""} onChange={(e) => updateQuestion(idx, { scaleMaxLabel: e.target.value })} />
                  </div>
                )}

                {q.type === "GRID" && (
                  <div className="grid-2" style={{ gap: 8 }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700 }}>행 항목 (평가 대상, 쉼표 구분)</span>
                      <input className="input" style={{ fontSize: 12 }} value={(q.gridRows || []).join(", ")} onChange={(e) => updateQuestion(idx, { gridRows: e.target.value.split(",").map((s) => s.trim()) })} placeholder="예: 운영 적절성, 시간 배분, 현장 도움도" />
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700 }}>열 척도 (선택지, 쉼표 구분)</span>
                      <input className="input" style={{ fontSize: 12 }} value={(q.gridCols || []).join(", ")} onChange={(e) => updateQuestion(idx, { gridCols: e.target.value.split(",").map((s) => s.trim()) })} placeholder="예: 매우 그렇다, 그렇다, 보통, 그렇지 않다" />
                    </div>
                  </div>
                )}
              </div>
            ))}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <button type="button" className="btn" onClick={() => setForm((p) => ({ ...p, questions: [...p.questions, makeBlankQuestion("SINGLE")] }))}>
                <Plus size={14} /> 문항 추가
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setPreviewOpen(true)}>
                  <Eye size={14} /> 미리보기
                </button>
                <button type="button" className="btn" onClick={() => onOpenChange(false)}>취소</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  <Save size={14} /> {saving ? "저장 중..." : form.id ? "수정 저장" : "설문 게시하기"}
                </button>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    <SurveyRespondModal
      open={previewOpen}
      onOpenChange={setPreviewOpen}
      serverUrl={serverUrl}
      user={user}
      survey={{ ...form, creatorName: user?.name || "작성자" }}
      previewMode
      onNotify={onNotify}
    />
    </>
  );
}
