/** 명령줄 터미널 — 스크롤 보관 · 상태 읽기 · 칸 나누기(§5.3 #28). */
import type { AgentConfig, CmdPaneNode } from './types.js';

/** §4 (CMD ③) — scrollback 줄 수. xterm 과 PTY 링버퍼의 단일 출처(어긋나면 Ctrl+F 로 못 찾는 구간이 생긴다). */
export const TERMINAL_SCROLLBACK_LINES = 5000;
/** 옵션창 Advanced 가 허용하는 scrollback 하한. */
export const TERMINAL_SCROLLBACK_MIN = 500;
/** 옵션창 Advanced 가 허용하는 scrollback 상한(§3.2.3 — 쓸수록 커지는 것에 상한). */
export const TERMINAL_SCROLLBACK_MAX = 100000;
/** scrollback 줄 수 → PTY 링버퍼 바이트 상한 환산에 쓰는 줄당 평균 바이트. */
export const TERMINAL_SCROLLBACK_BYTES_PER_LINE = 160;

/** scrollback 줄 수를 허용 범위로 clamp. 미설정/비정상 값은 기본값. */
export function clampTerminalScrollback(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : TERMINAL_SCROLLBACK_LINES;
  return Math.max(TERMINAL_SCROLLBACK_MIN, Math.min(TERMINAL_SCROLLBACK_MAX, v));
}

/** §4 (CMD ③) — 리사이즈 트레일링 디바운스(ms): 멎은 뒤 1회만 PTY 에 알린다(폰트 확대/축소도 같은 창구). */
export const TERMINAL_RESIZE_DEBOUNCE_MS = 150;

/**
 * §4 (CMD ③) — 리사이즈 직후 리페인트를 replay 버퍼에서 거르는 창(ms). Windows ConPTY 는 리사이즈마다 화면을 통째로 다시 내보내
 * (실측: 6회 = 배너 6벌) 재부착 때 그만큼 되살아난다.
 */
export const CMD_RESIZE_REPAINT_MS = 400;

const CONSOLE_ESC = String.fromCharCode(27);

/**
 * 리사이즈 리페인트 실측 시그니처: `ESC[?25l` `ESC[8;<rows>;<cols>t` 등을 지나 커서 home(`CSI H`·`CSI 1;1H`)으로 시작한다.
 * 화면 지우기 `J` 는 일부러 뺀다 — `cls` 같은 정상 출력을 삼키지 않게.
 */
const CONSOLE_REPAINT_RE = new RegExp(
  `^(?:${CONSOLE_ESC}\\[(?:\\?[0-9;]*[hl]|[0-9;]*m|8;[0-9]+;[0-9]+t))*${CONSOLE_ESC}\\[(?:1;1)?H`,
);

/** 이 PTY 청크가 콘솔의 **화면 전체 재출력**으로 시작하는가(= 리사이즈 리페인트 후보). */
export function isConsoleRepaintChunk(data: string): boolean {
  return CONSOLE_REPAINT_RE.test(data);
}

/** §4 (CMD ③) — replay 버퍼에 쌓을 청크인가. 리사이즈 직후의 리페인트만 `false`(화면에는 그대로 흘린다). `resizedAt=0` = 직전 리사이즈 없음. */
export function shouldBufferPtyChunk(data: string, resizedAt: number, now: number): boolean {
  if (!resizedAt || now - resizedAt > CMD_RESIZE_REPAINT_MS) return true;
  return !isConsoleRepaintChunk(data);
}

/**
 * §4 (CMD) — 셸이 프롬프트를 그릴 틈을 준 뒤 입력줄에 명령을 채우기까지의 시간(ms).
 * 0 이면 배너보다 먼저 써 넣어 글자가 배너 사이에 끼어 보인다.
 */
export const CMD_PREFILL_DELAY_MS = 350;

/** §4 (CMD) — 입력줄 채우기를 리사이즈로 미룰 총 한도(ms). ConPTY 리페인트가 입력줄 글자를 새 폭에 재배치하며 잘라 크기가 멎은 뒤 채우되, 끝없이 미루지 않는다. */
export const CMD_PREFILL_MAX_DEFER_MS = 2000;

