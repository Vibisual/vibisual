/** 에이전트에게 주는 카드 신고 지침(§4). */
import type { AgentFeedback } from './types.js';
import {
  AGENT_FEEDBACK_DIGEST_MAX,
  REVIEW_VERIFICATION_FIELDS,
  AGENT_CARD_COMPLETION_BOUNDARY,
  AGENT_CARD_STORAGE_RULE,
  AGENT_CARD_DELIVERY_RULES,
} from './agentReports.js';

/** §4 — 좋아요/싫어요를 `# Past User Feedback` 블록으로 매 턴 contextSummary 에 붙인다(싫어요+사유가 먼저). 없으면 빈 문자열. */
export function buildAgentFeedbackBlock(feedbacks: AgentFeedback[]): string {
  if (feedbacks.length === 0) return '';
  const recent = [...feedbacks]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, AGENT_FEEDBACK_DIGEST_MAX);
  const downs = recent.filter((f) => f.verdict === 'down');
  const ups = recent.filter((f) => f.verdict === 'up');
  const lines: string[] = [];
  if (downs.length > 0) {
    lines.push('사용자가 **싫어요**를 준 과거 작업 (같은 실수를 반복하지 마라):');
    for (const f of downs) {
      const what = f.summary.slice(0, 3).join(' / ');
      lines.push(`- ${what}${f.reason ? ` — 사유: ${f.reason}` : ''}`);
    }
  }
  if (ups.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('사용자가 **좋아요**를 준 과거 작업 (이런 방식을 유지하라):');
    for (const f of ups) {
      const what = f.summary.slice(0, 3).join(' / ');
      lines.push(`- ${what}${f.reason ? ` — ${f.reason}` : ''}`);
    }
  }
  return `\n\n# Past User Feedback\n이 프로젝트에서 사용자가 너(이 에이전트)의 과거 작업 결과에 남긴 평가다. 작업 방식 선택에 반영하라.\n${lines.join('\n')}`;
}

/**
 * §4 — CMD 에이전트 카드 신고 마커. 인터랙티브 claude 는 loopback 포트/토큰을 몰라, 이 마커 줄을 찍으면 IDE 터미널 뷰가 카드 엔드포인트로 보낸다.
 * 마커가 있어야 평소 출력의 JSON 을 카드로 오인하지 않는다.
 */
export const VIBISUAL_CARD_SENTINEL = '::VIBISUAL-CARD::';

/** §4 — CMD 에이전트 카드 신고 지시문(`prepareInteractiveRulesDir` 가 CLAUDE.md 에 붙인다). 보내는 조건은 curl 판본과 같게 유지한다. */
export const CMD_CARD_GUIDE_KINDS = ['report', 'questions', 'review', 'list', 'iframe'] as const;
export type CmdCardGuideKind = typeof CMD_CARD_GUIDE_KINDS[number];

