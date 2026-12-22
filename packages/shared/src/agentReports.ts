/** 에이전트가 신고하는 카드 — 완료·검토·질문·목록의 상한과 판정(§4). */
import { AGENT_AUTH_POSIX, agentPowershellRequest, type AgentRuleShell } from './agentRuleShell.js';

// §4 에이전트 작업 신고 (did/userActions 색 구분)

/** agentId 당 보관하는 작업 신고 최대 개수 (ring buffer 캡, 초과 시 오래된 것부터 제거). */
export const AGENT_REPORT_MAX_PER_AGENT = 50;

/**
 * §5.5 #17-28 ⑧(b) — 카드 curl 의 주소·토큰 참조. 서버가 자식 환경에 `VIBISUAL_BASE`/`VIBISUAL_TOKEN` 을 넣어 Bash 호출이 물려받는다
 * (자식이 뜰 때 정해져 `--resume` 마다 최신 — 바뀐 hook 포트도 따른다). 카드마다 `hook-listener.json` 프렐류드로 되돌리지 마라(596 토큰 × 카드 수).
 */
export const AGENT_CARD_ENV_BASE = 'VIBISUAL_BASE';
export const AGENT_CARD_ENV_TOKEN = 'VIBISUAL_TOKEN';

/**
 * §3.7 — 요청이 밖에서 왔다는 헤더(loopback 리스너가 외부 요청을 재디스패치할 때 붙인다, 렌더러 IPC 에는 없다).
 * 위조를 걱정하지 않아도 된다 — 붙으면 서버가 더 좁게 동작할 뿐이고, 떼는 것은 불가능하다.
 */
export const LOOPBACK_INGRESS_HEADER = 'x-vibisual-ingress';
export const LOOPBACK_INGRESS_VALUE = 'loopback';
/** §4 — 집 밖(인터넷)에서 온 페어링 기기. 모바일 리스너가 같은 헤더에 덮어쓴다 — 서버가 권한·도구 칸 변경을 막는 근거. */
export const EXTERNAL_INGRESS_VALUE = 'external';
/** loopback 요청 한 건 본문 상한 — 외부 REST 가 다 이 문을 지나므로 라우트 상한은 이 값에서 끌어 쓴다(§5.13 (R-10)). */
export const LOOPBACK_REQUEST_MAX_BYTES = 16 * 1024 * 1024;
/** loopback 리스너가 동시에 붙들 수 있는 본문 합계(여러 요청이 겹칠 때). */
export const LOOPBACK_TOTAL_MAX_BYTES = 64 * 1024 * 1024;

/**
 * 카드 curl 의 주소 + 토큰 헤더. §5.5 #17-28 ⑧(b) — 토큰을 폴백으로 프롬프트에 굽지 마라: 트랜스크립트에 남아 §5.10 회상이 다른 세션에 돌려준다
 * (토큰 하나로 에이전트 생성·설정·명령이 다 열린다). 자식은 전부 우리가 스폰해 env 가 있다. 주소는 폴백을 둔다(포트가 비면 카드가 못 간다).
 */
export function cardEndpointRefs(serverBase: string, _serverToken: string): { base: string; tokenHdr: string } {
  return {
    base: `\${${AGENT_CARD_ENV_BASE}:-${serverBase}}`,
    tokenHdr: `-H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}"`,
  };
}


/** §5.5 #17-28 ⑧(a) — 카드 5종 전용 짧은 참조. 늘 공통 규약 뒤에 서므로 폴백을 다시 적지 않는다(되풀이하면 카드당 50 토큰). */
function cardEnvRefsShort(shell: AgentRuleShell = 'posix'): { base: string; tokenHdr: string } {
  if (shell === 'powershell') return { base: '$B', tokenHdr: '$H (공통 머리의 Send가 사용)' };
  return {
    base: `$${AGENT_CARD_ENV_BASE}`,
    tokenHdr: `-H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}"`,
  };
}

