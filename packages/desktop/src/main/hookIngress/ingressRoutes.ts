import { isVerificationToolIngress } from '../verificationToolIngress';

/**
 * §3.7 — loopback 리스너가 받는 경로(그 밖은 404). 워커 입구와 메인 폴백 리스너가 같은 표를 쓴다 — 두 벌이면 한쪽만 열린 경로가 생긴다.
 * 토큰 면제는 `/health` 하나뿐이다. dispatch 를 면제하지 마라 — 호출자는 자식 환경의 `VIBISUAL_TOKEN`(§5.5 #17-28 ⑧(b))을 쓸 수 있고,
 * 면제하면 인증 없이 임의 지시문으로 새 에이전트를 스폰할 수 있다(`text/plain` 본문이라 브라우저의 단순 요청으로도 닿는다).
 */
const EXACT_PATHS = new Set([
  '/health',
  '/api/hook-event',
  // §5.3 #12-1 권한 승인 팝업의 동기 게이트 — 빠지면 404 로 막혀 `permissionBroker` 모달이 안 뜬다.
  '/api/permission-check',
  '/api/codex-tool-check',
  '/api/codex-progress',
  '/api/ask-user-question',
  '/api/task-edges/dispatch',
  // §4 — 커스텀/스폰 에이전트의 작업 신고(did/userActions).
  '/api/agent-report',
  // §4 (CLI 사양 추종) — 에이전트 자율 컨텍스트 압축 요청("대기표에 적기"까지).
  '/api/agent-compact',
  // §5.26 (K-a) ⓑ — 에이전트의 결정·금지 신고(세션 장부). 지시 원문은 사람 입력에서만 적힌다.
  '/api/agent-ledger',
  // §5.26 (L) — 자기 탭 계보의 옛 대화록 되찾기(읽기 전용 · 서버가 계보에서 지은 파일만).
  '/api/agent-recall',
  // §5.5 #17-27 ⑮ (i) — IDE 웹 페이지 판 조작만. 판 신고·응답은 화면 전용이라 열지 않는다(결과를 지어내지 못하게).
  '/api/preview-control',
  // §4 — 질문·검수·번호 목록 카드, §7.11 서버 iframe 신고.
  '/api/agent-questions',
  '/api/agent-review',
  '/api/agent-list',
  '/api/agent-iframe',
  // §4 (CMD 터미널 ⑥) — 임베디드 PTY 제어. `/api/cmd/send` 는 prefill 까지만, 개행(Enter)은 보내지 않는다(§4 ToS 합법선).
  '/api/cmd/send',
  '/api/cmd/read',
  '/api/cmd/wait',
  // §5.14 — 플레이 버블 실행 레시피 등록만(기동은 사용자 버튼).
  '/api/play-recipe',
  // §4 — statusLine 사용량 수집기 · 서브에이전트 행 수집기.
  '/api/rate-limits',
  '/api/subagent-statusline',
]);

/** Procedure feedback is session-scoped server-side. Settings/deletion remain UI-only. */
const AUTO_GOAL_AGENT_PATHS = new Set([
  '/api/auto-goal/context', '/api/auto-goal/review', '/api/auto-goal/assess', '/api/auto-goal/outcome',
]);

export function isIngressPathAllowed(method: string | undefined, path: string): boolean {
  if (EXACT_PATHS.has(path)) return true;
  if (isVerificationToolIngress(method, path)) return true;
  // §5.3 #10-2 (위임 결과 복구) — 끊긴 뒤 결과를 다시 받는 조회와 취소.
  if (path.startsWith('/api/task-edges/dispatch/')) return true;
  // §5.3 #10-2 — 하네스 빌더 구축 경로(버블·엣지·설정·kickoff).
  if (path === '/api/create-custom-agent' || path === '/api/task-edges'
    || path.startsWith('/api/agent-config/') || path.startsWith('/api/commands/')) return true;
  // §5.13 (P) — 내부 앱 REST. 모든 앱이 `/api/app/<id>/…` 아래라 앱 이름을 여기 적지 않는다.
  if (path.startsWith('/api/app/')) return true;
  // §5.4 #36 (C) — 앱 노드에 결과 파일을 담는 POST `/output` 만. 노드를 만들고·옮기고·지우는 손은 사용자의 것.
  if (method === 'POST' && path.startsWith('/api/app-bubbles/') && path.endsWith('/output')) return true;
  // §5.5 #17-17 — 세션 목표 진행률 신고만. 목표 문장을 고치는 PUT/DELETE 는 열지 않는다(목표는 사용자의 것).
  if (path.startsWith('/api/session-goal/') && path.endsWith('/progress')) return true;
  // §5.3 #10-4 · #10-6 (F)(G) — 지휘자의 계획 신고·규칙 조각 읽기·한 번에 등록. 켬/끔·세부 설정은 열지 않는다.
  if (path.startsWith('/api/orchestra/runs/') && (path.endsWith('/plan')
    || (method === 'GET' && path.endsWith('/rules'))
    || (method === 'POST' && path.endsWith('/formation')))) return true;
  // §4 엔진 다리 — 우리가 띄운 claude 세션에 실린 모드의 신고. 상태 조회(GET)는 렌더러 전용.
  if (method === 'POST' && path === '/api/engine-bridge') return true;
  if (method === 'POST' && AUTO_GOAL_AGENT_PATHS.has(path)) return true;
  return false;
}

export const INGRESS_NOT_FOUND_TEXT =
  'Vibisual hook listener — only hook ingest, edge dispatch, harness-builder construction routes and /health are served here.';
