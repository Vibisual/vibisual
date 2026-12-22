/**
 * §3.6 「승인 게이트·프롬프트 주입도 HTTP 로」 — 권한 창구 답 → PreToolUse 훅 출력의 유일한 변환.
 * `handler.mjs`(command 경로)와 데스크톱 훅 입구(HTTP 경로)가 같이 쓴다 — 두 벌이면 거부 문구가 갈라진다.
 * 의존성 없는 순수 함수만 둔다(앱 리소스 `out/hooks/lib/` 로 복사돼 시스템 Node 로도 돈다).
 */

/** `/api/hook-event` 에 이 헤더가 달린 `PreToolUse` 는 추적이 아니라 승인 게이트다. */
export const HOOK_GATE_HEADER = 'x-vibisual-hook-gate';
export const HOOK_GATE_PRE_TOOL_USE = 'pre-tool-use';
/** 입구가 게이트를 처리했다는 응답 표시 — 없으면 `handler.mjs` 가 종전 두 번 왕복으로 떨어진다. */
export const HOOK_GATE_HANDLED = 'handled';
export const PARENT_AGENT_ID_HEADER = 'x-vibisual-parent-agent-id';
export const SUBAGENT_ID_HEADER = 'x-vibisual-subagent-id';

/**
 * 훅이 명시 allow 로 덮지 않고 CLI 에 맡기는 통과 reason 집합.
 * `codex-app-hook` — §5.25 (H) 코덱스 버블의 권한은 앱이 턴마다 싣는 훅이 따로 판정한다(전역 코덱스 훅은 비켜 선다).
 * `cli-auto-classifier` — §4 (2-a) ⑤ 명시 allow 는 auto 분류기를 건너뛴다(2.1.339 실측). 비켜 서야 분류기가 판정한다.
 */
export const SERVER_PASSTHROUGH_REASONS = new Set(['not-managed', 'view-only-agent', 'codex-app-hook', 'cli-auto-classifier']);

/**
 * §3.7 빠른 길 — 입구가 같은 세션의 다음 호출에 그대로 다시 써도 되는 "비켜 선다" 답.
 * 둘 다 세션이 우리 커스텀 버블에 묶이지 않았다는 뜻이라 도구·입력과 무관하다(자물쇠는 입구가 따로 본다).
 */
export const CACHEABLE_PASSTHROUGH_REASONS = new Set(['not-managed', 'view-only-agent']);

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 훅 입력 + 귀속 id → `/api/permission-check` 본문. 빈 id 는 "없음"(풀리지 않은 env 는 빈 문자열이 된다). */
export function buildPermissionCheckBody(payload, ids) {
  return {
    sessionId: payload.session_id,
    subAgentId: nonEmpty(ids?.subAgentId),
    parentAgentId: nonEmpty(ids?.parentAgentId),
    toolName: payload.tool_name,
    toolInput: payload.tool_input ?? {},
    cwd: payload.cwd,
    // §5.3 #12-3 — 코덱스 훅에만 있는 필드. 전역 코덱스 훅이 이 핸들러를 부를 때 서버가 엔진을 가른다
    //   (코덱스는 `ask` 를 지원하지 않아 자물쇠를 거부로 답해야 한다).
    ...(typeof payload.turn_id === 'string' && payload.turn_id ? { turnId: payload.turn_id } : {}),
    // §4 (2-a) ⑥ — CLI 의 실제 권한 모드. auto 를 못 쓰는 세션은 CLI 가 말없이 Manual 로 시작해 이 값이 'default' 다.
    ...(typeof payload.permission_mode === 'string' && payload.permission_mode ? { cliPermissionMode: payload.permission_mode } : {}),
  };
}

/** 훅 입력 + 귀속 id → `/api/ask-user-question` 본문. */
export function buildAskUserQuestionBody(payload, ids) {
  return {
    sessionId: payload.session_id,
    subAgentId: nonEmpty(ids?.subAgentId),
    parentAgentId: nonEmpty(ids?.parentAgentId),
    toolInput: payload.tool_input ?? {},
  };
}