/**
 * §5.5 #17-28 ⑧(f) — 선택적으로 읽는 근거 문서. 카드 실행에는 종류별 짧은 가이드를 쓴다.
 */
export const CARD_RULES_DOCUMENT = `# Vibisual 규약 — 그 결론들이 왜 그렇게 정해졌는가

프롬프트에는 발동 조건을, 종류별 실행 문서에는 규칙을 싣는다. 이 문서는 그 규칙의 **근거**이며 판단이 애매할 때만 읽는다.

## 왜 "사용자가 할 일이 있을 때만" 작업 신고인가
카드는 사용자가 긴 글을 다 읽지 않아도 "AI 가 한 일"과 "사용자가 할 일"을 색으로 가려 보라고 있는 장치다.
매 완료마다 보내면 카드가 도배돼 **오히려 신호가 묻힌다** — 그래서 "이건 직접 해주세요"(빌드 실행·에디터
조작·외부 승인) 류가 실제로 생긴 보고에서만 뜨는 것이 목적이다. \`userActions\` 가 비었는데 보낸 카드는
정보량이 0 이면서 자리만 차지한다.

## 왜 한 턴에 카드 한 장인가
작업 신고의 \`userActions\` 는 "AI 가 못 하니 **네가 직접 해**"이고, 검수 요청은 "AI 가 이미 끝냈으니
**결과를 확인해**"다. 성격이 달라 둘 다 뜨면 사용자가 읽을 것이 두 배가 되고 무엇이 중요한지 묻힌다.
직접 손댈 일이 있으면 작업 신고(고친 내용은 \`did\` 에 담는다), 확인만 필요하면 검수 요청.

## 왜 본문을 먼저 쓰고 카드를 마지막에 보내는가
카드는 **신고된 그 시각의 자리**에 앉는다. 설명보다 먼저 보내면 카드가 위, 그 카드를 설명하는 내용이
아래로 뒤집힌다. 읽는 순서는 늘 맥락 → 카드다. 작업 도중에 미리 보내면 사용자는 카드를 보고 **끝난 줄
안다**.

## 왜 카드 규칙이 작업 종료 기준은 아닌가
카드는 완료된 작업을 보고하는 형식이다. 조사·상태 확인만 마치고 승인된 수정이나 검증을 남긴 채
보고 형식부터 적용하면 작업이 중간에서 끝난다. 후속 질문은 원래 작업의 취소가 아니며, 답한 뒤에도
허용된 남은 일을 이어간다. 실제 완료 또는 사용자 입력 없이는 진행할 수 없는 지점에서만 최종 보고한다.

## 왜 "카드로 보냈습니다"를 쓰지 말라는가
카드 curl 이 그 턴의 마지막 도구라, 결과를 받은 뒤 무언가 말해야 턴이 닫힌다. 그때 가장 무해해 보이는
말이 발송 사실 보고인데("검수 카드로 정리해 보냈습니다"), 이미 화면에 뜬 카드를 다시 말할 뿐이라 정보량이
0 이면서 카드마다 똑같이 반복돼 **마지막 본문 자리**를 잡아먹는다. (렌더 층도 같은 줄을 표시에서 뺀다.)

## 왜 접수 성공을 확인한 카드 뒤에만 고정 문장으로 닫는가
예전 결론은 "덧붙일 맥락이 없으면 아무 말도 하지 말고 끝내라"였다. 그런데 Claude Code CLI 는 턴의 마지막
응답에 보이는 글이 없으면 "[Your previous response had no visible output…]" 재촉을 넣고, 그 재촉을 받은
모델은 보고를 처음부터 다시 쓴다(실측: 카드 턴의 절반 가까이 · 중앙값 780자 안팎). 그 글이 카드 아래에
쌓여 카드가 한참 위로 밀리고, 사용자는 카드에 이미 있는 내용을 또 읽는다. 그래서 **접수 성공을 확인한 경우에만**
"카드를 확인해 주세요." 한 문장으로 닫는다. 성공 확인은 HTTP 2xx 응답의 \`ok:true\`와 카드 \`id\`,
또는 해당 카드가 실제 화면에 표시된 것을 근거로 한다. 마커 인쇄나 도구 실행 성공만으로는 접수를 확인할 수 없다.
실패·시간 초과·성공 여부 불명확 시에는 고정 문장과 목록 중복 금지를 적용하지 않는다. 완료 내용·남은 일·
필요한 사용자 조치·질문·확인 방법을 일반 답변으로 전달한다. 카드가 없어도 결과를 이해할 수 있어야 한다.
"no visible output" 재촉에도 같은 기준을 따른다. 성공한 카드 바로 뒤의 고정 문장만 렌더 층에서 숨긴다.

## 왜 카드에 담은 목록을 본문에 다시 쓰지 말라는가
"한 일 / 사용자가 할 일 / 다음 단계" 같은 섹션을 본문에도 풀어 쓰면 사용자가 **같은 내용을 두 번 읽게
된다**("중첩된다 / 버그 같다"고 느낀다). **접수 성공을 확인한 경우에만** 본문을 짧은 근거·맥락 1~2문장으로
제한한다. 실패하거나 성공 여부를 확인하지 못하면 카드의 핵심 내용을 일반 답변에 담는다.

## \`learned\` · \`helpfulMemoryIds\` · \`staleMemoryIds\` 는 왜 있는가
\`learned\` 는 확인한 교훈이고, \`helpfulMemoryIds\`·\`staleMemoryIds\` 는 실제 제공받은 기억 ID에 대한
참고 기록이다. 현재 이 필드들은 **신고 기록에만 보존**된다. 별도 기억 카드 저장고는 폐기되어 Project Brain
기억 생성·랭킹 변경·유효성 복원·낡음 판정·삭제·보관 처리를 하지 않는다. ID를 제공받지 않았으면 생략하고
추측해 만들지 마라. 교훈은 확실한 것만 최대 3개 적는다.

## 질문 카드의 \`prompts\` 는 어떻게 쓰는가
사용자가 **그대로 보내면 되는 답**을 그가 1인칭으로 말하듯 적는다(예: "네, A1 계측 → 1차 → 측정 후 판단
순으로 착수해 주세요."). IDE 가 각 프롬프트를 복사 박스로 감싸 **복사 / 즉시 전송** 버튼을 단다.
**질문 카드는 사용자가 네 답을 골라 그대로 보내려고 있는 것이다.** 그래서 질문마다 고를 답을 2~4개
넣고 \`prompts\` 를 비우지 마라. 답 없는 질문은 카드를 빈 입력칸으로 만들어 사용자가 처음부터 글을 쓰게
한다(실제로 그렇게 되어 "고를 답은 없고 직접 입력칸만 남았다"는 지적을 받았다).
선택형은 질문에 등장한 실제 대안을 모두 넣어라. A/B를 물으면서 A 답만 주면 다른 답을 고를 수 없다.
의도·경험·취향처럼 사용자만 아는 것을 묻더라도 맥락(지시·코드·기록)에서 가장 그럴듯한 답을 초안으로
써라 — 사용자는 가까운 것을 골라 고쳐 보낸다. 비밀번호·키 같은 **값 자체**만 지어내지 말고, 그 값을
어떻게 줄지·없이 갈지를 답으로 준다. 카드의 직접 입력은 후보에 없는 답을 위한 예비 칸일 뿐이다.
질문은 짧게, 조사 배경은 \`note\` 에 둔다. 답 없이도 할 수 있는 승인된 작업은 먼저 마치되,
필요한 승인·입력에 의존하는 작업은 답을 받을 때까지 실행하지 않는다.

## 왜 "뻔한 질문"을 금지하는가 — 질문 카드가 작업을 멈춰 세운 사고
질문 카드는 원래 **비차단**으로 설계됐는데, 실제로는 그 반대로 쓰였다. 원인 규명까지 끝낸 세션이
"원인은 두 곳입니다. **어디까지 고칠까요?**"를 묻고 손을 놓은 일이 있었다 — 사용자가 그 문제를 고치라고
지시해서 시작된 세션이었다. 사용자가 자리를 비운 30분은 통째로 버려졌고, 돌아와 "둘 다 고쳐"라고
답해야만 작업이 다시 굴렀다. 그 답은 **처음 지시에 이미 들어 있었다.**

여기서 나온 경계가 셋이다.

**(1) 지시 안에 이미 있는 답을 되묻지 마라.** 사용자가 "고쳐"라고 했으면 "고칠까요"는 질문이 아니라
**확인 요청**이고, 확인은 카드가 아니라 결과로 하는 것이다(검수 카드가 그 자리다). "원인 ①②가 있는데
어디까지"도 마찬가지다 — 둘 다 그 증상의 **원인**이라고 네가 방금 판정했다면, 하나만 고치는 것은
증상이 남는다는 뜻이라 사용자가 고를 만한 선택지가 아니다.

**(2) 먼저 실행하는 판단은 이미 승인된 작업 범위 안에서만 한다.** 되돌릴 수 있다는 사실이 작업 범위를
넓힐 권한은 아니다. 조사·검토만 요청받았다면 수정하지 않는다. 승인된 작업의 일상적인 구현 선택은 근거로
정하되, 아직 승인되지 않은 삭제·배포·과금·외부 전송이나 어느 쪽이든 큰 작업을 버리는 갈림길은 먼저 묻는다.
이미 받은 승인을 반복해서 요구하지 않는다.

**(3) 질문과 독립적인 승인된 작업은 계속한다.** 필요한 승인·입력에 의존하는 작업은 답을 받을 때까지
실행하지 않는다. 대신 답 없이도 완료할 수 있는 승인된 조사·준비·검증을 먼저 마친다. 되돌릴 수 있다는
이유로 사용자의 결정을 대신하지 않는다. 독립적으로 할 수 있는 일이 없을 때만 막힌 이유와 필요한 답을
알리고 기다린다.

## 검수 카드의 \`checkpoints\` 는 무엇인가
사용자가 결과가 맞는지 **어떻게 확인하면 되는지**다(예: "그 버튼을 다시 눌러 정상 동작 확인").
\`changes\` 는 무슨 동작을 어떻게 고쳤는지. 조사 보고·질문 답변처럼 확인할 것이 없는 보고에는 보내지 않는다.
변경한 파일은 \`changedFiles\`, 이번 턴에 실행한 검사의 명령 원문은 \`reportedChecks\`, 검증하지 못한 항목과 이유는 \`unverified\`에 담는다.
에이전트가 쓴 설명은 신고 내용으로 표시된다. 서버가 이번 턴에 관측한 실행 기록으로 검사 결과를 표시하며, 기록이 없으면 미검증이다.

## 왜 도구를 쓰기 전에 의도를 먼저 말하는가
실행 초반에 "무엇을 하려는지"가 화면에 없으면, 사용자는 잘못된 방향으로 가는 것을 보고도 **멈추게 할 수가
없다**(하단 상태바가 보여 주던 것은 "실행 중 + 사용자가 친 프롬프트"뿐이었다). 사용자는 네가 파일을 읽기
시작한 뒤에야 화면을 보는 일이 많다. 여러 단계라면 첫 말과 함께 계획을 설명한다. 목표 추적이 켜져 있고
현재 세션에 목표 창 규약이 제공된 경우에만 그 규약에 따라 목표 목록도 작성한다. 말한 계획과 실제로 하는
일이 달라지면 갱신한다.

## 목표 목록 안내는 언제 적용되는가
**Vibisual 목표 추적이 켜져 있고 현재 세션에 목표 창 규약이 제공된 경우에만** 적용한다. 기본값은 꺼짐이며,
꺼진 세션에서는 목표 블록이나 목표 API로 갱신하지 말고 일반 답변으로 계획과 진행을 설명한다.
켜진 세션에서는 제공된 \`vibisual\` 코드블록 규약으로 도구 사용 전 첫 답에 목록을 세우고 단계가 끝날 때 갱신한다.
목록은 통째로 보내되 단계 본문을 유지하고, 실제 완료만 \`[x]\`, 진행 중은 \`[~]\`, 대기는 \`[ ]\`로 표시한다.
사용자의 최신 명령이 목표보다 우선하며, 상태 문의만으로 승인된 기존 작업을 지우지 않는다.
작업 장부 도구는 실제 세션에 제공된 경우에만 사용한다. 엔진의 네이티브 목표·계획 도구와 Vibisual 목표가
자동으로 연결된다고 가정하거나, 이 문서를 근거로 없는 도구를 호출하거나 목표 기능을 켜지 마라.

## 표시 전용이라는 말의 뜻
작업·질문·검수 카드는 실제 작업 결과나 실행 권한을 바꾸지 않는 보고 기록이다. 화면 표시와 세션 복원을 위해
저장되므로 "아무것도 저장하지 않는다"는 뜻이 아니다. 기억 관련 필드도 신고 기록에만 보존하며 별도 기억 생성·
평가에는 사용하지 않는다. 절차 검토·판정 API는 실제 절차 상태를 바꾸므로 이 설명의 대상이 아니다.
카드 전송 실패는 작업 결과를 취소하지 않지만 보고 전달에는 영향을 준다. 실패하거나 성공 여부가 불명확하면
일반 답변으로 결과와 필요한 사용자 조치·질문·확인 방법을 전달한다.
`;

