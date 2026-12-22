import {
  CMD_BLOCKED_IDLE_MS,
  CMD_BLOCK_PATTERNS,
  CMD_BLOCK_REASON_MAX,
  CMD_BLOCK_TAIL_LINES,
  CMD_IDLE_MS,
  CMD_WORKING_REPORT_MS,
  type CmdTerminalState,
} from '@vibisual/shared';
import { TerminalEngineState, type TerminalEngineReport } from './terminalEngineSignals.js';

// §4 (CMD 터미널 ①) — 상태 감지기(pane 별 working/idle/blocked). 훅만으로는 훅 없는 CLI 가 idle 로 굳고 권한 프롬프트 멈춤도 못 나타낸다.
// `TerminalCardSniffer` 와 같은 PTY 바이트에서 마지막 출력 시각·화면 꼬리만 들고 tick 마다: 흐름 → `working` · 화면의 말이 `CMD_BLOCKED_IDLE_MS` 동안
// 그대로 + `CMD_BLOCK_PATTERNS` → `blocked` · 무출력 `CMD_IDLE_MS` → `idle`. **신호일 뿐** — 서버가 `SubAgent.blocked`·`status` 로 번역한다(§3.1).

const ESC = String.fromCharCode(27);
// ANSI(CSI/OSC/단일 이스케이프) + 잔여 제어문자 제거 — 소스에 제어문자 리터럴을 넣지 않는다
// (§ 소스 이스케이프 유실 방지: ESC 는 변수, 나머지는 \\u 이스케이프로만 구성).
const STRIP_RE = new RegExp(
  `${ESC}\\[[0-9;?]*[ -/]*[@-~]` +
    `|${ESC}\\][^\\u0007]*(?:\\u0007|${ESC}\\\\)` +
    `|${ESC}[@-Z\\\\-_]` +
    `|[\\u0000-\\u0008\\u000b-\\u001f\\u007f]`,
  'g',
);

// 칸을 골라 고쳐 그리는 TUI(와 Windows ConPTY)는 낱말·줄 사이를 공백·개행이 아니라 커서 이동으로 띄운다 — 지우기만 하면 낱말이 붙어 패턴이 하나도 안 걸린다.
const GAP_RE = new RegExp(`${ESC}\\[([0-9]*)[CG]`, 'g');
const LINE_RE = new RegExp(`${ESC}\\[[0-9;]*[ABdEFHf]|\\r(?!\\n)`, 'g');
const ANY_MOVE_RE = new RegExp(`${ESC}\\[[0-9;]*[A-HdGf]|[\\r\\u0008]`);
/** 이만큼 벌어진 빈칸은 낱말 사이가 아니라 다른 칸이다 — 폭을 꽉 채워 그린 줄에는 개행이 없다. */
const COLUMN_GAP = 8;
const COLUMN_GAP_RE = new RegExp(`\\n| {${COLUMN_GAP},}`);
/** 상자·블록 문자 — 테두리와 구분선은 말이 아니다. */
const RULE_RE = /[\u2500-\u259f]+/gu;
/** 무엇을 누르라는 안내 줄 — 막혔다는 근거는 되지만 무엇을 묻는지는 말해 주지 않는다. */
const KEY_HINT_RE = /\b(?:enter|esc|tab|navigate)\b.*\bto\b|\bto\s+(?:navigate|cancel)\b/i;
/** 키와 동작을 점으로 이어 놓은 안내 줄 — `enter confirm · esc skip`(코덱스). 쌍점으로 끝나는 입력 요청(`Enter password:`)은 아니다. */
const KEY_CHIP = String.raw`(?:enter|esc|tab|space|ctrl\+\S+|shift\+\S+|[↑↓←→/]+)\s+[\p{L}-]+`;
const KEY_CHIPS_RE = new RegExp(String.raw`^${KEY_CHIP}(?:\s*[·•|]\s*${KEY_CHIP})+$`, 'iu');
/** 고르는 선택지 줄 — 물음이 아니라 답이다. */
const CHOICE_LINE_RE = /^(?:[❯>›●]\s*)?[1-9][).]\s+\S/u;
const isHintOrChoice = (line: string): boolean => KEY_HINT_RE.test(line) || KEY_CHIPS_RE.test(line) || CHOICE_LINE_RE.test(line);