function cmdCardKindRules(kind: CmdCardGuideKind): string {
  const S = VIBISUAL_CARD_SENTINEL;
  const rules: Record<CmdCardGuideKind, string> = {
    report: `1) 작업 신고 — **사용자가 직접 해야 할 일(\`userActions\`: 빌드 실행·에디터 조작·외부 승인 등)이 실제로 생긴 완료**에서만.
\`\`\`bash
echo '${S}{"kind":"report","did":["완료한 일 1","완료한 일 2"],"userActions":["사용자가 직접 해야 할 일 1"],"nextSteps":["다음 단계 1"]}'
\`\`\`
- \`userActions\` 가 비면 보내지 마라. 접수 성공 확인 시에만 \`did\`/\`userActions\`/\`nextSteps\` 목록을 자연어 본문에 다시 나열하지 마라.`,
    questions: `2) 사용자 질문 — 필요한 승인·사용자만 아는 값·의도로 막혔을 때만. 먼저 실행하는 판단은 이미 승인된 작업 범위 안에서만 한다. 질문과 독립적인 승인된 작업은 계속하되, 필요한 승인·입력에 의존하는 작업은 답을 받을 때까지 실행하지 마라. 질문은 짧게, 배경은 \`note\`. \`prompts\` 는 사용자가 골라 보낼 답을 1인칭으로 **질문마다 2~4개 — 비우지 마라**. 선택형은 실제 대안을 모두 포함하라(A/B 질문에 A만 금지). 의도를 물어도 그럴듯한 답을 초안으로, 비밀값은 지어내지 말고 주는 방법을 답으로.
\`\`\`bash
echo '${S}{"kind":"questions","items":[{"question":"여기서 배포는 테스트 환경인가요, 운영 환경인가요?","header":"대상 환경","prompts":["나는 테스트 환경을 뜻했어.","나는 운영 환경을 뜻했어."]}]}'
\`\`\``,
    review: `3) 검수 요청 — 사용자가 **지시한 작업(버그 수정·기능 변경 등)을 완료**해, 결과 검수가 필요한 보고에서만.
\`\`\`bash
echo '${S}{"kind":"review","purpose":"빈 목록의 상태를 쉽게 구분하도록 안내한다.","changes":["빈 목록에 안내 문구를 표시"],"checkpoints":["항목을 모두 지우고 안내 문구 확인"],"changedFiles":["src/List.tsx"],"reportedChecks":["pnpm test"],"unverified":["모바일 실기기 표시 — 기기 미연결"]}'
\`\`\`
- \`changes\` 가 비면 보내지 마라.
${REVIEW_VERIFICATION_FIELDS}
- stdout 마커에는 서버 실행 기록이 연결되지 않아 신고한 검사도 미검증으로 표시된다.`,
    list: `4) 번호 목록 — 답변에 **여러 항목의 번호/순서 목록**(나열·체크리스트·단계 목록)을 담을 때만. 번호는 IDE 가 매기니 항목 텍스트만.
\`\`\`bash
echo '${S}{"kind":"list","title":"플레이어에게 표시할 것","items":["크로스헤어","인벤토리 바","현장 위험도"]}'
\`\`\`
- \`items\` 가 비거나 1개면 보내지 마라.`,
    iframe: `5) 서버 iframe — 사용자가 **브라우저로 열어볼 로컬 서버**(dev/정적/게임 프리뷰 등)를 띄웠을 때만. \`url\` 은 포트+경로 포함 정확한 주소. IDE 가 그 URL 로 프리뷰 버블을 띄운다.
\`\`\`bash
echo '${S}{"kind":"iframe","url":"http://127.0.0.1:8777/index.html"}'
\`\`\`
- 서버가 실제로 응답하는 걸 확인한 뒤 보내라(살아있는 서버만 버블이 뜬다). 같은 URL 재신고해도 중복 버블은 안 생긴다.
- iframe은 카드 \`id\`를 반환하지 않는다. \`ok:true\`는 요청 접수이며 비동기 프리뷰 생성 완료를 뜻하지 않는다. 아래 카드용 고정 종료 문장 대신 일반 답변에 확인한 URL을 안내한다.`
  };
  return rules[kind];
}

function buildCmdCardGuideTriggers(guideDir: string): string {
  return `

# Vibisual CMD 카드
카드는 최종 보고 형식이다. 승인된 작업·검증을 먼저 마친다. 질문과 독립적인 승인 작업은 계속하고, 답에 의존하는 작업은 기다린다.
아래 조건이 생기면 **전송 전에** \`${guideDir}\`의 common.md와 <종류>.md를 한 번의 Read로 함께 읽고 따른다. 이미 읽은 규칙이 문맥에 남아 있으면 재사용하고, 유실되면 다시 읽는다. 다른 종류는 미리 읽지 마라.
- \`report\`: 내가 대신 못 해 사용자가 직접 해야 할 일이 있는 완료 보고.
- \`questions\`: 이미 승인된 일을 되묻지 말고, 사용자 승인·값·의도 없이는 진행할 수 없는 질문.
- \`review\`: 지시한 수정·기능 변경을 끝내 결과 확인이 필요할 때. 직접 손댈 일이 있으면 report만.
- \`list\`: 답변의 번호·순서 목록이 2개 이상일 때.
- \`iframe\`: 브라우저로 열 로컬 서버를 띄우고 실제 응답을 확인했을 때.
단순 완료·일상 대화·조사 답변만으로 report/review를 보내지 마라. 짧은 결론을 먼저 쓰고 보고의 마지막 동작으로 한 번만 보낸다. 한 턴에 카드는 하나다.
전송은 환경변수 HTTP 우선, 없으면 \`${VIBISUAL_CARD_SENTINEL}\` 마커다. 가이드 읽기·전송 실패나 접수 미확인이면 결과·질문·확인 방법을 일반 답변으로 전달한다.`;
}