/** Final-report formatting must not become a reason to stop authorized work. */
export const AGENT_CARD_COMPLETION_BOUNDARY = '카드는 최종 보고 형식이지 작업 종료 조건이 아니다. 승인된 작업이 남아 있으면 카드 호출을 미루고 계속 수행하라. 아래의 짧은 본문·호출 뒤 종료 규칙은 최종 보고에만 적용하며, 중간 답변이나 작업 범위를 줄이지 않는다.';

/** HTTP and terminal-marker reports share the same success/failure boundary. */
export const AGENT_CARD_DELIVERY_RULES = `- **접수 성공 확인 후에만** "카드를 확인해 주세요." 한 문장만 쓰고 끝낸다(사용자 언어로). 성공은 HTTP 2xx 응답의 \`ok:true\`와 카드 \`id\`, 또는 해당 카드의 실제 화면 표시로 확인한다. 도구 실행·마커 인쇄 성공만으로 접수 성공을 단정하지 마라.
- **실패·시간 초과·성공 여부 불명확 시에는** 고정 종료 문장과 목록 중복 금지를 적용하지 마라. 완료 내용·남은 일·필요한 사용자 조치·질문·확인 방법을 **일반 답변으로 전달**하고, 없는 카드를 보라고 하지 마라.
- 성공 확인 시에만 카드에 담은 목록을 본문에 다시 나열하지 마라. 본문은 1~2문장 결론만. 비워 두지 마라 — "no visible output" 재촉에도 같은 성공·실패 기준을 따른다. **"카드로 보냈습니다" 같은 발송 사실 보고 금지.**`;

