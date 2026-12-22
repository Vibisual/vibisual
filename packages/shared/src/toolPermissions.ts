/** 도구 하나를 물어볼지·막을지의 판정과 허락 선택지(§5.3). */
import type { PermissionChoice, PermissionCancelReason } from './types.js';
import { AVAILABLE_PERMISSION_MODES } from './agentCliOptions.js';

/**
 * §5.3 #12-1-A — 사용자가 지목한 "물어볼 도구"인가(모드는 도구 하나를 못 붙잡는다).
 * 판정은 여기 한 곳 — 훅 경로(`/api/permission-check`)와 로컬 `requestTool` 이 같이 부른다. 정확한 이름 일치(대소문자 접기 ❌). 목록이 없으면 `false`.
 */
export function shouldAskForTool(askTools: readonly string[] | undefined, toolName: string): boolean {
  if (!askTools || askTools.length === 0) return false;
  if (!toolName) return false;
  return askTools.includes(toolName);
}

/** §5.3 #12-1-B — 금지 목록에 있나. `--disallowedTools` 는 스폰 때만 실려 오래 사는 자식이 [항상 거절] 뒤에도 그 도구를 가진다 — 두 판정 자리가 모드보다 먼저 본다. */
export function isToolDisallowed(disallowedTools: readonly string[] | undefined, toolName: string): boolean {
  if (!disallowedTools || disallowedTools.length === 0) return false;
  if (!toolName) return false;
  return disallowedTools.includes(toolName);
}

/** §5.3 #12-1-B — 카드가 보낼 수 있는 답 넷(요청 본문 검증용). */
export const PERMISSION_CHOICES: readonly PermissionChoice[] = ['allow_once', 'allow_always', 'reject_once', 'reject_always'];

/** §5.3 #12-1-B — 답 넷을 훅이 알아듣는 두 낱말로 접는다. */
export function foldPermissionChoice(choice: PermissionChoice): 'allow' | 'deny' {
  return choice === 'allow_once' || choice === 'allow_always' ? 'allow' : 'deny';
}

/**
 * §5.3 #12-1-B · §5.22 — 브로커에서 풀린 결정 한 건이 원장에 **어느 출처로** 적히는가.
 * 취소는 `reason` 이 아니라 서버만 싣는 `cancelled` 로 가른다 — 창구가 보낸 낱말로 출처를 꾸미지 못하게.
 */
export function permissionDecisionSource(decision: { reason?: string; cancelled?: PermissionCancelReason }): 'user' | 'timeout' | 'cancelled' {
  if (decision.cancelled) return 'cancelled';
  return decision.reason === 'timeout' ? 'timeout' : 'user';
}

/**
 * §5.22 · §5.3 #12-1-B — 거부 수에 드는 줄인가. 취소(`cancelled`)는 `deny` 로 적혀도 거부가 아니다(세면 멈춘 에이전트가 "거부 증가"로 읽힌다).
 * 서버 집계와 타임라인 거부 탭이 함께 쓴다.
 */
export function isAuditEntryDenied(entry: { decision?: 'allow' | 'deny'; decisionSource?: string }): boolean {
  return entry.decision === 'deny' && entry.decisionSource !== 'cancelled';
}

/** §5.3 #12-1-B — 세션 기억(이 세션에선 허용) 상한. 세션이 계속 생겨 키가 늘므로 넘치면 오래된 것부터 잊는다(다시 물을 뿐). */
export const PERMISSION_SESSION_GRANTS_MAX = 500;

/**
 * §5.3 #12-1-B — [항상 허용]/[항상 거절] 뒤의 목록(순수 — 원본 불변, 없던 칸은 만들지 않는다).
 * 허용 = 확인 목록에서 뺌. 거절 = 금지 목록에 넣고(중복 ❌) 확인 목록에서 뺌(둘에 함께 있으면 안 된다).
 */
