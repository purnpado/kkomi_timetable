import React, { useEffect, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { AlertTriangle, Database, MessageSquareText, RotateCcw, Trash2, UploadCloud, UserCog, Users } from "lucide-react";
import { apiFetch, isFacultyTeacher, isSystemAdminAccount } from "../../events/eventStore";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import TeacherManagerCard from "./TeacherManagerCard";
import RoleMatrixPanel from "./RoleMatrixPanel";
import BackupScheduleCard from "./BackupScheduleCard";
import UpdateChannelPanel from "./UpdateChannelPanel";
import DemoFeedbackAdminPanel from "./DemoFeedbackAdminPanel";

// AdminRemoteView는 최고관리자(MASTER)의 교사 관리, RBAC 권한 매트릭스·인계,
// 전체 시스템 초기화, 원격 DB 암호화 백업·복원 및 Gitea/GitHub 자동 업데이트 채널 관리를 담당합니다.
export default function AdminRemoteView({ serverUrl, serverVersion = "", user, teachers, schoolConfig, onRefresh, onResetComplete, onNotify }) {
  const [adminTab, setAdminTab] = useState("teachers");
  const facultyTeachers = useMemo(() => (teachers || []).filter(isFacultyTeacher), [teachers]);
  const systemAdmin = useMemo(() => (teachers || []).find(isSystemAdminAccount), [teachers]);
  const roleTargets = useMemo(() => (systemAdmin ? [...facultyTeachers, systemAdmin] : facultyTeachers), [facultyTeachers, systemAdmin]);
  const [backups, setBackups] = useState([]);
  const [isPublicDemo, setIsPublicDemo] = useState(false);
  const isSystemRoot = isSystemAdminAccount(user);
  const demoRestricted = isPublicDemo && !isSystemRoot;
  const [confirmRestoreFile, setConfirmRestoreFile] = useState("");
  const [confirmDeleteFile, setConfirmDeleteFile] = useState("");
  const [confirmResetMode, setConfirmResetMode] = useState("");

  const loadBackups = async () => {
    try {
      const list = await apiFetch(serverUrl, "/api/system/backups", user.id);
      setBackups(list || []);
    } catch {
      setBackups([]);
    }
  };

  useEffect(() => {
    loadBackups();
    apiFetch(serverUrl, "/api/health", user.id)
      .then((h) => setIsPublicDemo(Boolean(h?.publicDemo)))
      .catch(() => setIsPublicDemo(false));
  }, [user?.id, serverUrl]);

  const handleCreateBackup = async () => {
    try {
      const res = await apiFetch(serverUrl, "/api/system/backups", user.id, { method: "POST" });
      onNotify("암호화 백업 완료", `백업 파일 생성: ${res.backupFile}`);
      loadBackups();
    } catch (err) {
      onNotify("백업 실패", err.message, true);
    }
  };

  const handleRestoreBackup = async (fileName) => {
    try {
      const res = await apiFetch(serverUrl, "/api/system/backups/restore", user.id, {
        method: "POST",
        body: JSON.stringify({ fileName }),
      });
      setConfirmRestoreFile("");
      onNotify("암호화 백업 복원 완료", `${res.fileName}에서 ${res.restoredCount}건이 복원되었습니다. 보안을 위해 다시 로그인해 주세요.`, true);
      if (onResetComplete) onResetComplete();
    } catch (err) {
      onNotify("백업 복원 실패", err.message, true);
    }
  };

  const handleDeleteBackup = async (fileName) => {
    try {
      await apiFetch(serverUrl, `/api/system/backups?fileName=${encodeURIComponent(fileName)}`, user.id, {
        method: "DELETE",
      });
      setConfirmDeleteFile("");
      onNotify("백업 파일 삭제 완료", `${fileName} 백업 파일이 삭제되었습니다.`);
      loadBackups();
    } catch (err) {
      onNotify("백업 삭제 실패", err.message, true);
    }
  };

  const handleSystemReset = async (mode) => {
    try {
      const res = await apiFetch(serverUrl, "/api/system/reset", user.id, {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
      setConfirmResetMode("");
      loadBackups();
      onNotify("시스템 초기화 완료", `초기화 전 자동 백업이 저장되었습니다 (${res.backupFile || "완료"}).`, true);
      if ((mode === "FULL_FACTORY_RESET" || mode === "DEMO_SEED_RESET") && onResetComplete) {
        onResetComplete();
      } else {
        onRefresh();
      }
    } catch (err) {
      onNotify("초기화 실패", err.message, true);
    }
  };

  const resetTitle =
    confirmResetMode === "FULL_FACTORY_RESET"
      ? "전체 초기 설정 복원 확인"
      : confirmResetMode === "DEMO_SEED_RESET"
        ? "체험 데이터 초기화 확인"
        : "신학기 데이터 초기화 확인";
  const resetDescription =
    confirmResetMode === "FULL_FACTORY_RESET"
      ? "최고관리자(admin) 계정만 남기고 모든 교사, 시간표, 시험감독, 행사 데이터를 삭제합니다.\n실행 직전 backups/ 폴더에 AES-256 암호화 백업이 자동 생성되며 기존 로그인 세션은 종료됩니다."
      : confirmResetMode === "DEMO_SEED_RESET"
        ? "공개 체험 서버의 시간표·시험감독·행사·시수 데이터를 기본 시연 데이터 상태로 되돌립니다.\n실행 직전 암호화 백업이 자동 생성되며, 초기화 후 다시 로그인해 주세요."
        : "교사 명렬표 및 학교 기본설정은 유지하고, 시간표·시수·시험감독·행사 데이터만 비웁니다.\n실행 직전 backups/ 폴더에 AES-256 암호화 백업이 자동 생성됩니다.";

  return (
    <Tabs.Root value={adminTab} onValueChange={setAdminTab} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>시스템 · 교사 · 권한 · 백업 제어</h2>
          <span className="badge badge-blue" style={{ fontVariantNumeric: "tabular-nums" }}>교원 {facultyTeachers.length}명</span>
          <span className="badge badge-gray" style={{ fontVariantNumeric: "tabular-nums" }}>암호화 백업 {backups.length}개</span>
        </div>
        <Tabs.List className="radix-tabs-list" aria-label="시스템 관리 영역">
          <Tabs.Trigger value="teachers" className="radix-tabs-trigger"><Users size={14} /> 교사 명렬표</Tabs.Trigger>
          <Tabs.Trigger value="roles" className="radix-tabs-trigger"><UserCog size={14} /> 권한 매트릭스·인계</Tabs.Trigger>
          <Tabs.Trigger value="backup" className="radix-tabs-trigger"><Database size={14} /> 백업·초기화</Tabs.Trigger>
          <Tabs.Trigger value="update" className="radix-tabs-trigger"><UploadCloud size={14} /> 업데이트·배포</Tabs.Trigger>
          {isSystemRoot && (
            <Tabs.Trigger value="feedback" className="radix-tabs-trigger"><MessageSquareText size={14} /> 체험 피드백함</Tabs.Trigger>
          )}
        </Tabs.List>
      </div>

      <Tabs.Content value="teachers">
        <TeacherManagerCard
          serverUrl={serverUrl}
          user={user}
          teachers={teachers}
          defaultSchoolLevel={schoolConfig?.schoolLevel || "HIGH"}
          onRefresh={onRefresh}
          onNotify={onNotify}
          showSystemAdminSection
        />
      </Tabs.Content>

      <Tabs.Content value="roles">
        <RoleMatrixPanel
          serverUrl={serverUrl}
          user={user}
          facultyTeachers={facultyTeachers}
          systemAdmin={systemAdmin}
          roleTargets={roleTargets}
          onRefresh={onRefresh}
          onNotify={onNotify}
        />
      </Tabs.Content>

      <Tabs.Content value="backup" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="card" style={{ borderColor: "#ffa8a8", background: "#fff8f8" }}>
          <h3 style={{ margin: "0 0 8px", fontSize: 15, color: "#c92a2a" }}>
            <AlertTriangle size={16} style={{ verticalAlign: "middle" }} /> 시스템 데이터 초기화 (자동 암호화 백업 후 실행)
          </h3>
          <div style={{ fontSize: 12.5, color: "#475569", marginBottom: 12 }}>
            모든 초기화 작업은 실행 직전 <code>backups/</code> 폴더에 AES-256 암호화 백업본을 자동 생성한 뒤 안전하게 실행됩니다.
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            {demoRestricted ? (
              <>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setConfirmResetMode("DEMO_SEED_RESET")}>
                  <RotateCcw size={13} /> 체험 데이터 초기화 (기본 시연 상태로 복원)
                </button>
                <span className="badge badge-amber">학교 최고관리자 체험 모드 · 전체 초기화·백업복원·서버 업데이트는 시스템 admin 전용</span>
              </>
            ) : (
              <>
                {isPublicDemo && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setConfirmResetMode("DEMO_SEED_RESET")}>
                    <RotateCcw size={13} /> 체험 데이터 초기화 (기준 스냅샷 복원)
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => setConfirmResetMode("ACADEMIC_TERM_RESET")}>
                  1. 신학기 초기화 (교사 명렬표 유지 · 시간표/시험/행사 비우기)
                </button>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmResetMode("FULL_FACTORY_RESET")}>
                  2. 전체 초기 설정 복원 (최고관리자 계정만 남기고 모두 삭제)
                </button>
              </>
            )}
          </div>
        </div>

        {!demoRestricted && (
          <BackupScheduleCard
            serverUrl={serverUrl}
            user={user}
            onSaved={loadBackups}
            onNotify={onNotify}
          />
        )}

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>
              <Database size={15} style={{ verticalAlign: "middle" }} /> 원격 DB 암호화 백업
            </h3>
            <button type="button" className="btn btn-sm btn-green" onClick={handleCreateBackup}>지금 암호화 백업 생성</button>
          </div>
          {backups.length === 0 ? (
            <div style={{ fontSize: 13, color: "#64748b" }}>생성된 백업 파일이 아직 없습니다.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {backups.slice(0, 15).map((b) => {
                const isGolden = b === "demo_golden.kbackup";
                return (
                  <div key={b} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", fontSize: 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{b}</span>
                      {isGolden && <span className="badge badge-blue">기준 스냅샷</span>}
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      <button type="button" className="btn btn-sm" disabled={demoRestricted} onClick={() => setConfirmRestoreFile(b)}>
                        <RotateCcw size={12} /> 복원
                      </button>
                      {!isGolden && !demoRestricted && (
                        <button type="button" className="btn btn-sm btn-danger" aria-label={`${b} 삭제`} onClick={() => setConfirmDeleteFile(b)}>
                          <Trash2 size={12} /> 삭제
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Tabs.Content>

      <Tabs.Content value="update">
        {demoRestricted ? (
          <div className="card" style={{ borderColor: "#fde68a", background: "#fffbeb", fontSize: 13, color: "#92400e" }}>
            <b>시스템 절대관리자 전용 영역입니다.</b><br />
            공개 체험 서버의 업데이트 채널·토큰 설정 및 서버 원격 업데이트는 시스템 절대관리자 계정으로 로그인했을 때만 실행할 수 있습니다.
          </div>
        ) : (
          <UpdateChannelPanel
            serverUrl={serverUrl}
            serverVersion={serverVersion}
            user={user}
            onNotify={onNotify}
          />
        )}
      </Tabs.Content>

      {isSystemRoot && (
        <Tabs.Content value="feedback">
          <DemoFeedbackAdminPanel serverUrl={serverUrl} user={user} onNotify={onNotify} />
        </Tabs.Content>
      )}

      <ConfirmDialog
        open={Boolean(confirmResetMode)}
        onOpenChange={(open) => !open && setConfirmResetMode("")}
        danger
        title={resetTitle}
        description={resetDescription}
        confirmLabel="예, 초기화 실행"
        onConfirm={() => handleSystemReset(confirmResetMode)}
      />

      <ConfirmDialog
        open={Boolean(confirmRestoreFile)}
        onOpenChange={(open) => !open && setConfirmRestoreFile("")}
        danger
        title="암호화 백업 복원 확인"
        description={`선택한 백업 파일(${confirmRestoreFile})로 전체 데이터를 복원하시겠습니까?\n복원 직후 보안을 위해 모든 사용자의 로그인 세션이 종료됩니다.`}
        confirmLabel="복원 실행"
        onConfirm={() => handleRestoreBackup(confirmRestoreFile)}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteFile)}
        onOpenChange={(open) => !open && setConfirmDeleteFile("")}
        danger
        title="암호화 백업 파일 삭제 확인"
        description={`선택한 백업 파일(${confirmDeleteFile})을 영구 삭제하시겠습니까?\n삭제한 백업 파일은 되돌릴 수 없습니다.`}
        confirmLabel="영구 삭제"
        onConfirm={() => handleDeleteBackup(confirmDeleteFile)}
      />
    </Tabs.Root>
  );
}
