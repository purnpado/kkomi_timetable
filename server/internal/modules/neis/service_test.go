package neis

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestNeisSchoolSearchMealParsingAndCache(t *testing.T) {
	var mealHits int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/schoolInfo":
			if r.URL.Query().Get("KEY") != "" {
				t.Errorf("인증키 미입력 시 KEY 파라미터를 생략해야 합니다: got %q", r.URL.Query().Get("KEY"))
			}
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"schoolInfo": []interface{}{
					map[string]interface{}{"head": []interface{}{}},
					map[string]interface{}{
						"row": []map[string]interface{}{
							{
								"ATPT_OFCDC_SC_CODE": "J10",
								"ATPT_OFCDC_SC_NM":   "경기도교육청",
								"SD_SCHUL_CODE":      "7530001",
								"SCHUL_NM":           "두광중학교",
								"SCHUL_KND_SC_NM":    "중학교",
								"ORG_RDNMA":          "경기도 화성시 테스트로 1",
							},
						},
					},
				},
			})
		case "/mealServiceDietInfo":
			atomic.AddInt32(&mealHits, 1)
			if r.URL.Query().Get("MLSV_YMD") == "20261206" {
				_ = json.NewEncoder(w).Encode(map[string]interface{}{
					"RESULT": map[string]string{"CODE": "INFO-200", "MESSAGE": "해당하는 데이터가 없습니다."},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"mealServiceDietInfo": []interface{}{
					map[string]interface{}{"head": []interface{}{}},
					map[string]interface{}{
						"row": []map[string]interface{}{
							{
								"MMEAL_SC_NM": "중식",
								"DDISH_NM":    "혼합잡곡밥 (5)<br/>소고기미역국 (5.6.16)<br/>돈까스 (1.2.5.6.10)",
								"CAL_INFO":    "745.2 Kcal",
							},
						},
					},
				},
			})
		}
	}))
	defer srv.Close()

	svc := NewService()
	svc.baseURL = srv.URL

	schools, err := svc.SearchSchools("두광중", "")
	if err != nil || len(schools) != 1 || schools[0].SchoolCode != "7530001" || schools[0].SchoolLevel != "MIDDLE" {
		t.Fatalf("학교 검색 파싱 오류: err=%v, schools=%+v", err, schools)
	}

	meals, err := svc.GetDailyMeals("J10", "7530001", "2026-12-03", "")
	if err != nil || len(meals) != 1 || len(meals[0].Dishes) != 3 || meals[0].Dishes[2] != "돈까스" {
		t.Fatalf("급식 메뉴 파싱 오류: err=%v, meals=%+v", err, meals)
	}
	// 두 번째 호출은 캐시 히트로 서버 요청이 증가하지 않아야 함
	_, _ = svc.GetDailyMeals("J10", "7530001", "2026-12-03", "")
	if atomic.LoadInt32(&mealHits) != 1 {
		t.Fatalf("급식 캐시가 동작하지 않았습니다: hits=%d", mealHits)
	}

	// INFO-200(휴일/미등록)은 에러 없이 빈 배열 반환
	emptyMeals, err := svc.GetDailyMeals("J10", "7530001", "2026-12-06", "")
	if err != nil || len(emptyMeals) != 0 {
		t.Fatalf("INFO-200 빈 급식 처리 오류: err=%v, meals=%+v", err, emptyMeals)
	}
}