/** 지금 예약할 채우기 지연(ms) — 평소 `CMD_PREFILL_DELAY_MS`, 한도(`deadline`)가 가까우면 남은 시간만큼(음수면 0). */
export function cmdPrefillDelay(now: number, deadline: number): number {
  return Math.max(0, Math.min(CMD_PREFILL_DELAY_MS, deadline - now));
}

/** §4 (CMD ①) — 상태 판정 타이머 주기(ms). */
export const CMD_STATE_TICK_MS = 1000;
/** §4 (CMD ①) — 이 시간(ms) 이상 무출력 + 화면 꼬리가 프롬프트 패턴이면 `blocked`. */
export const CMD_BLOCKED_IDLE_MS = 3000;
/** §4 (CMD ①) — 이 시간(ms) 이상 무출력인데 프롬프트 패턴이 아니면 `idle`. */
export const CMD_IDLE_MS = 15000;
/** §4 (CMD ①) — blocked 판정에 쓸 화면 꼬리 줄 수(빈 줄 제외). */
export const CMD_BLOCK_TAIL_LINES = 3;
/** §4 (CMD ①) — `blockedReason` 으로 올릴 근거 문자열 최대 길이. */
export const CMD_BLOCK_REASON_MAX = 120;

/** §4 (CMD ②) — PTY 전경 프로세스명 표본 주기(ms). */
export const CMD_PROCESS_POLL_MS = 5000;

/**
 * §4 (CMD 2차 ⑩(D)) — CMD 탭이 들은 말(훅의 턴·쉼, 화면의 "도는 중")을 믿는 시간(ms). 지나면 다른 쪽 말이 정하고, 아무도 말하지 않으면 유휴다.
 * 짧으면 조용한 턴 사이 도트가 튀고 길면 CLI 를 바꾼 탭이 상태를 못 받는다 — 세션 유휴 판정(5분)과 같은 눈금.
 */
export const CMD_HOOK_AUTHORITY_TTL_MS = 300000;

/** §4 (CMD 2차 ⑩(D)) — 도는 터미널이 "도는 중"을 다시 신고하는 주기(ms). 바뀐 것만 신고하면 서버가 긴 작업과 떠난 창을 가르지 못한다. */
export const CMD_WORKING_REPORT_MS = 60000;

/** §4 (CMD 2차 ⑩(E)) — 사용자 입력 뒤 이 시간(ms) 안의 출력은 친 글자의 에코로 보고 `working` 근거로 세지 않는다. */
export const CMD_INPUT_ECHO_GRACE_MS = 500;
/** §4 (CMD 2차 ⑩(C)) — 엔진이 준 제목의 최대 길이(글자). 설명 한 줄은 `CMD_BLOCK_REASON_MAX`. */
export const CMD_ENGINE_TITLE_MAX = 80;
/** §4 (CMD 2차 ⑪(D)) — 같은 세션의 주의 알림을 하나로 접는 창(ms). 엔진은 턴 하나의 끝을 OSC 7501·OSC 9·BEL 로 겹쳐 알린다. */
export const CMD_ATTENTION_DEDUPE_MS = 4000;
/** §4 (CMD 2차 ⑫(B)) — 터미널 하나가 들고 있는 턴 표지(OSC 133) 상한. 오래된 것부터 버린다. */
export const CMD_TURN_MARK_MAX = 500;
/** §4 (CMD 2차 ⑩(A)) — 뷰가 없는 터미널을 훑는 조각 해석기가 붙들 수 있는 미완 제어열 길이(글자). 넘으면 버린다. */
export const CMD_OSC_CARRY_MAX = 8192;
/** §4 (CMD 2차 ⑩(B)) — OSC 7501 규약의 상한(바이트 — 본문은 전부 ASCII 다). */
export const CMD_PROGRAM_STATUS_LIMITS = { report: 4096, titleB64: 256, messageB64: 2732 } as const;
/**
 * §4 (CMD 2차 ⑩(B)) — 지원 질의(`OSC 7501 ; ? ST`)에 돌려주는 응답. 개행이 없어 셸에 흘러들어도 실행되지 않는다.
 * 규약이 정한 문법 그대로다 — 다른 터미널인 척하는 값(`TERM_PROGRAM` 등)은 꾸미지 않는다.
 */