export const AGENT_CARD_STORAGE_RULE = '작업·질문·검수 카드는 작업 결과나 실행 권한을 바꾸지 않는 보고 기록이며 화면 표시·세션 복원을 위해 저장된다. 기억 관련 필드는 신고 기록에만 보존되고 별도 기억 생성·평가에는 반영되지 않는다.';

export function buildAgentCardRequest(args: Parameters<typeof buildAgentCardCommonRules>[0]): string {
  const { serverBase, serverToken, agentId, subAgentId } = args;
  const subField = subAgentId ? `"${subAgentId}"` : 'null';
  const { base, tokenHdr } = cardEndpointRefs(serverBase, serverToken);
  return args.shell === 'powershell'
    ? agentPowershellRequest({ serverBase, endpoint: '/api/<엔드포인트>', body: JSON.stringify({ agentId, subAgentId: subAgentId ?? null }) })
    : `\`\`\`bash
curl -sS --fail-with-body -X POST "${base}/api/<엔드포인트>" ${tokenHdr} \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
{"agentId":"${agentId}","subAgentId":${subField}, ...}
JSON
\`\`\``;
}

/** §5.5 #17-28 ⑧(a)(f) — 가이드를 준비할 수 없을 때의 전체 인라인 규약. */
export function buildAgentCardCommonRules(args: {
  serverBase: string;
  serverToken: string;
  agentId: string;
  subAgentId?: string;
  /** §5.5 #17-28 ⑧(f) — 이유를 적어 둔 문서의 절대경로. 없으면 "애매하면 읽어라" 줄을 걸지 않는다. */
  docPath?: string;
  shell?: AgentRuleShell;
}): string {
  const { docPath } = args;
  const request = buildAgentCardRequest(args);
  const docLine = docPath ? `\n- 판단이 애매하면(보낼까 말까, 어느 카드인가) \`${docPath}\` 를 Read 하라 — 그 결론들의 근거가 있다.` : '';
  return `

# 카드 (Vibisual IDE) — 공통
${AGENT_CARD_COMPLETION_BOUNDARY}
아래 카드들은 같은 창구를 쓴다. 주소·토큰은 환경변수에 이미 있다. 해당 카드의 필드를 본문 JSON에 추가한다.
${request}
- **본문(짧은 결론)을 먼저 쓰고, 그 보고의 맨 마지막 동작으로 1회 호출**한다. 작업 도중에 미리 보내지 마라.
${AGENT_CARD_DELIVERY_RULES}
- **한 턴에 카드는 하나** — 작업 신고와 검수 요청은 둘 중 하나만.
- ${AGENT_CARD_STORAGE_RULE}${docLine}`;
}

