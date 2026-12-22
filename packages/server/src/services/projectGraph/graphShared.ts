/** 그래프의 여러 묶음이 함께 쓰는 작은 값 — id 뒤꼬리 · 빈 목록 · 메모 상한. */
// ─── 유틸 (순수 함수) ───

/** §9 폴더 스코프 — "하위 폴더 없음"의 공용 빈 배열(조회마다 `[]` 를 만들면 스냅샷마다 폴더 수만큼 쓰레기가 생긴다). */
export const EMPTY_ID_LIST: readonly string[] = [];

/**
 * §5.14 — `sanitizePlayBubbleOnLoad`: 디스크의 플레이 버블에서 `running`/`starting` 을 내린다(버튼·레시피·좌표는 살린다).
 * 앱과 함께 죽은 프로세스의 잔상이라 살리면 아무 데도 안 붙는 "실행 중" 프리뷰가 뜬다(§3.2 왕복 함정).
 */
/**
 * 인스턴스 간 id 충돌을 막는 꼬리 — `ProjectGraph` 는 프로젝트·워크트리마다 있어 `Date.now()` + 카운터만으론 같은 밀리초에 같은 id 가 나
 * `mergeFromCheckpoint` 에서 한쪽이 조용히 사라진다. id 모양을 파싱하는 코드는 없어(세션 키 판별도 맵 조회) 꼬리를 붙여도 안전하다.
 */
export function idTail(): string {
  return Math.random().toString(36).slice(2, 6);
}

/** 활성 에이전트 id 집합 메모의 벽시계 상한(ms) — 스냅샷 한 벌을 짓는 동안만 재사용하고 그 밖에서는 다시 센다(스냅샷 캐시 TTL 보다 늘 짧게). */
export const ACTIVE_AGENT_MEMO_MS = 50;
