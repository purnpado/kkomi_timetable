import React, { useEffect, useState } from "react";
import { apiFetch, hasRole } from "../../events/eventStore";
import CreativeActivityBatchCard from "./CreativeActivityBatchCard";
import DeptSubmissionReviewCard from "./DeptSubmissionReviewCard";
import DraftFeedbackCard from "./DraftFeedbackCard";

// TimetableWorkflowPanel은
// - 관리자(1. 창체·협업): 전학년 창체·자유학기 일괄 동시 편성에 집중합니다.
//   (교과부장 시수 취합은 [2. 시수 배정 → 제출 취합], 가편성 피드백은 [5. A/B/C안·확정]으로 제자리에 배치)
// - 일반 교사: 교과 시수표 제출 현황과 가편성 검토 피드백을 함께 보여줍니다.
export default function TimetableWorkflowPanel({
  serverUrl,
  user,
  schoolConfig = null,
  teachers = [],
  cells = [],
  onOpenSubjectBoard = null,
  onRefresh,
  onNotify,
}) {
  const isAdmin = hasRole(user, "TIMETABLE_ADMIN");
  const [caSlots, setCaSlots] = useState([]);
  const [submissions, setSubmissions] = useState([]);

  const loadData = async () => {
    try {
      if (isAdmin) {
        const loadDataRes = await apiFetch(serverUrl, "/api/timetable/loads", user.id);
        setCaSlots(loadDataRes?.config?.creativeActivities || []);
      } else {
        const subs = await apiFetch(serverUrl, "/api/timetable/dept-submissions", user.id);
        setSubmissions(Array.isArray(subs) ? subs : []);
      }
    } catch (err) {
      onNotify?.("편성 데이터 조회 실패", err.message, true);
    }
  };

  useEffect(() => {
    if (serverUrl && user?.id) loadData();
  }, [serverUrl, user?.id, isAdmin]);

  if (isAdmin) {
    return (
      <CreativeActivityBatchCard
        serverUrl={serverUrl}
        user={user}
        schoolConfig={schoolConfig}
        teachers={teachers}
        cells={cells}
        caSlots={caSlots}
        setCaSlots={setCaSlots}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <DeptSubmissionReviewCard
        serverUrl={serverUrl}
        user={user}
        schoolConfig={schoolConfig}
        submissions={submissions}
        onOpenSubjectBoard={onOpenSubjectBoard}
        onReload={loadData}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
      <DraftFeedbackCard serverUrl={serverUrl} user={user} onNotify={onNotify} />
    </div>
  );
}