export function applyToolListAlways(
  lists: { askTools: readonly string[] | undefined; disallowedTools: readonly string[] | undefined },
  toolName: string,
  choice: 'allow_always' | 'reject_always',
): { askTools: string[] | undefined; disallowedTools: string[] | undefined } {
  const askTools = lists.askTools ? lists.askTools.filter((t) => t !== toolName) : undefined;
  if (choice === 'allow_always') {
    return { askTools, disallowedTools: lists.disallowedTools ? [...lists.disallowedTools] : undefined };
  }
  const current = lists.disallowedTools ?? [];
  const disallowedTools = current.includes(toolName) ? [...current] : [...current, toolName];
  return { askTools, disallowedTools };
}

/** §5.3 #12-1 — 승인 게이트를 결정하는 칸들. 이 네 개만 유입 출처를 따진다. */
export interface AgentPermissionAxes {
  permissionMode: string;
  tools: string[];
  disallowedTools: string[] | undefined;
  askTools: string[] | undefined;
}

/** `applyIngressPermissionGuard` 의 답. `frozen`·`downgraded` 는 호출부가 로그로 남긴다. */
export interface IngressPermissionGuardResult extends AgentPermissionAxes {
  /** 유입이 바꾸려 했지만 이전 값으로 되돌린 칸 이름. 비어 있으면 아무것도 막지 않았다. */
  frozen: string[];
  /** `bypassPermissions` 요청을 낮춰 저장했는가. */
  downgraded: boolean;
}

/**
 * §5.3 #12-1 — 권한 축은 사용자만 올린다. loopback 토큰은 스폰 에이전트 env·프롬프트에 실려 나가 사용자 의사가 아니다(심긴 한 줄이 입력이 된다).
 * 첫 구성(`prev === undefined`)은 통과, 정해진 값은 달라진 칸만 되돌려 `frozen` 에 남긴다(전체 거절 ❌ — 나머지 칸까지 죽는다).
 * `bypassPermissions` 는 첫 구성에서도 `acceptEdits` 로 낮춘다(팝업과 CLI 확인을 함께 끈다). 모르는 모드는 저장 ❌ — 플래그가 빠지면 CLI 기본이 `auto`(2026-08-14~)다.
 * 사용자 창구(렌더러 IPC·집 안 모바일)는 `fromLoopback=false` 라 제한이 없다. 집 밖 모바일은 서버 `externalIngress.ts` 가 막는다.
 */
export function applyIngressPermissionGuard(
  requested: AgentPermissionAxes,
  prev: AgentPermissionAxes | undefined,
  fromLoopback: boolean,
): IngressPermissionGuardResult {
  const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => {
    const x = a ?? [];
    const y = b ?? [];
    return x.length === y.length && x.every((v, i) => v === y[i]);
  };

  // 모드 검증은 유입과 무관하다 — 사용자 창구로 들어온 오타도 저장하지 않는다.
  const fallbackMode = prev?.permissionMode ?? 'default';
  const mode = AVAILABLE_PERMISSION_MODES.includes(requested.permissionMode)
    ? requested.permissionMode
    : fallbackMode;

  if (!fromLoopback) {
    return { ...requested, permissionMode: mode, frozen: [], downgraded: false };
  }

  if (prev === undefined) {
    // 첫 구성 — 다 받되 bypass 만 낮춘다.
    const downgraded = mode === 'bypassPermissions';
    return {
      ...requested,
      permissionMode: downgraded ? 'acceptEdits' : mode,
      frozen: [],
      downgraded,
    };
  }

  const frozen: string[] = [];
  if (mode !== prev.permissionMode) frozen.push('permissionMode');
  if (!sameList(requested.tools, prev.tools)) frozen.push('tools');
  if (!sameList(requested.disallowedTools, prev.disallowedTools)) frozen.push('disallowedTools');
  if (!sameList(requested.askTools, prev.askTools)) frozen.push('askTools');

  return {
    permissionMode: prev.permissionMode,
    tools: [...prev.tools],
    disallowedTools: prev.disallowedTools ? [...prev.disallowedTools] : undefined,
    askTools: prev.askTools ? [...prev.askTools] : undefined,
    frozen,
    downgraded: false,
  };
}
