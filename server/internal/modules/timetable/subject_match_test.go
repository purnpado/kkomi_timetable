package timetable

import "testing"

// "특수학급" 안의 "수학"을 수학 교과로 세지 않는다(2026-12-04 사용자 의견).
func TestSubjectNameMatches(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"특수학급", "수학", false},
		{"수학Ⅰ", "수학", true},
		{"공통국어", "국어", true},
		{"국어", "국어", true},
		{"", "수학", false},
	}
	for _, c := range cases {
		if got := subjectNameMatches(c.a, c.b); got != c.want {
			t.Errorf("subjectNameMatches(%q, %q) = %v, 기대 %v", c.a, c.b, got, c.want)
		}
	}
}
