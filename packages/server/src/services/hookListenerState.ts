/** 바깥 `claude` 가 이 서버에 닿는 통로(포트·토큰·신원 파일·핸들러 경로). desktop main 이 부팅 때 넣고, 서버 단독이면 비어 있다(§3.7). */
import { DEFAULT_PORT } from '@vibisual/shared';
import { setVibisualOwnPorts } from './processChecker.js';

// §3.7 — hook loopback 리스너 포트. 외부 `claude` 프로세스(hook curl·위임 엣지 dispatch)가 in-process 서버에 닿는 유일한 포트다(desktop main 이 startHookListener 직후 주입).
// 위임 엣지 dispatch curl URL 은 반드시 이 포트를 쓴다 — DEFAULT_PORT(4800)에는 listen 소켓이 없다(`buildOutboundEdgesRulesSection`).
export let hookListenerPort: number | null = null;
export function setHookListenerPort(port: number): void {
  hookListenerPort = port;
  // §7.11 — 감지 폴백이 **우리 자신**을 "에이전트가 띄운 서버"로 오인하지 않게 알려 둔다.
  //   에이전트는 카드 엔드포인트를 `curl http://127.0.0.1:<이 포트>` 로 수시로 치므로, 걸러 두지
  //   않으면 세션마다 Vibisual 자신의 프리뷰 버블이 생긴다.
  setVibisualOwnPorts([port, DEFAULT_PORT]);
}

// §5.3 #10-2 — loopback 리스너 per-launch 토큰. desktop main 의 hookToken 을 받아 하네스 빌더 rules 의 curl 헤더(x-vibisual-hook-token)에 싣는다(§3.7).
export let hookListenerToken: string | null = null;
export function setHookListenerToken(token: string): void {
  hookListenerToken = token;
}

// §4 — hook 신원 파일(hook-listener.json) 절대 경로(forward-slash). desktop main 이 주입하고, 미주입(서버 단독)이면 상수 폴백.
// 카드 엔드포인트 curl 이 dispatch 시점 상수가 아니라 호출 시점에 이 파일의 포트·토큰을 읽게 한다 — 재기동으로 포트가 바뀐 뒤 resume 된 옛 세션도 카드가 닿는다.
export let hookListenerIdentityFile: string | null = null;
export function setHookListenerIdentityFile(filePath: string): void {
  hookListenerIdentityFile = filePath;
}

// §4 — hooks/handler.mjs 절대 경로(desktop main 이 훅 설치와 같은 값을 주입).
// statusLine 수집기는 팝업에서 켤 때 REST 로 설치되므로 그때 `node <handlerPath> --statusline …` 를 조립할 경로가 필요하다.
export let hookHandlerPath: string | null = null;
export function setHookHandlerPath(filePath: string): void {
  hookHandlerPath = filePath;
}
