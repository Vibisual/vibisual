/** 명령줄 터미널 id 의 모양. */
/**
 * §4 — loopback 으로 들어온 termId 가 우리가 발급하는 모양인지 검사한다(형식 밖 값을 PTY 맵 키로 쓰지 않는다).
 * `term:<agentId>:<session>[#pane]` 과 실행 런처 `run:<agentId>:<configId>` 두 모양만 통과.
 */
export function isCmdTermId(v: string): boolean {
  return /^(?:term|run):[\w.-]{1,64}:[\w.-]{1,64}(?:#[\w-]{1,32})?$/.test(v);
}
