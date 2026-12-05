import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { BookOpen, CalendarDays, Copy, ExternalLink, Monitor, ShieldCheck, Sparkles, TableProperties, X } from "lucide-react";

const GUIDE_TABS = [
  { id: "start", label: "빠른 시작", icon: Sparkles },
  { id: "classroom", label: "교실보드·전자칠판", icon: Monitor },
  { id: "timetable", label: "시수·시간표·결보강", icon: TableProperties },
  { id: "ops", label: "행사·시험·급식·생활지도", icon: CalendarDays },
  { id: "admin", label: "관리자·업데이트", icon: ShieldCheck },
];

function tabForActiveView(activeTab) {
  if (activeTab === "timetable-planning" || activeTab === "timetable") return "timetable";
  if (activeTab === "calendar" || activeTab === "internal-exam" || activeTab === "external-exam" || activeTab === "duty") return "ops";
  if (activeTab === "admin-remote" || activeTab === "school-setup") return "admin";
  return "start";
}

// UserGuideModal은 교사·담임·일과계·관리자용 통합 사용설명서와 교실 전자칠판 사용 가이드를 제공합니다.
export default function UserGuideModal({ open, onOpenChange, activeTab = "dashboard", serverUrl = "", user, onNotify }) {
  const [tab, setTab] = useState("start");
  const sampleClass = user?.homeroomClass || "2-3";
  const baseOrigin = (serverUrl || (typeof window !== "undefined" ? window.location.origin : "")).replace(/\/+$/, "");
  const boardUrl = `${baseOrigin}/?board=${encodeURIComponent(sampleClass)}`;

  useEffect(() => {
    if (open) setTab(tabForActiveView(activeTab));
  }, [open, activeTab]);

  const copyBoardUrl = async () => {
    try {
      await navigator.clipboard.writeText(boardUrl);
      onNotify?.("교실보드 주소 복사 완료", `${sampleClass}반 교실보드 주소가 클립보드에 복사되었습니다.`);
    } catch {
      onNotify?.("주소 복사 안내", boardUrl);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content" style={{ maxWidth: 820, padding: "20px 22px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <img
                src="./kkomi-pixel-wink.jpg"
                alt="꼬미 가이드"
                style={{ width: 44, height: 44, borderRadius: 14, objectFit: "cover", imageRendering: "pixelated", border: "2px solid #ffd4be" }}
              />
              <div>
                <Dialog.Title style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>
                  꼬미시간 사용설명서 & 현장 가이드
                </Dialog.Title>
                <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
                  교실 전자칠판 연결 · 교과 시수 배포 · 주중/월중 행사표 출력까지 한눈에 확인하세요.
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => onOpenChange(false)} aria-label="설명서 닫기">
              <X size={15} /> 닫기
            </button>
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
            {GUIDE_TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`btn btn-sm ${tab === t.id ? "btn-primary" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  <Icon size={13} /> {t.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12, fontSize: 13, lineHeight: 1.6 }}>
            {tab === "start" && (
              <>
                <div className="surface-flat">
                  <b>1. 첫 로그인 & 비밀번호 변경</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><b>간편 선택 로그인</b>: 담당과목과 본인 성명을 고르고 비밀번호(초기값 <code>1234</code>)로 로그인합니다.</li>
                    <li><b>비밀번호 상시 변경</b>: 좌측 사이드바 맨 아래(모바일은 하단 <code>더보기</code>)의 <b>🔑 비밀번호</b> 버튼에서 언제든 변경할 수 있습니다.</li>
                    <li><b>새로고침·업데이트 후 로그인 유지</b>: 작업 중 새로고침하거나 서버가 업데이트되어도 로그인이 끊기지 않고 그대로 이어집니다.</li>
                  </ul>
                </div>
                <div className="surface-flat">
                  <b>2. 알아두면 편한 기본 기능</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><b>빠른 검색 (<code>Ctrl+K</code>)</b>: 어떤 선생님이나 학급이 지금 어느 교실에 있는지 즉시 찾습니다.</li>
                    <li><b>수업 중 방해금지 알림</b>: 정규 수업 시간 중 일반 알림은 자동 보관되었다가 쉬는시간에 한꺼번에 표시됩니다.</li>
                    <li><b>미니 위젯 & 스마트폰 반응형</b>: 상단 <b>미니 위젯</b>으로 화면 옆에 좁게 고정하거나, 학내망 스마트폰·태블릿에서도 바로 접속해 사용할 수 있습니다.</li>
                  </ul>
                </div>
              </>
            )}

            {tab === "classroom" && (
              <>
                <div className="surface-flat" style={{ background: "#fff9f2", borderColor: "#ffd4be" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <b>📺 우리 반 학생용 교실보드 주소 ({sampleClass}반 예시)</b>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={copyBoardUrl}><Copy size={12} /> 주소 복사</button>
                      <a className="btn btn-sm btn-primary" href={boardUrl} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>
                        <ExternalLink size={12} /> 새 창으로 열기
                      </a>
                    </div>
                  </div>
                  <div style={{ marginTop: 6, fontSize: 12.5, fontFamily: "monospace", background: "#fff", padding: "6px 10px", borderRadius: 10, border: "1px solid var(--border)" }}>
                    {boardUrl}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 5 }}>
                    ※ 별도 로그인 없이 주소 끝의 <code>?board=학년-반</code>(예: <code>1-1</code>, <code>3-5</code>)만 바꾸면 해당 학급 화면이 열립니다.
                  </div>
                </div>

                <div className="surface-flat">
                  <b>1. 교실 전자칠판에 앱처럼 설치·고정하는 방법 (추천)</b>
                  <ol style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li>교실 전자칠판(또는 교실 PC)에서 크롬·엣지 브라우저로 위 <b>우리 반 교실보드 주소</b>를 엽니다.</li>
                    <li>주소창 오른쪽의 <b>앱 설치(⊕)</b> 아이콘을 누르거나, 브라우저 메뉴(<code>⋮</code>) → <b>전송·저장 및 공유 → 바로가기 만들기(창으로 열기 체크)</b>를 누릅니다.</li>
                    <li>바탕화면에 생긴 <b>꼬미 교실보드</b> 아이콘을 실행하고 <code>F11</code>(전체화면)을 누르면 전자칠판 전용 앱처럼 깔끔하게 상시 띄워둘 수 있습니다.</li>
                  </ol>
                </div>

                <div className="surface-flat">
                  <b>2. 교실보드에 자동으로 표시되는 정보</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><b>실시간 교시·꼬미 안내</b>: 현재 교시 진행 바와 다음 수업·이동실(예: 체육관/과학실)을 도트 꼬미가 안내합니다.</li>
                    <li><b>담임 한 줄 알림장</b>: 담임 선생님이 대시보드에서 한 줄 알림을 저장하면 교실보드 말풍선에 즉시 반영됩니다.</li>
                    <li><b>오늘·이번 주 변경 시간표 & 오늘/내일 급식</b>: 결보강·수업교환과 나이스 급식 식단이 자동 갱신됩니다.</li>
                    <li><b>학생 공개 행사만 표시</b>: 행사 등록 시 <code>학생 교실보드에 공개</code>가 켜진 행사만 노출되며, 교사 출장(근무상황)은 자동 숨김됩니다.</li>
                    <li><b>라이트/다크 모드 & 모바일</b>: 우측 상단 버튼으로 눈부심 적은 다크 모드로 전환할 수 있으며, 학생 스마트폰에서도 자동 반응형으로 열립니다.</li>
                  </ul>
                </div>
              </>
            )}

            {tab === "timetable" && (
              <>
                <div className="surface-flat">
                  <b>1. 교과별 시수 배포 → 교과 제출 → 자동 시간표 편성 흐름</b>
                  <ol style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><b>일과계 비교과 배정</b>: <code>전교 평균 시수 비교</code>에서 시수가 적은 교과에 비교과(창체·자유학기·스포츠클럽)를 자동 또는 수동으로 배정하고 저장합니다.</li>
                    <li><b>일과계 교과별 배포</b>: 상단 <code>교과별 시수배정 배포 (알림)</code>(또는 엑셀/인쇄 양식)를 배포하면 미배정 교과는 <b>학년별 기준 시수만 표시되고 담당 칸은 빈칸</b>으로 열립니다.</li>
                    <li><b>교과협의회 입력·제출</b>: 일반 교사는 <b>본인 담당 교과(+배정 비교과)</b>만 보이며, 반 카드 클릭·학년별 시수 직접 입력(또는 필요 시 <code>자동 추천 채우기</code>) 후 <code>일과계로 시수표 제출</code>을 누릅니다.</li>
                    <li><b>취합 승인 & 자동 편성</b>: 일과계가 제출본을 승인해 마스터 시수표에 반영한 뒤 <code>4. 자동 편성</code>에서 시간표를 생성합니다.</li>
                  </ol>
                </div>
                <div className="surface-flat">
                  <b>2. 학기 중 결보강 · 수업교환</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><code>결보강 · 시간표 운영</code>에서 교체할 수업을 선택해 맞교환·연쇄교환·대타를 신청하면 상대 교사에게 실시간 동의 알림이 갑니다.</li>
                    <li>상대 교사 동의 후 일과계가 최종 승인하면 교사·학급·학생 교실보드 시간표에 즉시 반영되고 나이스 결보강 대장(`.xlsx`)으로 출력할 수 있습니다.</li>
                  </ul>
                </div>
              </>
            )}

            {tab === "ops" && (
              <>
                <div className="surface-flat">
                  <b>1. 주중·월중 행사표 3종 표준 출력 (근무상황 자동 제외)</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><code>주중·월중 행사 → 출력·양식</code>에서 현재 보고 있는 주/월 기준으로 <b>주중 요일별</b>(한글·PDF·엑셀), <b>주중 부서×요일</b>(한글·A4 가로 PDF), <b>월중 A4 가로 달력</b>을 바로 출력할 수 있습니다.</li>
                    <li>교사 출장(<code>TEACHER_TRIP</code>)과 반려 행사는 모든 행사표 출력과 학생 교실보드에서 자동 제외됩니다.</li>
                    <li>교직원회의 등 교사 전용 행사는 등록·수정 시 <b>학생 교실보드에 공개</b> 체크를 해제하면 학생 화면에서 숨겨집니다.</li>
                  </ul>
                </div>
                <div className="surface-flat">
                  <b>2. 시험감독 · 생활·안전지도 · 나이스 급식</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><b>교내/외부 시험감독</b>: 형평성 점수 기반 자동 배정, 봉인 해제 전까지 감독 명단 비공개 보호, 파견 명단 한글·엑셀 출력 지원.</li>
                    <li><b>생활·안전지도</b>: <code>학교 초기 설정</code>에서 ON으로 켜면 급식·등하교 정문지도 순환 편성, D-1/당일 알림, 클릭 1:1 맞교대를 사용할 수 있습니다.</li>
                    <li><b>오늘/내일 급식 식단</b>: <code>학교 초기 설정 → 나이스 급식 연동</code>에서 학교를 검색해 저장하면 대시보드·미니위젯·학생 교실보드에 자동 표시됩니다.</li>
                  </ul>
                </div>
              </>
            )}

            {tab === "admin" && (
              <>
                <div className="surface-flat">
                  <b>1. 관리자 백업 · 초기화 3단 구분</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li>모든 초기화 직전 <code>backups/</code> 폴더에 AES-256 암호화 백업이 자동 생성됩니다.</li>
                    <li><b>시간표·시수만 초기화</b>: 교사·설정·시험감독·행사는 유지하고 시간표·시수·결보강만 비웁니다.</li>
                    <li><b>신학기 초기화</b>: 교사 명렬표·학교 설정·<b>교외 시험감독 이력</b>을 유지하고 새 학기 운영 데이터만 초기화합니다.</li>
                    <li><b>전체 초기 설정 복원</b>: 최고관리자(<code>admin</code>, 현재 비밀번호 유지)만 남기고 전체를 초기 상태로 되돌립니다.</li>
                  </ul>
                </div>
                <div className="surface-flat">
                  <b>2. 원클릭 자동 업데이트 & 의견 제보</b>
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    <li><code>권한·백업·업데이트</code> 또는 사이드바 새 버전 알림에서 원클릭 업데이트를 누르면 진행 로딩바 모달이 표시되고 완료 후 로그인을 유지한 채 자동 새로고침됩니다.</li>
                    <li>사용 중 오류나 개선 아이디어는 우측 하단 <b>의견·오류 제보</b> 버튼으로 언제든 바로 전달해 주세요.</li>
                  </ul>
                </div>
              </>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14, paddingTop: 10, borderTop: "1px dashed var(--border)" }}>
            <span style={{ fontSize: 12, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 5 }}>
              <BookOpen size={13} /> 각 화면의 <b>?</b> 아이콘에 마우스를 올리면 세부 도움말을 바로 볼 수 있습니다.
            </span>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpenChange(false)}>
              확인
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
