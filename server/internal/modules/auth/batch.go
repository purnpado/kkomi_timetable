package auth

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"golang.org/x/crypto/bcrypt"

	"kkomi-timetable/pkg/protocol"
	"kkomi-timetable/server/internal/database"
)

// SaveTeachersBatchByActor는 최고관리자 또는 시간표 담당교사가 여러 명의 교원을 단일 트랜잭션으로 일괄 등록·갱신합니다.
// 기존 교사와 ID 또는 아이디가 일치하면 비밀번호·통계·권한·감독 제외 이력을 보존하고 기초 정보만 갱신합니다.
func (s *Service) SaveTeachersBatchByActor(actor *protocol.Teacher, items []protocol.Teacher) ([]protocol.Teacher, error) {
	if len(items) == 0 {
		return nil, errors.New("일괄 등록할 교사 목록이 비어 있습니다")
	}

	allTeachers, err := s.ListTeachers()
	if err != nil {
		return nil, err
	}
	byID := make(map[string]protocol.Teacher, len(allTeachers)+len(items))
	byUsername := make(map[string]protocol.Teacher, len(allTeachers)+len(items))
	usedUsernames := make(map[string]bool, len(allTeachers)+len(items))
	for _, tc := range allTeachers {
		byID[tc.ID] = tc
		unameKey := strings.ToLower(strings.TrimSpace(tc.Username))
		if unameKey != "" {
			byUsername[unameKey] = tc
			usedUsernames[unameKey] = true
		}
	}

	defaultHashBytes, err := bcrypt.GenerateFromPassword([]byte("1234"), database.BcryptCost())
	if err != nil {
		return nil, err
	}
	defaultHash := string(defaultHashBytes)
	isMasterActor := actor == nil || HasRole(actor, protocol.RoleMaster)

	prepared := make([]protocol.Teacher, 0, len(items))
	for i, t := range items {
		t.ID = strings.TrimSpace(t.ID)
		t.Username = strings.TrimSpace(t.Username)
		t.Name = strings.TrimSpace(t.Name)
		t.Subject = strings.TrimSpace(t.Subject)
		if t.Name == "" {
			return nil, fmt.Errorf("%d번째 항목의 교사 성명이 비어 있습니다", i+1)
		}

		var existing *protocol.Teacher
		if t.ID != "" {
			if prev, ok := byID[t.ID]; ok {
				cp := prev
				existing = &cp
			}
		}
		if existing == nil && t.Username != "" {
			if prev, ok := byUsername[strings.ToLower(t.Username)]; ok {
				cp := prev
				existing = &cp
				if t.ID == "" {
					t.ID = prev.ID
				}
			}
		}

		if existing != nil && (strings.EqualFold(strings.TrimSpace(existing.Username), "admin") || existing.ID == "t01") {
			return nil, errors.New("시스템 최고관리자(admin) 계정은 일괄 등록으로 수정할 수 없습니다")
		}
		if existing == nil && strings.EqualFold(t.Username, "admin") {
			return nil, errors.New("시스템 기본 아이디 'admin'은 새로 등록할 수 없습니다")
		}

		if t.Username == "" {
			if existing != nil {
				t.Username = existing.Username
			} else {
				base := strings.ReplaceAll(t.Name, " ", "")
				cand := base
				for suffix := 2; usedUsernames[strings.ToLower(cand)]; suffix++ {
					cand = fmt.Sprintf("%s%d", base, suffix)
				}
				t.Username = cand
			}
		} else {
			unameKey := strings.ToLower(t.Username)
			if existing == nil && usedUsernames[unameKey] {
				return nil, fmt.Errorf("아이디(%s)가 중복됩니다", t.Username)
			}
			if existing != nil {
				if other, ok := byUsername[unameKey]; ok && other.ID != existing.ID {
					return nil, fmt.Errorf("아이디(%s)는 이미 다른 교사(%s)가 사용 중입니다", t.Username, other.Name)
				}
			}
		}
		usedUsernames[strings.ToLower(t.Username)] = true

		if t.ID == "" {
			t.ID = fmt.Sprintf("t-%s", t.Username)
		}

		if !isMasterActor {
			for _, r := range t.Roles {
				if r != "" && r != protocol.RoleTeacher && (existing == nil || !slices.Contains(existing.Roles, r)) {
					return nil, errors.New("최고관리자(MASTER)만 교사 권한을 변경하거나 부여할 수 있습니다")
				}
			}
		}

		if t.Subject == "" {
			if existing != nil && existing.Subject != "" {
				t.Subject = existing.Subject
			} else if t.TeacherType != "" && t.TeacherType != protocol.TeacherTypeSubject {
				t.Subject = protocol.TeacherTypeLabel(protocol.NormalizeTeacherType(t.TeacherType))
			} else {
				return nil, fmt.Errorf("%s 선생님의 담당과목이 비어 있습니다", t.Name)
			}
		}

		if existing != nil {
			t.PasswordHash = existing.PasswordHash
			t.MustChangePassword = existing.MustChangePassword
			t.AnnualMainCount = existing.AnnualMainCount
			t.AnnualSubCount = existing.AnnualSubCount
			t.AnnualCorridorCount = existing.AnnualCorridorCount
			t.InternalExamCount = existing.InternalExamCount
			t.ExternalExamCount = existing.ExternalExamCount
			t.LastExternalDispatch = existing.LastExternalDispatch
			t.SubstitutionCount = existing.SubstitutionCount
			t.InternalExamExempt = existing.InternalExamExempt
			t.InternalExamExemptReason = existing.InternalExamExemptReason
			t.IsParentHonorary = existing.IsParentHonorary
			t.ParentOfStudentClass = existing.ParentOfStudentClass
			if t.BirthYear == 0 {
				t.BirthYear = existing.BirthYear
			}
			if t.SalaryStep == 0 {
				t.SalaryStep = existing.SalaryStep
			}
			if len(t.ExemptReasons) == 0 && len(existing.ExemptReasons) > 0 {
				t.ExemptReasons = existing.ExemptReasons
			}
			if t.TeacherType == "" {
				t.TeacherType = existing.TeacherType
			}
			if t.HasClasses == nil {
				t.HasClasses = existing.HasClasses
			}
			if t.SubstituteExempt == nil {
				t.SubstituteExempt = existing.SubstituteExempt
			}
			if !isMasterActor || len(t.Roles) == 0 {
				t.Roles = existing.Roles
			}
		} else {
			if !isMasterActor || len(t.Roles) == 0 {
				t.Roles = []protocol.Role{protocol.RoleTeacher}
			}
			t.PasswordHash = defaultHash
			t.MustChangePassword = true
			if protocol.IsSpecialEducationTeacher(t) && strings.TrimSpace(t.InternalExamExemptReason) == "" {
				t.InternalExamExempt = true
				t.InternalExamExemptReason = "특수반(개별고사장 전담)"
			}
		}

		protocol.PopulateTeacherDefaults(&t)
		if t.PasswordHash == "" {
			t.PasswordHash = defaultHash
			t.MustChangePassword = true
		}
		if !slices.Contains(t.Roles, protocol.RoleTeacher) {
			t.Roles = append(t.Roles, protocol.RoleTeacher)
		}

		byID[t.ID] = t
		byUsername[strings.ToLower(t.Username)] = t
		prepared = append(prepared, t)
	}

	if err := s.store.WithTx(func(tx *database.TxStore) error {
		for _, t := range prepared {
			if err := tx.SaveRecord("teachers", t.ID, t); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return nil, err
	}

	for i := range prepared {
		prepared[i].PasswordHash = ""
	}
	s.publishTeacherEvent(actor, fmt.Sprintf("교사 %d명 일괄 등록", len(prepared)), map[string]int{"savedCount": len(prepared)})
	return prepared, nil
}
