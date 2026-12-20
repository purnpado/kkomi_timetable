package api

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/eventbus"
	"kkomi-timetable/server/internal/modules/auth"
	"kkomi-timetable/server/internal/modules/duty"
	"kkomi-timetable/server/internal/modules/event_calendar"
	"kkomi-timetable/server/internal/modules/external_exam"
	"kkomi-timetable/server/internal/modules/internal_exam"
	"kkomi-timetable/server/internal/modules/neis"
	"kkomi-timetable/server/internal/modules/room_booking"
	"kkomi-timetable/server/internal/modules/stats"
	"kkomi-timetable/server/internal/modules/survey"
	"kkomi-timetable/server/internal/modules/timetable"
	"kkomi-timetable/server/internal/ws"
)

// serverBootID는 서버 프로세스 기동 시마다 생성되는 고유 ID로, 빠른 재시작이나 동일 버전 재적용 시 재기동 완료 판별에 사용합니다.
var serverBootID = fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano())

// ServerApp은 모든 도메인 모듈과 실시간 허브를 하나로 묶는 서버 애플리케이션 컨테이너입니다.
type ServerApp struct {
	Store        *database.Store
	Bus          *eventbus.Bus
	Hub          *ws.Hub
	Auth         *auth.Service
	sessionAuth  *auth.Service
	draftApp     *ServerApp
	Timetable    *timetable.Service
	InternalExam *internal_exam.Service
	ExternalExam *external_exam.Service
	Calendar     *event_calendar.Service
	RoomBooking  *room_booking.Service
	Duty         *duty.Service
	Neis         *neis.Service
	Stats        *stats.Service
	Survey       *survey.Service
	OnShutdown   func()
	loginLimiter *loginRateLimiter
}

// NewServerApp은 모든 도메인 모듈을 초기화하고 이벤트 버스·WebSocket 토큰 검증을 연결합니다.
func NewServerApp(store *database.Store, onShutdown func()) *ServerApp {
	bus := eventbus.New()
	hub := ws.NewHub()
	authSvc := auth.NewService(store, bus)

	authSvc.OnRevokeToken = hub.DisconnectToken
	authSvc.OnRevokeTeacher = hub.DisconnectTeacher
	authSvc.OnRevokeAll = hub.DisconnectAll

	hub.TokenVerifier = func(token string) (string, bool) {
		t, err := authSvc.VerifySessionToken(token)
		if err != nil || t == nil {
			return "", false
		}
		if mustEnforcePasswordChange(t) {
			return "", false
		}
		return t.ID, true
	}

	// 모든 도메인 이벤트를 감사 로그에 저장하고 실시간 WebSocket 클라이언트로 브로드캐스트
	bus.SubscribeAll(func(evt protocol.DomainEvent) {
		if err := store.AppendAuditLog(evt); err != nil {
			log.Printf("[경고] 도메인 이벤트 감사 로그 저장 실패 (type=%s, actor=%s): %v", evt.Type, evt.ActorName, err)
		}
		hub.BroadcastEvent(evt)
	})

	app := &ServerApp{
		Store:        store,
		Bus:          bus,
		Hub:          hub,
		Auth:         authSvc,
		Timetable:    timetable.NewService(store, bus),
		InternalExam: internal_exam.NewService(store, bus),
		ExternalExam: external_exam.NewService(store, bus),
		Calendar:     event_calendar.NewService(store, bus),
		RoomBooking:  room_booking.NewService(store, bus),
		Duty:         duty.NewService(store, bus),
		Neis:         neis.NewService(),
		Stats:        stats.NewService(store),
		Survey:       survey.NewService(store, bus),
		OnShutdown:   onShutdown,
		loginLimiter: newLoginRateLimiter(),
	}
	app.Stats.HoldSource = app.Timetable.RequestHoldIndex // 기간 통계도 원장과 같은 반영 보류 기준(overlay_hold_report.go)
	app.InternalExam.StartScheduler()
	app.draftApp = newDraftServerApp(app)
	return app
}