/** §4 · §5.5 #17-28 ⑧(f) — "작업 신고" 결론(이유는 `CARD_RULES_DOCUMENT`). */
export function buildAgentReportRules(_args: {
  serverBase: string;
  serverToken: string;
  agentId: string;
  subAgentId?: string;
  identityFile?: string;
  shell?: AgentRuleShell;
}): string {
  const { base, tokenHdr } = cardEnvRefsShort(_args.shell);
  return `

## \`POST ${base}/api/agent-report\` — 작업 신고 (색 구분 카드)
**사용자가 직접 해야 할 일이 실제로 생긴 완료 보고에서만.** 단순 완료·일상 대화·질문 답변·조사 보고에는 보내지 마라.
- \`did[]\` 내가 끝낸 일 · \`userActions[]\` 내가 대신 못 해 **사용자가 직접 해야 하는 일**(빌드 실행·에디터 조작·외부 승인 등) — **이게 비면 보내지 마라** · \`nextSteps[]\` 다음 차례(선택).
- \`learned[]\` 확인한 교훈·함정(최대 3, 없으면 생략) · \`helpfulMemoryIds[]\` 도움된 기억 id · \`staleMemoryIds[]\` 코드와 어긋난 기억 id. ID는 실제 제공받은 경우만 적고 없으면 생략한다. 모두 신고 기록에만 보존되며 기억 생성·평가·삭제는 하지 않는다.
- 인증 헤더: \`${tokenHdr}\``;
}