/**
 * §5.3 #12-1 — `deny` → deny + reason · 비켜 서는 `allow`(관할 외 · auto 분류기 위임) → `{continue:true}` · 그 밖의 관할 안 `allow` → 명시적 allow
 * (`claude -p` 의 default 모드는 ask 도구를 자동 deny 해 `{continue:true}` 면 막힌다) · `ask`(§5.3 #12-3 자물쇠 · 관할 외 세션) → ask + reason(그 CLI 의 승인 창).
 * allow 의 reason 은 비운다(무엇을 눌렀는지는 클라가 `permission_resolved` 로 그린다). 답이 없거나 모르는 답 → `{continue:true}`.
 */
export function mapPermissionAnswer(data) {
  if (!data || typeof data !== 'object') return { continue: true };

  // §5.3 #12-3 — 자물쇠에 닿은 관할 밖 세션. 우리 팝업 대신 **그 CLI 자신의 승인 창**을 띄운다
  //   (bypassPermissions 에서도 뜬다 — 2.1.291 실측). 답할 사람이 없는 `-p` 실행이면 CLI 가 거부하고
  //   모델이 이 사유를 읽는다.
  if (data.decision === 'ask') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: typeof data.message === 'string' && data.message
          ? data.message
          : 'Vibisual lock: this path is locked by the user, so this access needs their approval.',
      },
    };
  }

  if (data.decision === 'deny') {
    const reason = data.reason === 'timeout'
      ? 'USER PERMISSION DECISION: DENY (auto). No response within 60s in the Vibisual approval popup, so it was auto-denied (safe default). This tool was blocked and NOT executed. Tell the user verbatim that their permission decision was recorded as "DENY (timed out, no response)", then stop and ask how they want to proceed.'
      // §4 (CLI 사양 추종) — permissionMode='dontAsk' 정책 거부. 팝업은 뜨지도 않았으므로
      //   "사용자가 Deny 를 눌렀다"고 말하면 거짓이 된다 — 정책 때문임을 그대로 알린다.
      : data.reason === 'dont-ask'
      ? 'PERMISSION POLICY: DENY. This agent runs in permission mode "dontAsk" (do not prompt; deny anything not pre-approved), so the tool was blocked WITHOUT asking the user. No one pressed anything. Tell the user which tool was blocked and that the agent\'s permission mode must be changed (or the command pre-approved) to run it. Do not retry the same tool.'
      // §5.3 #12-1-B — 카드가 답을 받기 전에 닫혔다(에이전트 중지 등). 아무도 누르지 않았다.
      : data.reason === 'cancelled'
      ? 'PERMISSION REQUEST CANCELLED. The Vibisual approval popup was closed before anyone answered (the agent was stopped), so this tool was NOT executed. No one pressed Allow or Deny. Do not retry the tool; stop and wait for the user\'s next instruction.'
      // §5.3 #12-1-B — 이 에이전트의 금지 목록(disallowedTools)에 있는 도구. 팝업은 뜨지 않았다.
      : data.reason === 'disallowed'
      ? 'PERMISSION POLICY: DENY. This tool is on this agent\'s disallowed-tools list in Vibisual, so it was blocked WITHOUT asking the user. Do not retry this tool; use a different approach, or tell the user it must be removed from the disallowed list in the agent settings.'
      // §5.4 #36 (C) — 앱 노드에 이어진 세션의 연결 강제. 어디로 가야 하는지는 서버가 문구에 싣는다.
      : data.reason === 'app-link' && typeof data.message === 'string' && data.message
      ? data.message
      // §5.3 #12-3 — 자물쇠 거부(묻지 않는 모드 · ask 를 못 쓰는 엔진). 어느 경로가 잠겼는지는 서버가 문구에 싣는다.
      : data.reason === 'locked'
      ? (typeof data.message === 'string' && data.message
        ? data.message
        : 'Vibisual lock: this path is locked by the user, so this tool was blocked and NOT executed. Ask the user to unlock it in Vibisual if access is needed. Do not retry it or work around it with another command.')
      : `USER PERMISSION DECISION: DENY. The user pressed "Deny" in the Vibisual approval popup. This tool was blocked and NOT executed.${data.reason ? ` User note: ${data.reason}.` : ''} In your reply, state this explicitly to the user — e.g. 'You selected: Deny — the command was not run.' Do not retry the tool unless the user explicitly asks.`;
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
  }

  if (data.decision === 'allow') {
    // 관할 외(메인 Claude Code 세션을 우리가 가로채면 안 됨)·auto 분류기 위임 — CLI 자체 판정에 맡긴다.
    if (SERVER_PASSTHROUGH_REASONS.has(data.reason)) {
      // §5.4 #36 (C) — 비켜 서도 안내는 싣는다. 판정 칸 없는 답은 분류기를 건너뛰지 않는다(2.1.339 실측).
      if (typeof data.additionalContext === 'string' && data.additionalContext) {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: data.additionalContext } };
      }
      return { continue: true };
    }
    // 관할 안 — print 모드 default 가 자동 deny 로 떨어지지 않도록 명시적 allow.
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        // §5.4 #36 (C) — 연결된 앱 안내. 세션당 한 번만 온다.
        ...(typeof data.additionalContext === 'string' && data.additionalContext ? { additionalContext: data.additionalContext } : {}),
      },
    };
  }

  // 알 수 없는 decision — CLI 자체 권한 처리에 맡긴다.
  return { continue: true };
}