// Handler는 HTTP REST API, WebSocket, 정적 UI 서빙이 통합된 http.Handler를 반환합니다.
func (a *ServerApp) Handler(webFS fs.FS) http.Handler {
	mux := http.NewServeMux()

	// 실시간 WebSocket 및 헬스체크
	mux.HandleFunc("/ws", a.Hub.ServeWS)
	mux.HandleFunc("/api/health", a.handleHealth)

	// 인증 및 교사/권한 관리
	mux.HandleFunc("/api/auth/directory", a.handleAuthDirectory)
	mux.HandleFunc("/api/auth/login", a.handleLogin)
	mux.HandleFunc("/api/auth/me", a.handleAuthMe)
	mux.HandleFunc("/api/auth/logout", a.handleLogout)
	mux.HandleFunc("/api/auth/change-password", a.handleChangePassword)
	mux.HandleFunc("/api/auth/reset-password", a.handleResetPassword)
	mux.HandleFunc("/api/teachers", a.handleTeachers)
	mux.HandleFunc("/api/teachers/batch", a.handleTeachersBatch)
	mux.HandleFunc("/api/teachers/import-xlsx", a.handleImportTeachersXLSX)
	mux.HandleFunc("/api/teachers/roles", a.handleUpdateRoles)
	mux.HandleFunc("/api/teachers/handover", a.handleRoleHandover)
	mux.HandleFunc("/api/teachers/replace", a.handleTeacherReplace)
	mux.HandleFunc("/api/teachers/move-room", a.handleTeacherMoveRoom)
	mux.HandleFunc("/api/teachers/lesson-notices", a.handleTeacherLessonNotices)

	// 대시보드 및 검색(Ctrl+K)
	mux.HandleFunc("/api/dashboard", a.handleDashboard)
	mux.HandleFunc("/api/events/recent", a.handleRecentEvents)

	// 정규·일일 시간표, 시수표·교과교실 설정, 기초 시간표 작성 및 결보강 승인
	mux.HandleFunc("/api/timetable/config", a.handleSchoolConfig)
	mux.HandleFunc("/api/timetable/loads", a.handleTeachingLoads)
	mux.HandleFunc("/api/timetable/import-loads-xlsx", a.handleImportTeachingLoadsXLSX)
	mux.HandleFunc("/api/timetable/cells", a.handleTimetableCells)
	mux.HandleFunc("/api/timetable/cross-week-candidates", a.handleCrossWeekCandidates)
	mux.HandleFunc("/api/timetable/makeup-replace-candidates", a.handleMakeupReplaceCandidates)
	mux.HandleFunc("/api/timetable/makeup-replace-recheck", a.handleMakeupReplaceRecheck)
	mux.HandleFunc("/api/timetable/auto-trip-reviews", a.handleAutoTripReviews)
	mux.HandleFunc("/api/timetable/auto-trip-reviews/cancel", a.handleAutoTripCancel)
	mux.HandleFunc("/api/timetable/auto-trip-withdrawals", a.handleAutoTripWithdrawals)
	mux.HandleFunc("/api/timetable/auto-trip-withdrawals/reissue", a.handleAutoTripReissue)
	mux.HandleFunc("/api/timetable/requests/makeup-not-held", a.handleMakeupNotHeld)
	mux.HandleFunc("/api/timetable/requests/makeup-source-lesson", a.handleMakeupSourceLesson) // 미실시 보강 원수업 실시 확인
	mux.HandleFunc("/api/timetable/requests/makeup-cancel", a.handleMakeupCancel)
	mux.HandleFunc("/api/timetable/absence-plan", a.handleAbsencePlan)
	mux.HandleFunc("/api/timetable/absence-apply", a.handleAbsenceApply)
	mux.HandleFunc("/api/timetable/auto-generate", a.handleAutoGenerateBaseTimetable)
	mux.HandleFunc("/api/timetable/clear-cells", a.handleClearBaseTimetableCells)
	mux.HandleFunc("/api/timetable/sync-loads-from-cells", a.handleSyncLoadsFromCells)
	mux.HandleFunc("/api/timetable/import-xlsx", a.handleImportTimetableXLSX)
	mux.HandleFunc("/api/timetable/import-curriculum", a.handleImportCurriculumFile)
	mux.HandleFunc("/api/timetable/evaluate", a.handleEvaluateMove)
	mux.HandleFunc("/api/timetable/explore-swaps", a.handleExploreSwaps)
	mux.HandleFunc("/api/timetable/requests", a.handleTimetableRequests)
	mux.HandleFunc("/api/timetable/requests/agree", a.handleAgreeTimetableRequest)
	mux.HandleFunc("/api/timetable/requests/credit", a.handleSubstitutionCredit)
	mux.HandleFunc("/api/timetable/requests/credit/policy", a.handleSubstitutionCreditPolicy)
	mux.HandleFunc("/api/timetable/commit", a.handleCommitTimetableRequest)
	mux.HandleFunc("/api/timetable/neis", a.handleNEISHelper)
	mux.HandleFunc("/api/timetable/creative-activities", a.handleCreativeActivities)
	mux.HandleFunc("/api/timetable/workflow", a.handleTimetableWorkflow)
	mux.HandleFunc("/api/timetable/workflow/phase", a.handleTimetableWorkflowPhase)
	mux.HandleFunc("/api/timetable/dept-submissions", a.handleDeptSubmissions)
	mux.HandleFunc("/api/timetable/dept-submissions/review", a.handleReviewDeptSubmission)
	mux.HandleFunc("/api/timetable/feedbacks", a.handleDraftFeedbacks)
	mux.HandleFunc("/api/timetable/feedbacks/resolve", a.handleResolveDraftFeedback)
	mux.HandleFunc("/api/timetable/ledger", a.handleSemesterLedger)
	mux.HandleFunc("/api/timetable/ledger/config", a.handleSemesterLedgerConfig)
	mux.HandleFunc("/api/timetable/ledger/debt", a.handleSemesterLedgerDebt)
	mux.HandleFunc("/api/timetable/ledger/source-not-held-policy", a.handleSourceNotHeldPolicy) // 원수업 미실시 원장 반영 방식
	mux.HandleFunc("/api/timetable/constraints", a.handleTimetableConstraints)
	mux.HandleFunc("/api/timetable/constraints/batch", a.handleTimetableConstraintsBatch)
	mux.HandleFunc("/api/timetable/scenarios", a.handleTimetableScenarios)
	mux.HandleFunc("/api/timetable/scenarios/apply", a.handleApplyTimetableScenario)
	mux.HandleFunc("/api/timetable/history", a.handleTimetableHistory)
	mux.HandleFunc("/api/timetable/undo", a.handleTimetableUndo)
	mux.HandleFunc("/api/timetable/redo", a.handleTimetableRedo)

	// 교내 지필고사 시험감독 (봉인/당일 발표/긴급 대타)
	mux.HandleFunc("/api/internal-exam/slots", a.handleInternalExamSlots)
	mux.HandleFunc("/api/internal-exam/generate", a.handleGenerateInternalExam)
	mux.HandleFunc("/api/internal-exam/reset", a.handleResetInternalExam)
	mux.HandleFunc("/api/internal-exam/unseal", a.handleUnsealInternalExam)
	mux.HandleFunc("/api/internal-exam/substitute/recommend", a.handleRecommendSubstitute)
	mux.HandleFunc("/api/internal-exam/substitute/apply", a.handleApplySubstitute)
	mux.HandleFunc("/api/internal-exam/swap", a.handleSwapInternalExamSlots)
	mux.HandleFunc("/api/internal-exam/personal", a.handlePersonalInternalExam)
	mux.HandleFunc("/api/internal-exam/teacher-policy", a.handleInternalExamTeacherPolicy)
	mux.HandleFunc("/api/internal-exam/import-specs-xlsx", a.handleImportInternalExamSpecsXLSX)

	// 외부 시험감독 (수능·모평·검정고시 다단계 차출)
	mux.HandleFunc("/api/external-exam/config", a.handleExternalExamConfig)
	mux.HandleFunc("/api/external-exam/notices", a.handleExternalExamNotices)
	mux.HandleFunc("/api/external-exam/volunteer", a.handleExternalExamVolunteer)
	mux.HandleFunc("/api/external-exam/rules", a.handleExternalExamRules)
	mux.HandleFunc("/api/external-exam/candidates", a.handleExternalExamCandidates)
	mux.HandleFunc("/api/external-exam/confirm", a.handleExternalExamConfirm)

	// 주중·월중 행사 취합 및 시종시간 연동
	mux.HandleFunc("/api/calendar/events", a.handleCalendarEvents)
	mux.HandleFunc("/api/calendar/commit", a.handleCommitCalendarEvent)
	mux.HandleFunc("/api/calendar/bells", a.handleBellSchedule)
	mux.HandleFunc("/api/calendar/conflicts", a.handleCalendarConflicts)
	mux.HandleFunc("/api/calendar/bell-presets", a.handleCalendarBellPresets)
	mux.HandleFunc("/api/calendar/import-xlsx", a.handleImportCalendarXLSX)
	mux.HandleFunc("/api/calendar/parse-hwpx", a.handleParseCalendarHWPX)
	mux.HandleFunc("/api/calendar/parse-activity-xlsx", a.handleParseActivityPlanXLSX)
	mux.HandleFunc("/api/calendar/import-batch", a.handleImportCalendarBatch)
	mux.HandleFunc("/api/calendar/events/clear", a.handleClearCalendarEvents)

	// 특별실 통합 예약 (시간표·행사·시험감독 4중 연동 충돌 차단)
	mux.HandleFunc("/api/rooms/grid", a.handleRoomGrid)
	mux.HandleFunc("/api/rooms/bookings", a.handleRoomBookings)
	mux.HandleFunc("/api/rooms/bookings/review", a.handleReviewRoomBooking)

	// 생활·안전지도 (급식지도·등하교 정문지도 선택형 모듈)
	mux.HandleFunc("/api/duty/config", a.handleDutyConfig)
	mux.HandleFunc("/api/duty/config/reset", a.handleDutyConfigReset)
	mux.HandleFunc("/api/duty/assignments", a.handleDutyAssignments)
	mux.HandleFunc("/api/duty/auto-assign", a.handleDutyAutoAssign)
	mux.HandleFunc("/api/duty/swaps", a.handleDutySwaps)
	mux.HandleFunc("/api/duty/swaps/resolve", a.handleDutySwapResolve)
	mux.HandleFunc("/api/duty/my-alerts", a.handleDutyMyAlerts)
	mux.HandleFunc("/api/duty/export", a.handleDutyExport)

	// 나이스(NEIS) 교육정보 개방 포털 연동 (학교 검색 · 오늘/내일 급식)
	mux.HandleFunc("/api/neis/schools", a.handleNeisSchools)
	mux.HandleFunc("/api/neis/meals", a.handleNeisMeals)

	// 교직원 설문조사 · 통계 폼빌더
	mux.HandleFunc("/api/surveys", a.handleSurveys)
	mux.HandleFunc("/api/surveys/status", a.handleSurveyStatus)
	mux.HandleFunc("/api/surveys/respond", a.handleSurveyRespond)
	mux.HandleFunc("/api/surveys/stats", a.handleSurveyStats)
	mux.HandleFunc("/api/surveys/export-xlsx", a.handleSurveyExportXLSX)
	mux.HandleFunc("/api/surveys/assets", a.handleSurveyAssets)
	mux.HandleFunc("/api/surveys/assets/", a.handleSurveyAssets)
	mux.HandleFunc("/api/surveys/public", a.handleSurveyPublic)
	mux.HandleFunc("/api/surveys/public/respond", a.handleSurveyPublicRespond)

	// 교실 학생용 공개 보드 (전자칠판·태블릿·스마트폰 무로그인 읽기전용) & 담임 한 줄 알림장
	mux.HandleFunc("/api/public/classroom", a.handlePublicClassroomBoard)
	mux.HandleFunc("/api/classroom/notice", a.handleClassroomNotice)
	mux.HandleFunc("/api/classroom/notice-items", a.handleHomeroomNoticeItems)

	// 다음 학년도 준비실 (병행 작업 공간)
	mux.HandleFunc("/api/workspace/draft", a.handleDraftWorkspace)
	mux.HandleFunc("/api/workspace/draft/create", a.handleCreateDraftWorkspace)
	mux.HandleFunc("/api/workspace/draft/promote", a.handlePromoteDraftWorkspace)
	mux.HandleFunc("/api/workspace/draft/discard", a.handleDiscardDraftWorkspace)

	// 문서 출력(.hwpx / .xlsx / 고대비 인쇄 HTML), 월별/학기별 통합 정산 및 원격 서버 관리
	mux.HandleFunc("/api/stats/summary", a.handleStatsSummary)
	mux.HandleFunc("/api/export/hwpx", a.handleExportHWPX)
	mux.HandleFunc("/api/export/xlsx", a.handleExportXLSX)
	mux.HandleFunc("/api/export/print", a.handleExportPrint)
	mux.HandleFunc("/api/system/backups", a.handleSystemBackups)
	mux.HandleFunc("/api/system/backups/download", a.handleDownloadBackup)
	mux.HandleFunc("/api/system/backups/upload", a.handleUploadBackup)
	mux.HandleFunc("/api/system/backups/restore", a.handleRestoreBackup)
	mux.HandleFunc("/api/system/backup-schedule", a.handleBackupSchedule)
	mux.HandleFunc("/api/system/reset", a.handleSystemReset)
	mux.HandleFunc("/api/system/client-patch", a.handleClientPatch)
	mux.HandleFunc("/api/system/client-patch/meta", a.handleClientPatchMeta)
	mux.HandleFunc("/api/system/server-update", a.handleServerSelfUpdate)
	mux.HandleFunc("/api/system/update-config", a.handleUpdateConfig)
	mux.HandleFunc("/api/system/release-check", a.handleReleaseCheck)
	mux.HandleFunc("/api/system/release-update", a.handleReleaseUpdate)
	mux.HandleFunc("/api/system/github-release", a.handleGitHubRelease)
	mux.HandleFunc("/api/system/github-update", a.handleGitHubUpdate)
	mux.HandleFunc("/api/demo-feedback", a.handleDemoFeedback)
	mux.HandleFunc("/api/demo-feedback/config", a.handleDemoFeedbackConfig)
	mux.HandleFunc("/api/demo-feedback/telegram-test", a.handleDemoFeedbackTelegramTest)

	if webFS != nil {
		fileServer := http.FileServer(http.FS(webFS))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeError(w, http.StatusNotFound, "존재하지 않는 API 경로입니다")
				return
			}
			// 업데이트 직후 브라우저가 구버전 index.html을 캐시해 청크 404(빈 화면)가 발생하지 않도록 방지
			if r.URL.Path == "/" || strings.HasSuffix(r.URL.Path, ".html") {
				w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
				w.Header().Set("Pragma", "no-cache")
				w.Header().Set("Expires", "0")
			} else if strings.HasPrefix(r.URL.Path, "/assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			fileServer.ServeHTTP(w, r)
		})
	}

	var root http.Handler = mux
	if a.draftApp != nil {
		draftMux := a.draftApp.Handler(nil)
		root = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if isDraftWorkspaceRequest(r) && isDraftRoutablePath(r.URL.Path) {
				if !a.Store.GetDraftMeta().Active {
					writeError(w, http.StatusConflict, "활성화된 다음 학년도 준비실이 없습니다. 운영 모드로 돌아가 주세요")
					return
				}
				actor := a.currentActor(r)
				if actor == nil {
					writeError(w, http.StatusUnauthorized, "로그인이 필요합니다")
					return
				}
				if !hasDraftWorkspaceRole(actor) {
					writeError(w, http.StatusForbidden, "다음 학년도 준비실은 담당 관리자만 접근할 수 있습니다")
					return
				}
				draftMux.ServeHTTP(w, r)
				return
			}
			mux.ServeHTTP(w, r)
		})
	}

	return withCORS(root)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Teacher-ID, X-Workspace")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		if protocol.IsPublicDemoMode() {
			origin := strings.TrimSpace(r.Header.Get("Origin"))
			w.Header().Add("Vary", "Origin")
			if protocol.IsAllowedDemoOrigin(origin) {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			} else if r.Method == http.MethodOptions && origin != "" {
				w.WriteHeader(http.StatusForbidden)
				return
			}
		} else {
			w.Header().Set("Access-Control-Allow-Origin", "*")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func extractBearerToken(r *http.Request) string {
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authHeader) > 7 && strings.EqualFold(authHeader[:7], "Bearer ") {
		return strings.TrimSpace(authHeader[7:])
	}
	return strings.TrimSpace(r.URL.Query().Get("token"))
}

