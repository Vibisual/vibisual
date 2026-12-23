// §9 「끝나지 않는 멈춤」 (B) — 정규식 역추적이 폭주하면 V8 이 역추적 없는(선형) 엔진으로 다시 풀게 한다. https://v8.dev/blog/non-backtracking-regexp
// 역추적 상한은 정규식을 **컴파일할 때** 박힌다 — 이미 돈 정규식에는 안 먹으므로 시작 진입점의 첫 일로 부른다. 워커도 같은 설정을 쓴다.
// 렌더러에는 켜지 않는다 — 남의 페이지도 띄우는 자리라 V8 의 실험 기능을 거기까지 넓히지 않는다.

import { setFlagsFromString } from 'node:v8';

/** 이만큼 되짚은 실행만 넘긴다(약 10~25ms). V8 기본값 5만은 멀쩡한 큰 글 처리까지 느린 엔진으로 보낸다. */
export const REGEXP_BACKTRACK_LIMIT = 1_000_000;

export function enableLinearRegexpFallback(setFlag: (flag: string) => void = setFlagsFromString): void {
  try {
    setFlag(`--regexp-backtracks-before-fallback=${REGEXP_BACKTRACK_LIMIT}`);
    setFlag('--enable-experimental-regexp-engine-on-excessive-backtracks');
  } catch { /* 이 V8 에 없는 설정이면 종전 엔진 그대로 — 안전망이 없을 뿐 앱은 뜬다 */ }
}