/** Field guides share one transport document so using another card does not repeat it. */
export function buildCmdCardGuide(kind: CmdCardGuideKind): string {
  return `# ${kind}
HTTP: \`/api/agent-${kind}\` (common.md의 <엔드포인트> = agent-${kind}).
${cmdCardKindRules(kind)}
`;
}

export function buildCmdCardCommonGuide(): string {
  return `# Vibisual CMD 카드 — 공통
카드는 최종 보고 형식이지 작업 종료 조건이 아니다. 승인된 작업·검증을 먼저 마치고 중간 답변·작업 범위를 줄이지 마라.
한 턴에 카드는 하나다. 직접 손댈 일이 있으면 작업 신고 우선이다. 짧은 결론 1~2문장을 먼저 쓰고 보고의 마지막 동작으로 1회 전송한다.
카드는 작업 결과·실행 권한을 바꾸지 않으며 화면 표시·세션 복원을 위해 저장된다. 기억 관련 필드는 신고 기록에만 보존하며 별도 기억 생성·평가에 쓰지 않는다.

## 전송 — HTTP 우선, 환경변수가 없을 때만 마커
\`VIBISUAL_HOOK_TOKEN\`이 있으면 아래 HTTP 요청을 쓴다. 신원·주소·토큰은 현재 터미널 환경변수 그대로 사용한다. <엔드포인트>와 생략부(...)는 종류 문서의 값·필드로 교체하고, \`kind\`는 HTTP 본문에 넣지 않는다.
\`\`\`bash
curl -sS --fail-with-body -X POST "http://127.0.0.1:$VIBISUAL_HOOK_PORT/api/<엔드포인트>" \\
  -H "x-vibisual-hook-token: $VIBISUAL_HOOK_TOKEN" -H 'Content-Type: application/json' --data-binary @- <<JSON
{"agentId":"$VIBISUAL_AGENT_ID","subAgentId":"$VIBISUAL_SUB_AGENT_ID", ...}
JSON
\`\`\`
\`VIBISUAL_HOOK_TOKEN\`이 없으면 종류 문서의 예시대로 stdout에 \`${VIBISUAL_CARD_SENTINEL}\`와 JSON을 한 줄로 인쇄한다(마커 바로 뒤 \`{\`, 개행 금지). HTTP와 마커를 함께 보내지 마라. 토큰 헤더가 없으면 401이며, 마커 인쇄나 도구 실행 성공만으로는 접수를 확인할 수 없다.
다음 접수 확인·종료 규칙은 작업·질문·검수·번호 목록 카드에 적용한다(iframe 제외).
- 접수 성공은 HTTP 2xx 응답의 \`ok:true\`와 카드 \`id\`, 또는 실제 화면 표시로 확인한다. 성공 확인 후에만 "카드를 확인해 주세요." 한 문장으로 끝낸다(사용자 언어). 목록 재나열·발송 사실 보고 금지. 본문을 비우지 마라.
- 실패·시간 초과·성공 여부 불명확 시에는 고정 문장·중복 금지를 적용하지 말고 완료 내용·남은 일·필요한 사용자 조치·질문·확인 방법을 일반 답변으로 전달한다. "no visible output" 재촉에도 같다.
iframe은 위 종료 규칙에서 제외한다. 종류 문서대로 일반 답변에 확인한 URL을 안내한다. 실패·미확인도 일반 답변으로 전달한다.
`;
}

