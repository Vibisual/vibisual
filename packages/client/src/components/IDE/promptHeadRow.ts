/**
 * 내 말풍선 머리줄(사람 칩·"나"·시각·상태 배지 + 본문/미리보기) — 머리 조각은 모두 `flex-shrink-0` 이라
 * 줄바꿈 없이 두면 좁은 IDE 창에서 남는 폭을 글자 칸 혼자 떠안아 두세 글자 폭으로 세로로 선다.
 * 글자 칸은 `basis-40`(10rem) 밑으로 남으면 다음 줄로 내려가 그 줄을 다 쓴다.
 */
export const PROMPT_HEAD_ROW = 'flex flex-wrap items-center gap-x-2 gap-y-1';

/** 머리줄 안 글자 칸 — `flex-1`(basis 0)로 되돌리면 줄바꿈이 일어나지 않는다. */
export const PROMPT_HEAD_TEXT = 'min-w-0 grow basis-40';