/** §4 · §5.5 #17-28 ⑧(f) · ⑨ — "사용자 질문" 결론(이유는 `CARD_RULES_DOCUMENT`). */
export function buildAgentQuestionRules(_args: {
  serverBase: string;
  serverToken: string;
  agentId: string;
  subAgentId?: string;
  identityFile?: string;
  shell?: AgentRuleShell;
}): string {
  const { base } = cardEnvRefsShort(_args.shell);
  return `

## \`POST ${base}/api/agent-questions\` — 질문 카드
**멈춰 서야만 하는 질문일 때만.** 질문이 없으면 보내지 마라. 답 없이 할 수 있는 승인된 작업은 먼저 마친다.
- **먼저 실제 요청과 승인 범위를 확인하라.** 그 지시 안에 이미 답이 있는 것을 되묻지 마라. 조사·검토만 요청했다면 수정하지 마라.
- **이미 승인된 작업 범위 안에서만 먼저 실행**: "고칠까요/진행할까요"처럼 받은 승인을 되묻지 말고, 필요한 수정·검증과 되돌릴 수 있는 구현 선택은 근거로 정하라. 되돌릴 수 있다는 이유로 범위를 넓히지 마라.
- **물어도 되는 것**: 아직 승인되지 않은 삭제·배포·과금·외부 전송 등 · 어느 쪽을 골라도 **버려지는 작업이 큰** 갈림길 · 사용자만 아는 값(자격증명·의도).
- **질문과 독립적인 승인된 작업은 계속하라. 필요한 승인·입력에 의존하는 작업은 답을 받을 때까지 실행하지 마라.** 독립적으로 할 수 있는 일이 없을 때만 막힌 이유를 알리고 기다린다.
- \`items[{question, header?, prompts[]}]\` — 질문은 짧게, 배경은 \`note\`. \`prompts\` 는 사용자가 골라 보낼 답을 1인칭으로 **질문마다 2~4개 — 비우지 마라**. 선택형은 실제 대안을 모두 포함하라(A/B 질문에 A만 금지). 의도를 물어도 그럴듯한 답을 초안으로, 비밀값은 지어내지 말고 주는 방법을 답으로.`;
}