/** 꼬리 판정용으로 들고 있는 최대 바이트. 화면 몇 줄이면 충분하다. */
const TAIL_MAX = 4096;
/** 이보다 긴 조각은 제자리 깜빡임이 아니다(글자를 세어 볼 것도 없다). */
const BLINK_CHUNK_MAX = 160;
/** 막힘의 근거로 보여 줄 물음을 찾는 줄 수 — 선택지와 설명, 안내 줄 위에 있다. */
const REASON_TAIL_LINES = 16;
const QUESTION_LINE_RE = /\?\s*(?:[([][^)\]]{1,24}[)\]])?\s*:?$/;

export function stripAnsiForState(s: string): string {
  return s
    .replace(GAP_RE, (_m, n: string) => (Number(n) >= COLUMN_GAP ? '\n' : ' '))
    .replace(LINE_RE, '\n')
    .replace(STRIP_RE, '');
}

/** 테두리를 걷고 빈 줄을 뺀 글 줄. */
function wordLines(raw: readonly string[]): string[] {
  return raw.map((l) => l.replace(RULE_RE, ' ').trim()).filter((l) => l.length > 0);
}

/**
 * 제자리에서 글자 한둘만 바꾸거나 아무 글자도 안 찍은 조각인가 — 깜빡이는 점·도는 표시·커서 켜고 끄기.
 * Claude 의 권한 창은 떠 있는 내내 점 하나를 깜빡인다(실측 0.6초마다) — 이것을 새 말로 세면 화면이 영영 조용해지지 않아 막힘이 서지 않는다.
 */
function isBlink(data: string): boolean {
  if (data.length > BLINK_CHUNK_MAX || data.includes('\n')) return false;
  const text = data.replace(STRIP_RE, '');
  return text.length === 0 || (Array.from(text.replace(/\s/g, '')).length <= 2 && ANY_MOVE_RE.test(data));
}

/** 멈추라는 키 — Esc·Ctrl+C. */
const STOP_KEYS = new Set([ESC, String.fromCharCode(3)]);
const PASTE_START = `${ESC}[200~`;

/** 물음에 답하는 키인가(Enter·Esc·Ctrl+C). 물음이 떠 있으면 번호·y/n 한 글자도 답이다 — Claude 의 선택 창은 번호만 눌러도 골라진다(실측). */
export function isAnswerKey(data: string, waiting: boolean): boolean {
  return STOP_KEYS.has(data) || (!data.startsWith(ESC) && data.endsWith('\r')) || (waiting && /^[1-9yn]$/i.test(data));
}

/**
 * `before` 아래에 새로 붙은 줄들 — 위는 밀려 올라갔을 수 있고, 마지막 줄에는 늦은 에코가 붙는다("… (y/n)" → "… (y/n) y").
 * 제자리에서 고쳐 그려져 이어지지 않으면 null.
 */
export function linesBelow(before: readonly string[], now: readonly string[]): string[] | null {
  for (let cut = 0; cut < before.length; cut += 1) {
    const kept = before.length - cut;
    if (kept > now.length) continue;
    if (before.slice(cut).every((l, i) => (i === kept - 1 ? now[i]!.startsWith(l) : now[i] === l))) return now.slice(kept);
  }
  return null;
}

/**
 * 화면의 글 줄(빈 줄·테두리 제외)에서 "사용자 입력을 기다리는가"를 판정한다.
 *
 * 검사 대상은 **마지막 `CMD_BLOCK_TAIL_LINES` 줄** 뿐이다 — 본문 산문에서 물음표를 주워 오탐하지 않게 하는 제약이며,
 * 부르는 때 자체가 "화면의 말이 멈춘 뒤"라 지나가는 출력은 애초에 걸리지 않는다.
 */
function classifyLines(lines: readonly string[]): { blocked: boolean; reason?: string } {
  const tail = lines.slice(-CMD_BLOCK_TAIL_LINES);
  const joined = tail.join('\n');
  if (!CMD_BLOCK_PATTERNS.some((re) => re.test(joined))) return { blocked: false };
  const near = lines.slice(-REASON_TAIL_LINES).reverse();
  const asked = near.find((l) => QUESTION_LINE_RE.test(l)) ?? near.find((l) => !isHintOrChoice(l));
  return { blocked: true, ...(asked ? { reason: asked.slice(0, CMD_BLOCK_REASON_MAX) } : {}) };
}