/** No guide directory means the complete inline protocol remains available. */
export function buildCmdCardProtocolRules(guideDir?: string): string {
  if (guideDir) return buildCmdCardGuideTriggers(guideDir);
  const S = VIBISUAL_CARD_SENTINEL;
  return `

# Vibisual 카드 신고 (터미널 한 줄 — 인터랙티브 CMD 전용)
${AGENT_CARD_COMPLETION_BOUNDARY}
너는 Vibisual IDE 안의 인터랙티브 터미널에서 돈다. 사용자에게 **작업 신고 / 질문 / 검수 요청** 카드를 띄우려면
**터미널 stdout 에 \`${S}\` 로 시작하는 한 줄을 인쇄**하면 된다(예: Bash 도구로 \`echo\`). 그 줄은 IDE 가 캡처해
**카드로 보여준다**(원문 마커 줄은 터미널에서 숨긴다 — 터미널 옆 카드 패널에 색 카드로 렌더) — curl·포트·토큰·agentId 가
필요 없다. **반드시 JSON 은 한 줄**(개행 없이)이어야 하고, 마커 뒤에 곧바로 \`{\` 가 와야 한다.

아래 종류는 \`kind\` 로 구분한다(발생 조건은 아래를 지켜라 — 매번 보내면 카드가 도배돼 신호가 묻힌다):

${cmdCardKindRules('report')}

${cmdCardKindRules('questions')}

${cmdCardKindRules('review')}

${cmdCardKindRules('list')}

${cmdCardKindRules('iframe')}

공통: **단순 완료·일상 대화·조사 답변 등 사용자 손이 필요 없는 보고에선 인쇄하지 마라.** ${AGENT_CARD_STORAGE_RULE}
**인쇄 순서 — 자연어 설명(짧은 결론·근거)을 먼저 쓴 다음**, 그 보고의 **맨 마지막 동작**으로 1회 인쇄한다. 카드는
**신고된 그 시각의 자리**에 앉으므로 설명보다 먼저 인쇄하면 **카드가 위, 그 카드를 설명하는 내용이 아래**로 뒤집힌다
(읽는 순서는 늘 맥락 → 카드).
다음 접수 확인·종료 규칙은 작업·질문·검수·번호 목록 카드에 적용한다(iframe 제외).
${AGENT_CARD_DELIVERY_RULES}

## 더 나은 경로 — 환경변수가 있으면 curl 로 보내라 (§4 CMD 업그레이드 ⑦)
이 터미널에는 Vibisual 이 **loopback 신원**을 환경변수로 실어 준다. \`VIBISUAL_HOOK_TOKEN\` 이 있으면 위 마커 인쇄 대신
**헤드리스 에이전트와 똑같은 카드 엔드포인트**를 직접 호출하는 쪽이 낫다(마커가 화면 리셋·리플로우와 얽히지 않고,
\`agentId\`/\`subAgentId\` 도 환경변수로 이미 정확하다). 발생 조건·순서 규칙은 위와 **완전히 동일**하다.

\`\`\`bash
curl -sS --fail-with-body -X POST "http://127.0.0.1:$VIBISUAL_HOOK_PORT/api/agent-report" \\
  -H "x-vibisual-hook-token: $VIBISUAL_HOOK_TOKEN" -H 'Content-Type: application/json' --data-binary @- <<JSON
{"agentId":"$VIBISUAL_AGENT_ID","subAgentId":"$VIBISUAL_SUB_AGENT_ID","did":["완료한 일"],"userActions":["사용자가 할 일"]}
JSON
\`\`\`
- 엔드포인트는 \`/api/agent-report\` · \`/api/agent-questions\` · \`/api/agent-review\` · \`/api/agent-list\` · \`/api/agent-iframe\` 다(본문 형식은 위 \`kind\` 별 JSON 에서 \`kind\` 만 뺀 것).
- \`VIBISUAL_HOOK_TOKEN\` 이 **없으면**(구버전·모바일 브리지) 위의 \`${S}\` 마커 인쇄를 그대로 쓴다 — 둘 다 같은 카드를 띄운다.
- 토큰 헤더가 없으면 401 이다. 실패·접수 미확인 시 위 기준대로 일반 답변으로 결과를 전달하라.`;
}
