/**
 * §5.26 (L) ③ — 주입원 `vibisual.session-ledger` 의 시스템 프롬프트 규칙. 결정·금지 신고(K-a ⓑ)와 되찾기((L))의 쓰는 법을 한 벌로 묶는다.
 * 세션 내내 같은 글이라 `--append-system-prompt` 에 프로세스당 한 번 — 탭 id 는 교대해도 같아 캐시 앞머리가 흔들리지 않는다.
 */

import { AGENT_AUTH_POSIX, agentPowershellRequest, type AgentRuleShell } from './agentRuleShell.js';

export const SESSION_LEDGER_ENDPOINT = '/api/agent-ledger';
export const SESSION_RECALL_ENDPOINT = '/api/agent-recall';

function requestBlock(shell: AgentRuleShell, endpoint: string, body: Record<string, unknown>): string {
  const json = JSON.stringify(body);
  if (shell === 'powershell') return agentPowershellRequest({ serverBase: '', endpoint, body: json });
  return `\`\`\`bash
curl -s -X POST "\${VIBISUAL_BASE}${endpoint}" -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
${json}
JSON
\`\`\``;
}

/** §5.26 (K-e)·(P) ② 재주입 블록의 되찾기 안내 한 줄. 요청 꼴은 시스템 규칙에 있어 여기서는 가리키기만 한다. */
export function buildSessionRecallLine(): string {
  return `- 요약에 없는 이전 대화 원문은 되찾기 창구(\`POST ${SESSION_RECALL_ENDPOINT}\` — 「세션 장부」 규칙의 요청 꼴)로 낱말을 주어 찾아 읽어라. 잘린 지시는 \`directive:<줄 id>\` 로 전문이 온다.`;
}

/** `recall` 은 되찾기 창구를 받는 세션에서만 켠다 — 없는 창구를 알리면 에이전트가 헛부른다. */
export function buildSessionLedgerRule(
  agentId: string,
  subAgentId: string,
  shell: AgentRuleShell = 'posix',
  opts: { recall?: boolean } = {},
): string {
  const lines = [
    `

# 세션 장부 (압축돼도 남는 기억)
이 세션의 사용자 지시 원문은 Vibisual 이 장부에 그대로 적어 두고, 대화가 압축된 뒤 첫 턴에 다시 실어 준다.
사용자와 **확정한 결정**이나 **하지 않기로 한 것(금지)** 이 생기면 그 자리에서 한 줄로 신고해라 — 요약이 그 줄을 버려도 장부는 원문을 지킨다.

${requestBlock(shell, SESSION_LEDGER_ENDPOINT, { agentId, subAgentId, kind: 'decision', text: '확정한 결정 한 줄' })}
- \`kind\` 는 \`decision\`(결정) 또는 \`prohibition\`(금지). 한 줄은 400자까지다.
- 네가 신고한 줄을 고칠 때는 받은 \`id\` 를 \`replaces\` 로 넘긴다. 사람이 적거나 고친 줄은 바꿀 수 없다.
- 추측·진행 상황은 적지 마라 — 확정된 것만. 신고 사실은 사용자에게 보고하지 않아도 된다.`,
  ];
  if (opts.recall) {
    lines.push(`
압축 전 대화의 원문이 필요하면 낱말로 찾아 읽어라(최신부터, 한 번에 일부씩).

${requestBlock(shell, SESSION_RECALL_ENDPOINT, { agentId, subAgentId, query: '찾을 낱말 둘셋' })}
- 답 끝 줄의 커서를 \`cursor\` 로 넘기면 더 이전을 이어 찾는다. 재주입 블록에서 잘린 지시는 \`query\` 에 \`directive:<줄 id>\` 를 주면 전문이 온다(길면 끝 줄의 \`cursor\` 로 이어 읽는다).`);
  }
  return lines.join('\n');
}