const tailLines = (rawTail: string): string[] => wordLines(stripAnsiForState(rawTail).split(COLUMN_GAP_RE));

/** 바이트 꼬리로 하는 판정 — 화면을 읽을 길이 없는 터미널의 폴백이다. */
export function classifyCmdTerminalTail(rawTail: string): { blocked: boolean; reason?: string } {
  return classifyLines(tailLines(rawTail));
}

/**
 * 한 터미널(= 한 pane)의 상태를 따라가는 추적기.
 *
 * `feed` 는 PTY 바이트를 **읽기만** 한다(변형 ❌ — 카드 스니퍼와 달리 화면에 손대지 않는다).
 * `poll` 은 지금 시각으로 상태를 계산해, **바뀌었을 때만** 그 상태를 돌려준다(신호 스팸 방지).
 */
export class TerminalStateTracker {
  private tail = '';
  private lastDataAt = 0;
  /** 화면의 **말**이 마지막으로 바뀐 시각 — 깜빡임(`isBlink`)은 치지 않는다. 막힘은 이것으로, 돌고 있나는 `lastDataAt` 으로 잰다. */
  private lastTextAt = 0;
  private reported: CmdTerminalState | null = null;
  private reportedReason: string | undefined;
  private reportedAt = 0;
  /** 답을 낸 순간의 화면. 그 아래로 새 줄이 붙는 동안은 지난 물음이고, 제자리에서 고쳐 그려지면 새 창이라 잊는다. */
  private answered: string[] | null = null;
  /** 프로그램이 마지막으로 말한 뒤 사용자가 글을 쳐 넣었나 — 입력 줄의 "1. … 2. …" 는 고르기 창이 아니다. */
  private typed = false;
  /** 사용자가 마지막으로 답을 낸 시각 — 여기서부터 다시 조용해야 유휴다. 앞선 침묵까지 세면 지시를 보내자마자 유휴로 읽힌다. */
  private answeredAt = Number.NEGATIVE_INFINITY;
  /** 그 답이 멈추라는 키였나 — 그 뒤 조용하면 곧 끝난 것으로 본다. 끊은 턴에는 훅이 오지 않는다(실측). */
  private stopped = false;
  /** 실제 화면을 읽는 길. 뷰(또는 보이지 않는 사본)가 채우고, 없으면 바이트 꼬리가 근거다. */
  readScreen: (() => readonly string[]) | null = null;
  /** 이 세션이 물음에 걸려 있다고 서버가 말하나 — 뷰가 채운다. 글자 하나로 답하는 창이 있어 답하는 키의 폭이 넓어진다. */
  isWaiting: () => boolean = () => false;
  /** §4 (CMD 2차 ⑩) — 같은 터미널에서 엔진이 직접 말한 것. 신고 한 건에 화면 판정과 함께 실린다. */
  readonly engine = new TerminalEngineState();

  constructor(now: number = Date.now()) {
    this.lastDataAt = now;
    this.lastTextAt = now;
  }

  /** PTY 바이트 도착 — 꼬리 갱신 + 마지막 출력 시각 갱신. */
  feed(data: string, now: number = Date.now()): void {
    if (!data) return;
    // 답한 창이 걷힌 순간을 놓치지 않게 조각마다 본다 — 1초 주기로만 보면, 걷히자마자 같은 모양으로 뜬 다음 창이 지난 물음으로 읽힌다.
    if (this.answered) this.promptLines();
    const blink = isBlink(data);
    // §4 (CMD 2차 ⑩(E)) — 친 글자의 에코와 재부착 재생은 일이 아니다. 화면 꼬리는 그래도 새로 적는다(막힘 판정의 근거).
    const echo = this.engine.isEcho(now);
    if (!this.engine.isReplaying) {
      if (!echo) this.lastDataAt = now;
      // 보낸 Enter 에 이어 곧바로 뜬 창도 다 그려진 뒤에 읽는다. 이미 막힌 창에서 고르느라 움직인 커서는 새 말이 아니다.
      if (!blink && !(echo && this.reported === 'blocked')) this.lastTextAt = now;
      if (!blink && !echo) this.typed = false;
    }
    if (!blink) this.tail = (this.tail + data).slice(-TAIL_MAX);
  }

