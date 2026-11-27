package exporter

import "testing"

func TestDetectSixSemesterColumnsWithTwoLineFreeSemesterHeader(t *testing.T) {
	// 두광중학교 4페이지와 같이 '1학기 (자유학기)' 셀이 2줄로 나뉘어 Y좌표가 약간 다른 경우 시뮬레이션
	rows := []pdfVisualRow{
		{
			Y: 668.9,
			Tokens: []pdfToken{
				{X: 256.8, Y: 668.9, S: "1학기"},
			},
		},
		{
			Y: 664.2,
			Tokens: []pdfToken{
				{X: 291.7, Y: 664.2, S: "2학기"},
				{X: 326.6, Y: 664.2, S: "1학기"},
				{X: 361.4, Y: 664.2, S: "2학기"},
				{X: 396.2, Y: 664.2, S: "1학기"},
				{X: 431.1, Y: 664.2, S: "2학기"},
			},
		},
		{
			Y: 659.4,
			Tokens: []pdfToken{
				{X: 251.1, Y: 659.4, S: "(자유학기)"},
			},
		},
	}

	cols := detectSixSemesterColumns(rows, 507.0, 622.0)
	if len(cols) != 6 {
		t.Fatalf("2줄 자유학기 헤더를 포함한 6개 학기 열을 모두 탐지해야 합니다: got %d (%v)", len(cols), cols)
	}
	if cols[0] != 256.8 || cols[5] != 431.1 {
		t.Fatalf("학기 열 X좌표 경계 오류: got %v", cols)
	}
}

func TestSanitizePDFGlyphStripsReplacementRunes(t *testing.T) {
	got := sanitizePDFGlyph("국\uFFFD어\x00")
	if got != "국어" {
		t.Fatalf("깨진 글리프 치환 문자 제거 실패: got %q", got)
	}
}