/**
 * §5.3 #12-2 — `claude -p` 는 tool_result 회신 채널이 없어 deny 하고, 고른 답을 `permissionDecisionReason` 으로 모델에 전한다.
 * `answer`·`timeout` → deny + reason · `reject`(view-only / not-managed / invalid-input)·답 없음 → {continue:true}.
 */
export function mapAskUserQuestionAnswer(data) {
  if (!data || typeof data !== 'object') return { continue: true };

  if (data.decision === 'answer') {
    const answers = Array.isArray(data.answers) ? data.answers : [];
    const lines = answers.map((a, i) => {
      const q = typeof a?.question === 'string' ? a.question : `Question ${i + 1}`;
      const labels = Array.isArray(a?.selectedLabels) ? a.selectedLabels : [];
      const labelStr = labels.map((l) => `"${String(l).replace(/"/g, '\\"')}"`).join(', ') || '(no selection)';
      const notePart = typeof a?.note === 'string' && a.note ? ` (note: ${a.note})` : '';
      return `Q${i + 1} "${q}": ${labelStr}${notePart}`;
    });
    const body = lines.length > 0 ? lines.join('\n') : '(no answers)';
    const reason = `USER ANSWERED via Vibisual:\n${body}\n\nTreat these as the user's answers to your AskUserQuestion call. The tool itself was intercepted and did NOT execute — do not retry it. Continue based on these answers.`;
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
  }

  if (data.decision === 'timeout') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'USER DID NOT ANSWER your AskUserQuestion within 60s in the Vibisual IDE card. Proceed with your best judgment or ask the user differently. Do not retry AskUserQuestion immediately.',
      },
    };
  }

  // reject (not-managed / view-only / invalid-input) → CC 기본 처리 위임
  return { continue: true };
}

/**
 * 입구가 이 답을 같은 세션의 다음 호출에 재사용해도 되는가 — 재사용할 reason 을, 아니면 null.
 * 안내(`additionalContext`)가 실린 답은 세션당 한 번이라 재사용하면 안내가 사라진다.
 */
export function cacheablePassthroughReason(data) {
  if (!data || typeof data !== 'object' || data.decision !== 'allow') return null;
  if (!CACHEABLE_PASSTHROUGH_REASONS.has(data.reason)) return null;
  if (typeof data.additionalContext === 'string' && data.additionalContext) return null;
  return data.reason;
}
