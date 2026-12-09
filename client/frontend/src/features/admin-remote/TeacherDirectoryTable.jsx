import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, KeyRound, Pencil, Search, ShieldAlert, Trash2 } from "lucide-react";
import {
  effectiveTeacherType,
  getTeacherTypeMeta,
  hasRegularClasses,
  hasRole,
  isSubstituteExcluded,
} from "../../events/eventStore";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import { TeacherNameTrigger } from "../../components/ui/TeacherProfileModal";
import AppTooltip from "../../components/ui/AppTooltip";
import { renderItinerantBadge } from "./TeacherItinerantField";

// TeacherDirectoryTable은 등록된 교원 검색·필터링, 체크박스 선택·전체 일괄 삭제, 겸임/부전공 과목 표시, 수정·비번초기화·삭제를 담당합니다.
export default function TeacherDirectoryTable({
  user,
  filteredTeachers,
  searchQuery,
  setSearchQuery,
  typeFilter,
  setTypeFilter,
  systemAdmin,
  showSystemAdminSection,
  confirmTarget,
  setConfirmTarget,
  onStartEdit,
  onStartReplace,
  onDeleteTeacher,
  onBatchDeleteTeachers,
  onResetPassword,
}) {
  const [selectedIds, setSelectedIds] = useState([]);
  const isMaster = hasRole(user, "MASTER");

  const deletableVisibleIds = useMemo(
    () => (filteredTeachers || []).filter((t) => t.id !== user?.id).map((t) => t.id),
    [filteredTeachers, user?.id]
  );

  useEffect(() => {
    const valid = new Set(deletableVisibleIds);
    setSelectedIds((prev) => prev.filter((id) => valid.has(id)));
  }, [deletableVisibleIds]);

  const allSelected = deletableVisibleIds.length > 0 && deletableVisibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? [] : [...deletableVisibleIds]);
  };

  const toggleSelectOne = (tid) => {
    setSelectedIds((prev) => (prev.includes(tid) ? prev.filter((id) => id !== tid) : [...prev, tid]));
  };

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320 }}>
          <Search size={13} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "#64748b" }} />
          <input
            className="input"
            style={{ paddingLeft: 28, paddingTop: 5, paddingBottom: 5, fontSize: 12.5 }}
            placeholder="성명·주과목·겸임과목·담임·전용실 검색"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
          {isMaster && selectedIds.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => setConfirmTarget({ type: "batch-delete", ids: [...selectedIds] })}
            >
              <Trash2 size={12} /> 선택 삭제 ({selectedIds.length}명)
            </button>
          )}
          {[["ALL", "전체"], ["SUBJECT", "교과"], ["NON_SUBJECT", "비교과·특수"]].map(([val, lbl]) => (
            <button key={val} type="button" className={`btn btn-sm ${typeFilter === val ? "btn-primary" : ""}`} onClick={() => setTypeFilter(val)}>
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div style={{ maxHeight: 260, overflowY: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              {isMaster && (
                <th style={{ width: 34, textAlign: "center" }}>
                  <input
                    type="checkbox"
                    aria-label="전체 교직원 선택"
                    checked={allSelected}
                    disabled={deletableVisibleIds.length === 0}
                    onChange={toggleSelectAll}
                  />
                </th>
              )}
              <th>성명 (아이디)</th><th>구분 · 주과목 / 겸임</th><th>담임 / 전용실</th><th>수업 · 대타</th><th>전입일 · 순회</th><th>관리</th>
            </tr>
          </thead>
          <tbody>
            {filteredTeachers.map((t) => {
              const effType = effectiveTeacherType(t);
              const meta = getTeacherTypeMeta(effType);
              const clsOn = hasRegularClasses(t);
              const subEx = isSubstituteExcluded(t);
              const canDelete = isMaster && t.id !== user?.id;
              return (
                <tr key={t.id} style={t.inactive ? { opacity: 0.62, background: "#f8fafc" } : undefined}>
                  {isMaster && (
                    <td style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        aria-label={`${t.name} 선택`}
                        checked={selectedIds.includes(t.id)}
                        disabled={!canDelete}
                        onChange={() => toggleSelectOne(t.id)}
                      />
                    </td>
                  )}
                  <td>
                    <TeacherNameTrigger teacher={t} /> <span style={{ fontSize: 11.5, color: "#64748b" }}>({t.username})</span>
                    {t.inactive && (
                      <span className="badge badge-gray" style={{ marginLeft: 5, fontSize: 10.5 }}>
                        비활성 · {t.inactiveReason || "휴직/전출"}
                      </span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${effType === "SUBJECT" ? "badge-blue" : effType === "SPECIAL" ? "badge-amber" : "badge-gray"}`} style={{ marginRight: 5 }}>
                      {meta.shortLabel}
                    </span>
                    <b>{t.subject}</b>
                    {Array.isArray(t.subSubjects) && t.subSubjects.length > 0 && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                        {t.subSubjects.map((sub) => (
                          <span key={sub} className="badge badge-gray" style={{ fontSize: 10.5, padding: "1px 6px" }}>
                            겸임: {sub}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>{t.homeroomClass || "-"} / {t.defaultRoom || "학급교실"}</td>
                  <td>
                    <span className={`badge ${clsOn ? "badge-green" : "badge-gray"}`} style={{ marginRight: 4 }}>
                      {clsOn ? "수업있음" : "수업없음"}
                    </span>
                    {subEx && <span className="badge badge-red">대타제외</span>}
                  </td>
                  <td>{t.transferDate || "-"} · {renderItinerantBadge(t)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div style={{ display: "inline-flex", gap: 4, flexWrap: "nowrap", alignItems: "center" }}>
                    <button type="button" className="btn btn-sm" onClick={() => onStartEdit(t)}>
                      <Pencil size={12} /> 수정
                    </button>
                    {onStartReplace && !t.inactive && (
                      <AppTooltip content="휴직·전출 시 후임 교사로 시간표·담임·예정 감독을 원클릭 이관합니다">
                        <button type="button" className="btn btn-sm" onClick={() => onStartReplace(t)}>
                          <ArrowLeftRight size={12} /> 교체
                        </button>
                      </AppTooltip>
                    )}
                    {hasRole(user, "MASTER") && (
                      <AppTooltip content="비밀번호를 초기값(1234)으로 재설정합니다">
                        <button type="button" className="btn btn-sm" onClick={() => setConfirmTarget({ type: "reset-pw", id: t.id, name: t.name })}>
                          <KeyRound size={12} /> 비번초기화
                        </button>
                      </AppTooltip>
                    )}
                    {t.id !== user.id && hasRole(user, "MASTER") && (
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmTarget({ type: "delete", id: t.id, name: t.name })}>
                        <Trash2 size={12} /> 삭제
                      </button>
                    )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {showSystemAdminSection && systemAdmin && hasRole(user, "MASTER") && (
        <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, background: "#f8fafc", border: "1px dashed #cbd5e1", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ fontSize: 12.5, color: "#475569", display: "flex", alignItems: "center", gap: 6 }}>
            <ShieldAlert size={15} color="#3b5bdb" />
            <span>
              <b>시스템 전용 계정:</b> 최고관리자 (<code>{systemAdmin.username}</code>) — 교원 명렬표·시간표·결보강·시험감독 자동 배정에서 완전 분리됩니다.
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setConfirmTarget({ type: "reset-pw", id: systemAdmin.id, name: "최고관리자" })}>
            <KeyRound size={12} /> 시스템 계정 비번 초기화
          </button>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        onOpenChange={(open) => !open && setConfirmTarget(null)}
        danger={confirmTarget?.type === "delete" || confirmTarget?.type === "batch-delete"}
        title={
          confirmTarget?.type === "batch-delete"
            ? `선택한 교직원 ${confirmTarget?.ids?.length || 0}명 일괄 삭제`
            : confirmTarget?.type === "delete"
              ? "교사 계정 삭제 확인"
              : "비밀번호 초기화 확인"
        }
        description={
          confirmTarget?.type === "batch-delete"
            ? `선택한 ${confirmTarget?.ids?.length || 0}명의 교직원을 명렬표에서 일괄 삭제하시겠습니까?\n시스템 최고관리자 및 본인 계정은 자동 보호됩니다.`
            : confirmTarget?.type === "delete"
              ? `${confirmTarget?.name} 선생님을 교사 명렬표에서 삭제하시겠습니까?\n기존 시간표/시험감독 배정에 영향이 있을 수 있습니다.`
              : `${confirmTarget?.name} 계정의 비밀번호를 초기값(1234)으로 재설정하시겠습니까?\n기존 로그인 세션이 만료되며 다음 로그인 시 변경 안내가 표시됩니다.`
        }
        confirmLabel={
          confirmTarget?.type === "batch-delete"
            ? `${confirmTarget?.ids?.length || 0}명 일괄 삭제`
            : confirmTarget?.type === "delete"
              ? "삭제 실행"
              : "비밀번호 초기화"
        }
        onConfirm={async () => {
          const target = confirmTarget;
          setConfirmTarget(null);
          if (!target) return;
          if (target.type === "batch-delete") {
            await onBatchDeleteTeachers?.(target.ids);
            setSelectedIds([]);
          } else if (target.type === "delete") {
            await onDeleteTeacher(target.id, target.name);
          } else {
            await onResetPassword(target.id, target.name);
          }
        }}
      />
    </>
  );
}