// currentActor는 반드시 서명된 세션 토큰을 검증하여 인증된 교사를 반환합니다.
func (a *ServerApp) currentActor(r *http.Request) *protocol.Teacher {
	tok := extractBearerToken(r)
	if tok == "" {
		return nil
	}
	verifier := a.Auth
	if a.sessionAuth != nil {
		verifier = a.sessionAuth
	}
	t, err := verifier.VerifySessionToken(tok)
	if err != nil {
		return nil
	}
	return t
}

// mustEnforcePasswordChange는 초기 비밀번호 변경이 완료되지 않은 계정의 업무 API·WS 접근을 차단해야 하는지 판별합니다.
// 공개 체험 모드에서는 비밀번호 변경이 잠긴 공용 체험 계정(김교무 포함)은 제외하고, 시스템 절대관리자만 강제합니다.
func mustEnforcePasswordChange(actor *protocol.Teacher) bool {
	if actor == nil || !actor.MustChangePassword {
		return false
	}
	if isPublicDemoMode() && !protocol.IsSystemAdminAccount(*actor) {
		return false
	}
	return true
}

func (a *ServerApp) requireAuthAllowPasswordChange(w http.ResponseWriter, r *http.Request) (*protocol.Teacher, bool) {
	actor := a.currentActor(r)
	if actor == nil {
		writeError(w, http.StatusUnauthorized, "로그인이 필요합니다 (유효한 인증 토큰 없음)")
		return nil, false
	}
	return actor, true
}

func (a *ServerApp) requireAuth(w http.ResponseWriter, r *http.Request) (*protocol.Teacher, bool) {
	actor, ok := a.requireAuthAllowPasswordChange(w, r)
	if !ok {
		return nil, false
	}
	if mustEnforcePasswordChange(actor) {
		writeError(w, http.StatusForbidden, "초기 비밀번호를 먼저 변경해야 서비스를 이용할 수 있습니다")
		return nil, false
	}
	return actor, true
}

func (a *ServerApp) requireRole(w http.ResponseWriter, r *http.Request, roles ...protocol.Role) (*protocol.Teacher, bool) {
	actor, ok := a.requireAuth(w, r)
	if !ok {
		return nil, false
	}
	if !auth.HasRole(actor, roles...) {
		writeError(w, http.StatusForbidden, "해당 업무를 실행할 담당자 권한이 없습니다")
		return nil, false
	}
	return actor, true
}

func writeJSON(w http.ResponseWriter, status int, data interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if w.Header().Get("Cache-Control") == "" {
		w.Header().Set("Cache-Control", "no-store")
	}
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