export const CMD_PROGRAM_STATUS_REPLY = `${String.fromCharCode(27)}]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth${String.fromCharCode(27)}\\`;

// 글자를 소스에 직접 적지 않고 코드값으로 만든다 — 보이지 않는 글자라 편집기·도구가 조용히 바꿔도 눈에 띄지 않는다.
const codePointClass = (ranges: ReadonlyArray<readonly [number, number]>): RegExp =>
  new RegExp(`[${ranges.map(([from, to]) => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`).join('')}]+`, 'gu');
const CMD_TEXT_CONTROL_RE = codePointClass([[0x00, 0x1f], [0x7f, 0x9f], [0x2028, 0x2029]]);
const CMD_TEXT_INVISIBLE_RE = codePointClass([
  [0x00ad, 0x00ad], [0x034f, 0x034f], [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f],
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff],
  [0xffa0, 0xffa0], [0xfff0, 0xfffb], [0x1d173, 0x1d17a], [0xe0000, 0xe0fff],
]);

/**
 * §4 (CMD 2차 ⑩(C)) — 터미널 프로그램이 준 글자를 라벨·툴팁·OS 알림에 세우기 전에 씻는다. 제어문자(C0·DEL·C1)·줄 구분자는 공백으로,
 * 글 방향을 뒤집는 글자와 보이지 않는 글자(너비 없음·태그·한글 채움)는 걷는다 — 남기면 화면에 뜬 말과 실제 글자가 달라진다.
 */
export function sanitizeCmdEngineText(text: string, max: number): string {
  const clean = text
    .replace(CMD_TEXT_CONTROL_RE, ' ')
    .replace(CMD_TEXT_INVISIBLE_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const glyphs = Array.from(clean);
  return glyphs.length > max ? glyphs.slice(0, max).join('').trimEnd() : clean;
}

/** §4 (CMD ⑥) — `/api/cmd/wait` 최대 대기(ms). 무한 대기 금지. */
export const CMD_WAIT_MAX_MS = 120000;
/** §4 (CMD ⑥) — `/api/cmd/wait` 폴링 주기(ms). */
export const CMD_WAIT_POLL_MS = 250;
/** §4 (CMD ⑥) — `/api/cmd/read` 가 한 번에 돌려주는 최대 줄 수. */
export const CMD_READ_MAX_LINES = 2000;
/** §4 (CMD ⑥) — `/api/cmd/send` 가 한 번에 받는 prefill 최대 길이. */
export const CMD_SEND_MAX_CHARS = 8000;

/**
 * §4 (⑥) — prefill 에서 C0 제어문자·DEL 을 전부 공백으로 바꾼다(지킬 성질: 사람이 누르기 전에는 실행되지 않는다).
 * 개행만 거르면 안 된다 — `\x04`(EOF)·`\x03`(SIGINT)·`\x1a`(Windows EOF)·`\x1b`(키 시퀀스)·`\x00` 도 그 성질을 깬다.
 */
export const CMD_SEND_CONTROL_CHARS = /[\u0000-\u001F\u007F]+/gu;

/** prefill 로 보낼 수 있는 모양으로 접는다. **순수 함수** — 테스트가 직접 부른다. */
export function sanitizeCmdPrefill(text: string, max = CMD_SEND_MAX_CHARS): string {
  return text.replace(CMD_SEND_CONTROL_CHARS, ' ').slice(0, max);
}

/** §4 (CMD ⑬) — 입력 작성기가 한 번에 넣는 최대 길이(글자). */
export const CMD_COMPOSER_MAX_CHARS = 32000;
/** §4 (CMD ⑫ F) — OSC 52 로 받는 클립보드 쓰기의 최대 크기(디코드 뒤 바이트). 넘으면 통째로 무시한다. */
export const TERMINAL_OSC52_MAX_BYTES = 1024 * 1024;
/** §4 (CMD ⑫ F) — 터미널 링크에서 다루는 스킴. `file:` 은 열지 않고 경로만 복사한다(`cmdTerminalInput.ts` 의 `terminalLinkAction`). */
export const TERMINAL_LINK_SCHEMES: readonly string[] = ['http:', 'https:', 'file:'];
/** §4 (CMD ⑫ E) — 전경 프로세스가 이 이름이면 경로를 셸 규칙으로, 아니면 CLI 입력창 규칙으로 감싼다. */
export const CMD_SHELL_PROCESS_NAMES: readonly string[] = [
  'cmd', 'powershell', 'pwsh', 'bash', 'zsh', 'fish', 'sh', 'dash', 'ksh', 'tcsh', 'csh', 'nu',
];

/** §4 (CMD ⑤) — pane 분할 비율 하한/상한(드래그 리사이즈 clamp). */
export const CMD_PANE_RATIO_MIN = 0.15;
export const CMD_PANE_RATIO_MAX = 0.85;
/** §4 (CMD ⑤) — 한 세션 탭이 가질 수 있는 pane 최대 개수(§3.2.3 상한 원칙). */
export const CMD_PANE_MAX = 8;
/** §4 (CMD ⑤) — pane termId 구분자. `:` 를 쓰면 `parseTermId` 의 sessionToken 해석이 깨진다. */
export const CMD_PANE_SEPARATOR = '#';

/** §4 (CMD ⑤) — 신뢰할 수 없는 입력에서 pane 트리 복원(어긋나면 `null` = 단일 pane). `ratio` clamp, leaf 상한 초과·중복 pane id 는 거부(한 PTY 를 두 xterm 이 다툰다). */
export function sanitizeCmdPaneTree(input: unknown): CmdPaneNode | null {
  const seen = new Set<string>();
  let leaves = 0;

  const walk = (node: unknown, depth: number): CmdPaneNode | null => {
    if (!node || typeof node !== 'object' || depth > CMD_PANE_MAX) return null;
    const n = node as Record<string, unknown>;
    if (n['type'] === 'leaf') {
      const id = typeof n['id'] === 'string' ? n['id'].trim() : '';
      if (!id || !/^[\w-]{1,32}$/.test(id) || seen.has(id)) return null;
      seen.add(id);
      leaves += 1;
      if (leaves > CMD_PANE_MAX) return null;
      return { type: 'leaf', id };
    }
    if (n['type'] !== 'split') return null;
    const dir = n['dir'] === 'column' ? 'column' : 'row';
    const rawRatio = typeof n['ratio'] === 'number' && Number.isFinite(n['ratio']) ? n['ratio'] : 0.5;
    const ratio = Math.max(CMD_PANE_RATIO_MIN, Math.min(CMD_PANE_RATIO_MAX, rawRatio));
    const kids = Array.isArray(n['children']) ? n['children'] : null;
    if (!kids || kids.length !== 2) return null;
    const a = walk(kids[0], depth + 1);
    const b = walk(kids[1], depth + 1);
    if (!a || !b) return null;
    return { type: 'split', dir, ratio, children: [a, b] };
  };

  const out = walk(input, 0);
  // 잎이 하나뿐인 트리는 단일 pane 과 같으므로 표현을 하나로 모은다(비교·저장 안정).
  if (out && out.type === 'leaf' && out.id === '0') return null;
  return out;
}

/** §4 (⑤) — pane 트리의 모든 leaf id 를 왼쪽/위 순서로 모은다. */
export function collectCmdPaneIds(node: CmdPaneNode | null | undefined): string[] {
  if (!node) return ['0'];
  if (node.type === 'leaf') return [node.id];
  return [...collectCmdPaneIds(node.children[0]), ...collectCmdPaneIds(node.children[1])];
}

/** §4 (⑤) — `term:<agentId>:<session>` + paneId → 그 pane 의 termId. pane `'0'` 은 접미사 없음(하위호환). */
export function cmdPaneTermId(baseTermId: string, paneId: string): string {
  return paneId === '0' ? baseTermId : `${baseTermId}${CMD_PANE_SEPARATOR}${paneId}`;
}

/** §4 (⑤) — pane 을 둘로 쪼갠 새 트리(원본 불변). 대상을 못 찾으면 원본 그대로. */
export function splitCmdPane(
  tree: CmdPaneNode | null | undefined,
  targetPaneId: string,
  newPaneId: string,
  dir: 'row' | 'column',
): CmdPaneNode {
  const root: CmdPaneNode = tree ?? { type: 'leaf', id: '0' };
  const walk = (node: CmdPaneNode): CmdPaneNode => {
    if (node.type === 'leaf') {
      if (node.id !== targetPaneId) return node;
      return { type: 'split', dir, ratio: 0.5, children: [node, { type: 'leaf', id: newPaneId }] };
    }
    return { ...node, children: [walk(node.children[0]), walk(node.children[1])] };
  };
  return walk(root);
}

/**
 * §4 (⑤) — 지정한 pane 을 트리에서 뺀다. 형제가 그 자리를 물려받는다(tmux 와 같은 접힘).
 * 마지막 하나까지 지우면 `null`(= 단일 pane 으로 복귀).
 */
export function closeCmdPane(tree: CmdPaneNode | null | undefined, targetPaneId: string): CmdPaneNode | null {
  if (!tree) return null;
  const walk = (node: CmdPaneNode): CmdPaneNode | null => {
    if (node.type === 'leaf') return node.id === targetPaneId ? null : node;
    const a = walk(node.children[0]);
    const b = walk(node.children[1]);
    if (a && b) return { ...node, children: [a, b] };
    return a ?? b;
  };
  const out = walk(tree);
  if (out && out.type === 'leaf') return null; // 잎 하나 = 단일 pane
  return out;
}

/**
 * §4 (⑤) — split 비율을 갈아 끼운 새 트리. split 은 둘째 자식의 첫 잎 id 로 식별한다(`secondChildHeadPaneId`).
 * ⚠ 첫째 자식의 첫 잎으로 바꾸지 마라 — 유일하지 않아 `row[ col[leaf0, leaf2], leaf1 ]` 에서 경계선 둘이 함께 움직인다.
 */
export function resizeCmdPane(
  tree: CmdPaneNode | null | undefined,
  secondChildHeadPaneId: string,
  ratio: number,
): CmdPaneNode | null {
  if (!tree) return null;
  const clamped = Math.max(CMD_PANE_RATIO_MIN, Math.min(CMD_PANE_RATIO_MAX, ratio));
  const walk = (node: CmdPaneNode): CmdPaneNode => {
    if (node.type === 'leaf') return node;
    const children: [CmdPaneNode, CmdPaneNode] = [walk(node.children[0]), walk(node.children[1])];
    const head = collectCmdPaneIds(node.children[1])[0];
    if (head === secondChildHeadPaneId) return { ...node, ratio: clamped, children };
    return { ...node, children };
  };
  return walk(tree);
}

/** §4 (CMD ①) — `blocked` 판정 패턴 표(새 CLI 는 한 줄, §3.3). 화면 꼬리 `CMD_BLOCK_TAIL_LINES` 줄만, 무출력 `CMD_BLOCKED_IDLE_MS` 뒤에 본다 — 산문의 물음표 오탐을 막는다. */
export const CMD_BLOCK_PATTERNS: readonly RegExp[] = [
  // 예/아니오 확인 — claude·codex·gemini·aider·git 공통 골격.
  /\(\s*y\s*\/\s*n\s*\)/i,
  /\[\s*y\s*\/\s*n\s*\]/i,
  /\byes\s*\/\s*no\b/i,
  // Claude Code 권한/선택 프롬프트.
  /\bdo you want to\b/i,
  /\bwould you like to\b/i,
  /\bselect an option\b/i,
  // 번호 선택지가 화면 꼬리에 떠 있다(= 고르기를 기다리는 중). 이어진 두 줄일 때만 — 로그 속 "1) passed" 한 줄도, 입력 칸에 친
  //   "❯ 1. …" 한 줄도 줍지 않는다(입력 칸과 고르는 커서의 글자가 같은 CLI 가 있다).
  /^\s*(?:[❯>›●]\s*)?[1-9][).]\s+\S[^\n]*\n\s*(?:[❯>›●]\s*)?[2-9][).]\s+\S/m,
  // 진행 대기.
  /\bpress\s+(?:enter|any key|return)\b/i,
  // 고르기 창의 안내 줄. 맨 "esc to cancel" 은 넣지 마라 — 도는 동안 그 글자를 띄워 두는 CLI 가 있다.
  /\benter\s+to\s+(?:confirm|select|submit|accept|approve|continue|proceed|choose|stay)\b/i,
  /\b(?:continue|proceed|overwrite|approve|allow|confirm|retry)\s*\?/i,
  // 도구가 스스로 밝히는 대기 상태.
  /\bwaiting for\b[^\n]{0,40}\b(?:input|approval|confirmation|response|permission)\b/i,
  // 자격증명·값 입력 대기(줄 끝 콜론).
  /\b(?:password|passphrase|api[ _-]?key|token|username|email)\b[^\n]{0,24}:\s*$/i,
  // CLI 질문형 한 줄. ⚠ 맨 물음표 규칙(`/\?\s*$/`)을 되살리지 마라 — "~할까요?"로 끝나는 답은 `idle` 인데 매 턴 앰버 링·OS 알림이 뜬다(실측 오탐).
  /\b(?:which|what|where|who|how many|select|choose|pick|enter)\b[^\n]{0,60}\?\s*$/i,
  // 한국어 입력 요청(같은 이유로 평서형 질문은 제외하고 "입력/선택 요청"만).
  /(?:선택|입력|골라)[^\n]{0,12}(?:하세요|해\s*주세요|하시겠|해라)[^\n]{0,4}[?:]?\s*$/,
];

/** §4 · §2.2 — CMD 에이전트 버블 색(teal-600 에서 채도만 낮춤). 생성 때 agentConfig.color 에 구워지고 사용자가 바꾼 색이 우선(기능 표식은 executionMode). */
export const CMD_AGENT_COLOR = '#4e8e88';
/** 옛 CMD 색들(소문자 `#rrggbb`). 색이 설정에 구워져 상수만 바꾸면 기존 버블은 옛 색으로 남는다 — 복원 때 `migrateCmdAgentColor` 가 갈아 끼운다. */
export const CMD_AGENT_LEGACY_COLORS: readonly string[] = ['#0d9488'];
/** 옛 CMD 색으로 구워진 CMD 설정만 옮긴다 — 사용자가 고른 다른 색이나 같은 teal 을 쓰는 헤드리스 프리셋은 그대로 둔다. */
export function migrateCmdAgentColor<T extends Partial<AgentConfig>>(config: T): T {
  if (config.executionMode !== 'interactive-terminal' || typeof config.color !== 'string') return config;
  if (!CMD_AGENT_LEGACY_COLORS.includes(config.color.toLowerCase())) return config;
  return { ...config, color: CMD_AGENT_COLOR };
}
/** §5.19 (C) — 로컬 LLM 버블 색. 원색을 더 들이면 캔버스가 탁해져 무채색을 쓰고, 무엇을 물었는지는 라벨(모델명)이 말한다. */
export const LOCAL_AGENT_COLOR = '#3F4658';
/**
 * §5.25 (B) — Codex CLI 에이전트 버블 본체 색.
 * 프로바이더 배지만이 아니라 캔버스에서도 Claude/로컬 에이전트와 즉시 구별되게 한다.
 */
export const CODEX_AGENT_COLOR = '#047857';
