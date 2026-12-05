import React, { useEffect, useMemo, useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { AlertTriangle, Database, Download, MessageSquareText, RotateCcw, Sparkles, Trash2, Upload, UploadCloud, UserCog, Users } from "lucide-react";
import { apiFetch, getAuthToken, isFacultyTeacher, isSystemAdminAccount } from "../../events/eventStore";
import { downloadAuthenticatedFile } from "../../events/downloadHelper";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import TeacherManagerCard from "./TeacherManagerCard";
import RoleMatrixPanel from "./RoleMatrixPanel";
import BackupScheduleCard from "./BackupScheduleCard";
import UpdateChannelPanel from "./UpdateChannelPanel";
import DemoFeedbackAdminPanel from "./DemoFeedbackAdminPanel";
import NewYearRolloverModal from "./NewYearRolloverModal";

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
  const [confirmDeleteFiles, setConfirmDeleteFiles] = useState([]);
  const [selectedBackups, setSelectedBackups] = useState([]);
  const [confirmResetMode, setConfirmResetMode] = useState("");
  const [rolloverOpen, setRolloverOpen] = useState(false);
  const [uploadingBackup, setUploadingBackup] = useState(false);

  const deletableBackups = useMemo(() => backups.filter((b) => b !== "demo_golden.kbackup"), [backups]);
  const allDeletableSelected = deletableBackups.length > 0 && deletableBackups.every((b) => selectedBackups.includes(b));

  const loadBackups = async () => {
    try {
      const list = await apiFetch(serverUrl, "/api/system/backups", user.id);
      const safeList = list || [];
      setBackups(safeList);
      setSelectedBackups((prev) => prev.filter((name) => safeList.includes(name) && name !== "demo_golden.kbackup"));
    } catch {
      setBackups([]);
      setSelectedBackups([]);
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

  const handleDownloadBackup = (fileName) => {
    downloadAuthenticatedFile(
      serverUrl,
      `/api/system/backups/download?file=${encodeURIComponent(fileName)}`,
      fileName
    ).catch((err) => onNotify("백업 파일 PC 저장 실패", err.message, true));
  };

  const handleUploadBackupFile = async (file) => {
    if (!file || uploadingBackup) return;
    setUploadingBackup(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const token = getAuthToken();
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      else if (user?.id) headers["X-User-ID"] = user.id;
      const resp = await fetch(`${serverUrl}/api/system/backups/upload`, { method: "POST", headers, body: fd });
      const res = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(res.error || "백업 파일 업로드 실패");
      onNotify("백업 파일 업로드 완료", `${res.fileName} 검증 완료! 목록에서 [복원]을 눌러 적용할 수 있습니다.`);
      loadBackups();
    } catch (err) {
      onNotify("백업 파일 업로드 실패", err.message, true);
    } finally {
      setUploadingBackup(false);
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

  const handleDeleteBackups = async (fileNames) => {
    if (!Array.isArray(fileNames) || fileNames.length === 0) return;
    try {
      const res = await apiFetch(serverUrl, "/api/system/backups", user.id, {
        method: "DELETE",
        body: JSON.stringify({ fileNames }),
      });
      const cnt = Number(res?.deletedCount || fileNames.length);
      setConfirmDeleteFiles([]);
      setSelectedBackups((prev) => prev.filter((name) => !fileNames.includes(name)));
      onNotify("백업 파일 삭제 완료", cnt === 1 ? `${fileNames[0]} 백업 파일이 삭제되었습니다.` : `선택한 백업 파일 ${cnt}개가 일괄 삭제되었습니다.`);
      loadBackups();
    } catch (err) {
      onNotify("백업 삭제 실패", err.message, true);
    }
  };

  const toggleBackupSelect = (fileName) => {
    setSelectedBackups((prev) => (prev.includes(fileName) ? prev.filter((x) => x !== fileName) : [...prev, fileName]));
  };

  const toggleSelectAllBackups = () => {
    setSelectedBackups(allDeletableSelected ? [] : [...deletableBackups]);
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
        : confirmResetMode === "TIMETABLE_ONLY_RESET"
          ? "시간표·시수만 초기화 확인"
          : "신학기 데이터 초기화 확인";
  const resetDescription =
    confirmResetMode === "FULL_FACTORY_RESET"
      ? "최고관리자(admin) 계정(현재 비밀번호 유지)만 남기고 모든 교사, 시간표, 교내·교외 시험감독, 행사 데이터를 삭제합니다.\n실행 직전 backups/ 폴더에 AES-256 암호화 백업이 자동 생성되며 기존 로그인 세션은 종료됩니다."
      : confirmResetMode === "DEMO_SEED_RESET"
        ? "공개 체험 서버의 시간표·시험감독·행사·시수 데이터를 기본 시연 데이터 상태로 되돌립니다.\n실행 직전 암호화 백업이 자동 생성되며, 초기화 후 다시 로그인해 주세요."
        : confirmResetMode === "TIMETABLE_ONLY_RESET"
          ? "교사 명렬표, 학교 기본설정, 교내·교외 시험감독, 학사일정, 특별실 예약은 모두 유지하고 시간표·시수·결보강 데이터만 비웁니다.\n실행 직전 backups/ 폴더에 AES-256 암호화 백업이 자동 생성됩니다."
          : "교사 명렬표, 학교 기본설정, 교외 시험감독 공고·파견 이력은 유지하고, 시간표·시수·교내 시험감독·행사·특별실 예약만 비웁니다.\n실행 직전 backups/ 폴더에 AES-256 암호화 백업이 자동 생성됩니다.";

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
          {isPublicDemo && isSystemRoot && (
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
          enableDutyModule={Boolean(schoolConfig?.enableDutyModule)}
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
                <button type="button" className="btn btn-sm" onClick={() => setConfirmResetMode("TIMETABLE_ONLY_RESET")}>
                  1. 시간표·시수만 초기화 (교사·감독·행사 유지)
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setConfirmResetMode("ACADEMIC_TERM_RESET")}>
                  2. 신학기 초기화 (교사·교외감독 이력 유지 · 시간표/교내시험/행사 비우기)
                </button>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmResetMode("FULL_FACTORY_RESET")}>
                  3. 전체 초기 설정 복원 (최고관리자 계정만 남기고 모두 삭제)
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
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h3 style={{ margin: 0, fontSize: 15 }}>
                <Database size={15} style={{ verticalAlign: "middle" }} /> 원격 DB 암호화 백업 ({backups.length}개)
              </h3>
              {!demoRestricted && deletableBackups.length > 0 && (
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, color: "#475569", cursor: "pointer" }}>
                  <input type="checkbox" checked={allDeletableSelected} onChange={toggleSelectAllBackups} />
                  전체 선택 ({selectedBackups.length}/{deletableBackups.length})
                </label>
              )}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {!demoRestricted && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setRolloverOpen(true)}>
                  <Sparkles size={12} /> 새 학년도(1학기) 전환 마법사
                </button>
              )}
              {!demoRestricted && (
                <label className="btn btn-sm" style={{ cursor: uploadingBackup ? "wait" : "pointer" }}>
                  <Upload size={12} /> {uploadingBackup ? "업로드 중..." : "PC 백업 올리기 (.kbackup)"}
                  <input
                    type="file"
                    accept=".kbackup"
                    style={{ display: "none" }}
                    disabled={uploadingBackup}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadBackupFile(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              )}
              {!demoRestricted && selectedBackups.length > 0 && (
                <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmDeleteFiles(selectedBackups)}>
                  <Trash2 size={12} /> 선택 삭제 ({selectedBackups.length}개)
                </button>
              )}
              <button type="button" className="btn btn-sm btn-green" onClick={handleCreateBackup}>지금 암호화 백업 생성</button>
            </div>
          </div>
          {backups.length === 0 ? (
            <div style={{ fontSize: 13, color: "#64748b" }}>생성된 백업 파일이 아직 없습니다.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 360, overflowY: "auto" }}>
              {backups.map((b) => {
                const isGolden = b === "demo_golden.kbackup";
                const checked = selectedBackups.includes(b);
                return (
                  <div key={b} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "7px 10px", borderRadius: 8, background: checked ? "#fff5f5" : "#f8fafc", border: checked ? "1px solid #ffa8a8" : "1px solid #e2e8f0", fontSize: 12 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      {!demoRestricted && (
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isGolden}
                          title={isGolden ? "기준 스냅샷은 삭제할 수 없습니다" : `${b} 선택`}
                          onChange={() => toggleBackupSelect(b)}
                        />
                      )}
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{b}</span>
                      {isGolden && <span className="badge badge-blue">기준 스냅샷 (삭제 보호)</span>}
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      <button type="button" className="btn btn-sm" onClick={() => handleDownloadBackup(b)} title="이 암호화 백업 파일을 내 PC에 저장합니다">
                        <Download size={12} /> PC 저장
                      </button>
                      <button type="button" className="btn btn-sm" disabled={demoRestricted} onClick={() => setConfirmRestoreFile(b)}>
                        <RotateCcw size={12} /> 복원
                      </button>
                      {!isGolden && !demoRestricted && (
                        <button type="button" className="btn btn-sm btn-danger" aria-label={`${b} 삭제`} onClick={() => setConfirmDeleteFiles([b])}>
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
            isPublicDemo={isPublicDemo}
            onNotify={onNotify}
          />
        )}
      </Tabs.Content>

      {isPublicDemo && isSystemRoot && (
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
        open={confirmDeleteFiles.length > 0}
        onOpenChange={(open) => !open && setConfirmDeleteFiles([])}
        danger
        title={confirmDeleteFiles.length > 1 ? `암호화 백업 ${confirmDeleteFiles.length}개 일괄 삭제 확인` : "암호화 백업 파일 삭제 확인"}
        description={
          confirmDeleteFiles.length > 1
            ? `선택한 백업 파일 ${confirmDeleteFiles.length}개를 영구 삭제하시겠습니까?\n(현재 운영 중인 DB 데이터와 데모 기준 스냅샷은 안전하게 유지됩니다.)`
            : `선택한 백업 파일(${confirmDeleteFiles[0]})을 영구 삭제하시겠습니까?\n삭제한 백업 파일은 되돌릴 수 없습니다.`
        }
        confirmLabel={confirmDeleteFiles.length > 1 ? `${confirmDeleteFiles.length}개 영구 삭제` : "영구 삭제"}
        onConfirm={() => handleDeleteBackups(confirmDeleteFiles)}
      />

      <NewYearRolloverModal
        open={rolloverOpen}
        onOpenChange={setRolloverOpen}
        serverUrl={serverUrl}
        user={user}
        schoolConfig={schoolConfig}
        onCompleted={() => {
          loadBackups();
          onRefresh?.();
        }}
        onNotify={onNotify}
      />
    </Tabs.Root>
  );
}