  /** 사용자가 이 터미널에 쳤다. 답을 냈으면 떠 있던 물음은 지난 일이다 — 남기면 답한 뒤의 조용한 작업이 막힘으로 읽힌다. */
  noteInput(data: string, now: number = Date.now()): void {
    this.engine.noteInput(now);
    if (!isAnswerKey(data, this.reported === 'blocked' || this.isWaiting())) {
      if (!data.startsWith(ESC) || data.startsWith(PASTE_START)) this.typed = true;
      return;
    }
    this.typed = false;
    this.stopped = STOP_KEYS.has(data);
    this.answeredAt = now;
    this.answered = this.readScreen ? wordLines(this.readScreen()) : null;
    this.tail = '';
    this.engine.noteAnswer(now);
  }

  /** 판정에 쓸 글 줄 — 답한 물음까지는 뺀다. */
  private promptLines(): string[] {
    if (!this.readScreen) return tailLines(this.tail);
    const lines = wordLines(this.readScreen());
    const fresh = this.answered ? linesBelow(this.answered, lines) : null;
    if (!fresh) this.answered = null;
    return fresh ?? lines;
  }

  /** 화면의 말이 멎은 뒤에만 묻는다 — 지나가는 물음표를 줍지 않게. */
  private verdict(now: number): { blocked: boolean; reason?: string } | null {
    if (now - this.lastTextAt < CMD_BLOCKED_IDLE_MS || (this.typed && this.reported !== 'blocked')) return null;
    return classifyLines(this.promptLines());
  }

  /** 재부착 replay 등으로 화면이 리셋됐을 때 — 꼬리를 버린다(옛 화면으로 오판 방지). 조용하던 것으로 시작한다 — 탭을 볼 때마다 `working` 이 뜨지 않게. */
  reset(now: number = Date.now()): void {
    this.forget(now);
    this.reported = null;
    this.engine.beginReplay();
  }

  /** PTY 가 끝났다 — 같은 자리에 새 셸이 떠도 지난 화면·엔진의 말로 판정하지 않는다. */
  clear(now: number = Date.now()): void {
    this.forget(now);
    this.reported = 'idle';
    this.engine.clear();
  }

  private forget(now: number): void {
    this.tail = '';
    this.answered = null;
    this.answeredAt = Number.NEGATIVE_INFINITY;
    this.typed = this.stopped = false;
    this.lastDataAt = this.lastTextAt = now - CMD_IDLE_MS;
    this.reportedReason = undefined;
  }

  /** 지금 계산한 상태(전이가 없으면 null). `force` 면 같은 상태라도 한 번 돌려준다(첫 신고용). */
  poll(now: number = Date.now(), force = false): ({ state: CmdTerminalState; reason?: string } & TerminalEngineReport) | null {
    const quiet = now - this.lastDataAt;
    const verdict = this.verdict(now);
    let state: CmdTerminalState;
    let reason: string | undefined;

    if (verdict?.blocked) {
      state = 'blocked';
      reason = verdict.reason;
    } else if (quiet < CMD_BLOCKED_IDLE_MS) {
      state = 'working';
    } else if (now - Math.max(this.lastDataAt, this.answeredAt) >= (this.stopped ? CMD_BLOCKED_IDLE_MS : CMD_IDLE_MS)) {
      state = 'idle';
    } else {
      // 조용해지긴 했으나 프롬프트도 아니고 idle 이라 하기엔 이르다 — 직전 결론을 유지한다(여기서 흔들면 탭 도트가 초 단위로 깜빡인다).
      // 막힘은 물음이 걷히면 끝난 것이라 이어받지 않는다.
      state = this.reported && this.reported !== 'blocked' ? this.reported : 'working';
    }

    const engine = this.engine.drain(force, now);
    const overdue = (state === 'working' || this.engine.isWorking) && now - this.reportedAt >= CMD_WORKING_REPORT_MS;
    if (!force && !engine && !overdue && state === this.reported && reason === this.reportedReason) return null;
    this.reported = state;
    this.reportedReason = reason;
    this.reportedAt = now;
    return { state, ...(reason ? { reason } : {}), ...engine };
  }

  /** 마지막으로 신고한 상태 — 다른 칸만 바뀌어 다시 실어 보낼 때 쓴다. */
  get current(): { state: CmdTerminalState; reason?: string } | null {
    return this.reported ? { state: this.reported, ...(this.reportedReason ? { reason: this.reportedReason } : {}) } : null;
  }
}