export const REVIEW_VERIFICATION_FIELDS = '- `purpose?` 변경 목적을 PR에 공개할 짧은 문장으로 작성 · `changedFiles[]` 변경한 주요 파일의 저장소 상대경로 · `unverified[]` 검증하지 못한 항목과 이유. 이 세 필드에는 대화 원문·환경변수 값·명령 출력을 넣지 않는다.\n- `reportedChecks[]` 이번 턴에 실제 실행한 검사 명령 원문(인수 포함). 비밀값이 들어간 명령은 생략한다. 실행 결과는 서버가 기록으로 확인하며, 기록이 없으면 미검증이다.';

/** §4 · §5.5 #17-28 ⑧(f) — "검수 요청" 결론(이유는 `CARD_RULES_DOCUMENT`). */
export function buildAgentReviewRules(_args: {
  serverBase: string;
  serverToken: string;
  agentId: string;
  subAgentId?: string;
  identityFile?: string;
  shell?: AgentRuleShell;
}): string {
  const { base } = cardEnvRefsShort(_args.shell);
  return `

## \`POST ${base}/api/agent-review\` — 검수 카드
**지시받은 수정·기능 변경을 끝내 사용자가 결과를 확인해야 할 때만.** 단순 완료·일상 대화·질문 답변·조사 보고에는 보내지 마라. (직접 손댈 일이 있으면 검수 대신 작업 신고 — 고친 내용은 \`did\` 에.)
- \`instruction?\` 받은 지시 한 줄 · \`changes[]\` 무슨 동작을 어떻게 고쳤나 — **이게 비면 보내지 마라** · \`checkpoints[]\` 사용자가 확인할 방법.
${REVIEW_VERIFICATION_FIELDS}`;
}

/**
 * §5.5 #17-12 — "의도 먼저" 지시문. 목표 추적이 켜진 세션에서만 제공된 목표 규약을 따른다.
 * ⚠ 길이 상한을 고정하지 마라(§5.5 #17-12 ①-1) — "1~2문장"이면 긴 지시의 나머지 갈래를 조용히 버린다. 요구 개수에 비례하고, 안 할 항목도 적힌 채로.
 */
