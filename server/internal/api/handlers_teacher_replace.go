package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
	"kkomi-timetable/server/internal/modules/auth"
)

type replaceNewTeacherPayload struct {
	Name         string `json:"name"`
	Username     string `json:"username"`
	Subject      string `json:"subject"`
	ShortSubject string `json:"shortSubject"`
	Position     string `json:"position"`
	TransferDate string `json:"transferDate"`
	Phone        string `json:"phone"`
}

type teacherReplaceRequest struct {
	FromTeacherID         string                    `json:"fromTeacherId"`
	ToTeacherID           string                    `json:"toTeacherId"`
	NewTeacher            *replaceNewTeacherPayload `json:"newTeacher,omitempty"`
	TransferTimetable     bool                      `json:"transferTimetable"`
	TransferHomeroomRole  bool                      `json:"transferHomeroomAndRole"`
	TransferFutureExams   bool                      `json:"transferFutureExams"`
	EffectiveDate         string                    `json:"effectiveDate"`
	FromAction            string                    `json:"fromAction"` // DEACTIVATE | DELETE | KEEP
	InactiveReason        string                    `json:"inactiveReason"`
}

// handleTeacherReplace는 학기 중 휴직·기간제 교체 및 다음 학년도 전출→전입 교체 시
// 시간표·시수표·담임·공강 제약·예정 시험감독·권한을 후임 교사로 원클릭 이관하고,
// 과거 결보강·시험감독 정산 이력은 전임 교사 기록으로 안전하게 보존합니다.
func (a *ServerApp) handleTeacherReplace(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "POST 요청만 허용됩니다")
		return
	}
	actor, ok := a.requireRole(w, r, protocol.RoleMaster, protocol.RoleTimetableAdmin)
	if !ok {
		return
	}
	var req teacherReplaceRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "요청 형식이 올바르지 않습니다: "+err.Error())
		return
	}
	req.FromTeacherID = strings.TrimSpace(req.FromTeacherID)
	req.ToTeacherID = strings.TrimSpace(req.ToTeacherID)
	if req.FromTeacherID == "" {
		writeError(w, http.StatusBadRequest, "전임 교사를 선택해 주세요")
		return
	}
	fromTeacher, err := a.Auth.GetTeacher(req.FromTeacherID)
	if err != nil {
		writeError(w, http.StatusNotFound, "전임 교사를 찾을 수 없습니다")
		return
	}
	if protocol.IsSystemAdminAccount(*fromTeacher) {
		writeError(w, http.StatusBadRequest, "시스템 절대관리자 계정은 교체 대상으로 지정할 수 없습니다")
		return
	}

	effDate := strings.TrimSpace(req.EffectiveDate)
	if effDate == "" {
		effDate = time.Now().Format("2006-01-02")
	}

	var toTeacher *protocol.Teacher
	if req.NewTeacher != nil && strings.TrimSpace(req.NewTeacher.Name) != "" {
		nt := req.NewTeacher
		newName := strings.TrimSpace(nt.Name)
		newUser := strings.TrimSpace(nt.Username)
		if newUser == "" {
			newUser = fmt.Sprintf("t%d", time.Now().UnixMilli()%1000000)
		}
		subj := strings.TrimSpace(nt.Subject)
		if subj == "" {
			subj = fromTeacher.Subject
		}
		shortSubj := strings.TrimSpace(nt.ShortSubject)
		if shortSubj == "" {
			shortSubj = fromTeacher.ShortSubject
		}
		pos := strings.TrimSpace(nt.Position)
		if pos == "" {
			pos = "기간제교사"
		}
		tDate := strings.TrimSpace(nt.TransferDate)
		if tDate == "" {
			tDate = effDate
		}
		hasCls := true
		subEx := false
		if fromTeacher.HasClasses != nil {
			v := *fromTeacher.HasClasses
			hasCls = v
		}
		if fromTeacher.SubstituteExempt != nil {
			v := *fromTeacher.SubstituteExempt
			subEx = v
		}
		created, saveErr := a.Auth.SaveTeacherByActor(actor, protocol.Teacher{
			Username:         newUser,
			Name:             newName,
			Subject:          subj,
			ShortSubject:     shortSubj,
			SubSubjects:      append([]string(nil), fromTeacher.SubSubjects...),
			TeacherType:      fromTeacher.TeacherType,
			HasClasses:       &hasCls,
			SubstituteExempt: &subEx,
			Position:         pos,
			Phone:            strings.TrimSpace(nt.Phone),
			TransferDate:     tDate,
			Roles:            []protocol.Role{protocol.RoleTeacher},
		}, "")
		if saveErr != nil {
			writeError(w, http.StatusBadRequest, "후임 교사 등록 실패: "+saveErr.Error())
			return
		}
		toTeacher = &created
	} else {
		if req.ToTeacherID == "" {
			writeError(w, http.StatusBadRequest, "후임 교사를 선택하거나 신규 교사 이름을 입력해 주세요")
			return
		}
		if req.ToTeacherID == req.FromTeacherID {
			writeError(w, http.StatusBadRequest, "전임 교사와 후임 교사는 서로 다른 교사여야 합니다")
			return
		}
		found, fErr := a.Auth.GetTeacher(req.ToTeacherID)
		if fErr != nil {
			writeError(w, http.StatusNotFound, "후임 교사를 찾을 수 없습니다")
			return
		}
		toTeacher = found
	}

	fromID := fromTeacher.ID
	toID := toTeacher.ID
	movedCells := 0
	movedLoads := 0
	movedConstraints := 0
	movedExams := 0

	// 1) 정규 시간표(timetable_cells) 및 시수표(teaching_loads) 이관
	if req.TransferTimetable {
		if cells, cErr := database.LoadCollection[protocol.TimetableCell](a.Store, "timetable_cells"); cErr == nil {
			for _, c := range cells {
				changed := false
				if c.TeacherID == fromID {
					c.TeacherID = toID
					changed = true
				}
				if c.CoTeacherID == fromID {
					c.CoTeacherID = toID
					changed = true
				}
				for i, cid := range c.CoTeacherIDs {
					if cid == fromID {
						c.CoTeacherIDs[i] = toID
						changed = true
					}
				}
				if changed {
					_ = a.Store.SaveRecord("timetable_cells", c.ID, c)
					movedCells++
				}
			}
		}
		if loads, lErr := database.LoadCollection[protocol.TeachingLoad](a.Store, "teaching_loads"); lErr == nil {
			for _, ld := range loads {
				changed := false
				if ld.TeacherID == fromID {
					ld.TeacherID = toID
					ld.TeacherName = toTeacher.Name
					changed = true
				}
				if ld.CoTeacherID == fromID {
					ld.CoTeacherID = toID
					changed = true
				}
				for i, cid := range ld.CoTeacherIDs {
					if cid == fromID {
						ld.CoTeacherIDs[i] = toID
						changed = true
					}
				}
				if changed {
					_ = a.Store.SaveRecord("teaching_loads", ld.ID, ld)
					movedLoads++
				}
			}
		}
	}

	// 2) 담임·부서·전용실·공강 제약·권한 이관
	if req.TransferHomeroomRole {
		if cons, cErr := database.LoadCollection[protocol.TeacherConstraint](a.Store, "teacher_constraints"); cErr == nil {
			for _, cn := range cons {
				if cn.TeacherID == fromID {
					cn.TeacherID = toID
					cn.TeacherName = toTeacher.Name
					_ = a.Store.SaveRecord("teacher_constraints", cn.ID, cn)
					movedConstraints++
				}
			}
		}
		if toTeacher.HomeroomClass == "" && fromTeacher.HomeroomClass != "" {
			toTeacher.HomeroomClass = fromTeacher.HomeroomClass
		}
		if toTeacher.Department == "" && fromTeacher.Department != "" {
			toTeacher.Department = fromTeacher.Department
		}
		if len(toTeacher.SubDepartments) == 0 && len(fromTeacher.SubDepartments) > 0 {
			toTeacher.SubDepartments = append([]string(nil), fromTeacher.SubDepartments...)
		}
		if toTeacher.DefaultRoom == "" && fromTeacher.DefaultRoom != "" {
			toTeacher.DefaultRoom = fromTeacher.DefaultRoom
		}
		if fromTeacher.IsDepartmentHead {
			toTeacher.IsDepartmentHead = true
		}
		if fromTeacher.IsSubjectHead {
			toTeacher.IsSubjectHead = true
		}
		// 권한 승계 (MASTER 권한은 요청자가 MASTER일 때만 이관)
		isActorMaster := auth.HasRole(actor, protocol.RoleMaster)
		roleSet := map[protocol.Role]bool{}
		for _, rl := range toTeacher.Roles {
			roleSet[rl] = true
		}
		for _, rl := range fromTeacher.Roles {
			if rl == protocol.RoleMaster && !isActorMaster {
				continue
			}
			roleSet[rl] = true
		}
		mergedRoles := make([]protocol.Role, 0, len(roleSet))
		for rl := range roleSet {
			mergedRoles = append(mergedRoles, rl)
		}
		toTeacher.Roles = mergedRoles
		toTeacher.Inactive = false
		toTeacher.InactiveReason = ""
		_ = a.Store.SaveRecord("teachers", toTeacher.ID, *toTeacher)

		// 전임 교사 담임 중복 해제
		fromTeacher.HomeroomClass = ""
		fromTeacher.IsDepartmentHead = false
		fromTeacher.IsSubjectHead = false
		fromTeacher.Roles = []protocol.Role{protocol.RoleTeacher}
	}

	// 3) 기준일 이후 예정 교내 시험감독 슬롯만 이관 (과거 시험감독 실적은 전임 교사 기록 그대로 보존)
	if req.TransferFutureExams {
		if slots, sErr := database.LoadCollection[protocol.ExamSlot](a.Store, "exam_slots"); sErr == nil {
			for _, sl := range slots {
				if sl.TeacherID == fromID && strings.TrimSpace(sl.ExamDate) >= effDate {
					sl.TeacherID = toID
					sl.TeacherName = toTeacher.Name
					_ = a.Store.SaveRecord("exam_slots", sl.ID, sl)
					movedExams++
				}
			}
		}
	}

	// 4) 전임 교사 상태 처리 (DEACTIVATE | DELETE | KEEP)
	action := strings.ToUpper(strings.TrimSpace(req.FromAction))
	if action == "" {
		action = "DEACTIVATE"
	}
	switch action {
	case "DELETE":
		if fromID == actor.ID {
			writeError(w, http.StatusBadRequest, "현재 로그인한 본인 계정은 삭제할 수 없습니다")
			return
		}
		if delErr := a.Auth.DeleteTeacher(fromID); delErr != nil {
			writeError(w, http.StatusBadRequest, "전임 교사 삭제 실패: "+delErr.Error())
			return
		}
	case "DEACTIVATE":
		reason := strings.TrimSpace(req.InactiveReason)
		if reason == "" {
			reason = "휴직/전출"
		}
		hasClsFalse := false
		subExTrue := true
		fromTeacher.Inactive = true
		fromTeacher.InactiveReason = reason
		fromTeacher.HasClasses = &hasClsFalse
		fromTeacher.SubstituteExempt = &subExTrue
		_ = a.Store.SaveRecord("teachers", fromTeacher.ID, *fromTeacher)
	default:
		_ = a.Store.SaveRecord("teachers", fromTeacher.ID, *fromTeacher)
	}

	a.Bus.Publish(protocol.DomainEvent{
		Type:      protocol.EventTeacherUpdated,
		Title:     "교사 교체·인수인계 완료",
		Message:   fmt.Sprintf("%s → %s 교체 완료 (시간표 %d교시 · 시수 %d건 · 공강 %d건 · 예정감독 %d건)", fromTeacher.Name, toTeacher.Name, movedCells, movedLoads, movedConstraints, movedExams),
		ActorID:   actor.ID,
		ActorName: actor.Name,
	})

	toTeacher.PasswordHash = ""
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"fromTeacherName":  fromTeacher.Name,
		"toTeacher":        toTeacher,
		"movedCells":       movedCells,
		"movedLoads":       movedLoads,
		"movedConstraints": movedConstraints,
		"movedExamSlots":   movedExams,
		"fromAction":       action,
		"effectiveDate":    effDate,
	})
}
