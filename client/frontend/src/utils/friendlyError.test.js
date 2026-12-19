import test from "node:test";
import assert from "node:assert/strict";
import { isTechnicalErrorMessage, toFriendlyApiError } from "./friendlyError.js";

test("toFriendlyApiError는 5xx·네트워크·DB 내부 오류를 사용자 친화적인 일반 안내로 바꾼다", () => {
  const fallback = "목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
  const err500 = Object.assign(new Error("sql: connection refused"), { status: 500 });
  assert.equal(toFriendlyApiError(err500, fallback), fallback);
  assert.equal(toFriendlyApiError(new Error("Failed to fetch"), fallback), fallback);
  assert.equal(toFriendlyApiError("보류 판정 실패: db timeout", fallback), fallback);
  assert.equal(toFriendlyApiError("요청 오류 (502)", fallback), fallback);
  assert.equal(toFriendlyApiError("", fallback), fallback);
  assert.equal(isTechnicalErrorMessage("Unexpected token < in JSON"), true);
});

test("toFriendlyApiError는 4xx의 정상적인 한국어 안내 문구는 그대로 유지한다", () => {
  const fallback = "요청을 처리하지 못했습니다.";
  const err409 = Object.assign(new Error("해당 교시에 이미 승인된 보강이 있어 변경할 수 없습니다."), { status: 409 });
  assert.equal(toFriendlyApiError(err409, fallback), "해당 교시에 이미 승인된 보강이 있어 변경할 수 없습니다.");
  assert.equal(isTechnicalErrorMessage("권한이 없습니다."), false);
});