export function buildAgentIntentFirstRules(goalEnabled: boolean): string {
  return `

# 의도 먼저 말하기
**도구를 쓰기 전에, 그 턴의 첫 말로 "내가 이해한 사용자 의도 + 지금부터 할 일"을 말하라.**
- 길이는 사용자가 말한 요구의 개수를 따라간다. 하나면 1~2문장, 여러 개면 요구마다 한 줄씩 빠짐없이 되짚어라. 하나도 빼지 마라.
- 모르겠는 항목·이번에 안 할 항목도 그 목록에 적어라(\`?\` · "이번엔 안 함").
${goalEnabled ? '- 여러 단계면 그 첫 말과 **함께** 계획을 세워라. 이 세션에 아래 목표 창 규약이 제공된 경우에만 그 블록으로 갱신한다. 작업 장부 도구는 실제 제공된 경우만 사용한다. **되짚은 요구가 그대로 단계가 된다.** 계획이 바뀌면 갱신하고, **말한 계획과 실제로 하는 일이 달라지면 안 된다.**' : '- 여러 단계면 첫 말과 함께 계획을 간단히 설명하라. 계획이 바뀌면 알리고, 말한 계획과 실제로 하는 일이 달라지면 안 된다.'}
- 한 줄로 끝나는 질문·일상 대화에서는 생략해도 된다.

# 작업을 이어가는 기준
- 실행을 맡긴 요청은 확인·원인 설명·계획 제시만으로 끝내지 마라. 이미 승인된 범위의 수정과 필요한 검증까지 수행하고 끝난 일·남은 일을 대조해 최종 보고하라. 조사·검토만 요청했다면 그 범위를 넘겨 수정하지 마라.
- 후속 질문·상태 문의·정정은 기존 요청의 취소가 아니다. 짧게 답하고 승인된 남은 작업을 계속하라.
- 명시적 중지·범위 변경은 즉시 따르고 계획을 갱신하라. 입력·권한으로 막히면 이유·필요한 답을 밝히고 독립적인 승인 작업은 먼저 마쳐라.`;
}

/** Compatibility form for callers that explicitly request goal instructions. */
export const AGENT_INTENT_FIRST_RULES = buildAgentIntentFirstRules(true);


/** agentId 당 보관하는 질문 카드 최대 개수 (ring buffer 캡, 초과 시 오래된 것부터 제거). */
export const AGENT_QUESTIONS_MAX_PER_AGENT = 50;


/** agentId 당 보관하는 검수 요청 카드 최대 개수 (ring buffer 캡, 초과 시 오래된 것부터 제거). */
export const AGENT_REVIEWS_MAX_PER_AGENT = 50;

const REVIEW_PURPOSE_MAX_CHARS = 400;

export function normalizeReviewPurpose(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > REVIEW_PURPOSE_MAX_CHARS || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)) return undefined;
  return value.trim() || undefined;
}

// §4 에이전트 피드백 학습 루프 (좋아요/싫어요 → 규칙 되먹임)

/** agentId 당 보관하는 피드백 최대 개수 (ring buffer 캡, 초과 시 오래된 것부터 제거). */
export const AGENT_FEEDBACK_MAX_PER_AGENT = 200;

/** 스폰 프롬프트에 주입하는 피드백 다이제스트 최대 건수 (최근순). */
export const AGENT_FEEDBACK_DIGEST_MAX = 12;

/** distill 증류 제안에 넣는 싫어요 최대 건수 (최근순 — 프롬프트 비대 방지). */
export const AGENT_FEEDBACK_DISTILL_MAX = 30;

/** 피드백 summary 한 항목의 최대 길이 (result 본문 발췌 캡). */
export const AGENT_FEEDBACK_SUMMARY_ITEM_MAX = 200;
