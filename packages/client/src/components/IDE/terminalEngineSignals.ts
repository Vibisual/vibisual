import type { IMarker, Terminal } from '@xterm/xterm';
import {
  CMD_BLOCK_REASON_MAX,
  CMD_ENGINE_TITLE_MAX,
  CMD_INPUT_ECHO_GRACE_MS,
  CMD_PROGRAM_STATUS_LIMITS,
  CMD_PROGRAM_STATUS_REPLY,
  CMD_TURN_MARK_MAX,
  sanitizeCmdEngineText,
  type CmdAttentionEvent,
  type CmdAttentionKind,
  type CmdBlockedKind,
  type CmdEngineState,
  type CmdEngineStatus,
  type CmdTerminalProgress,
  type CmdTerminalSignal,
} from '@vibisual/shared';

// §4 (CMD 2차 ⑩) — 엔진이 터미널 제어열로 **직접 말한 것**을 받는 한 자리. 위쪽은 전부 순수 해석이고, xterm 을 아는 것은 맨 아래 부착 함수뿐이다.
// 여기서 내는 것도 신호다 — 무엇을 믿을지(훅 권위·폴백)는 서버가 정한다(§3.1).

/** 이 모듈이 받는 OSC 번호. 창 제목(0/2)은 xterm 이 이미 풀어 주므로 `onTitleChange` 로 받는다. */
export const ENGINE_OSC = { status: 7501, notify: 9, notifyUrxvt: 777, notifyKitty: 99, turnMark: 133 } as const;

// ─── 순수 해석 ───

/** 표준 base64(채움 생략 허용) → UTF-8. 깨졌으면 null. */
function decodeBase64Text(value: string): string | null {
  try {
    const padded = value.replace(/=+$/u, '');
    const bin = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** 규약: 풀린 글자에 제어문자(C0·DEL·C1)가 있으면 그 보고를 통째로 버린다. */
function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

export type ProgramStatusMessage =
  | { type: 'query' }
  | { type: 'clear'; id?: string }
  | { type: 'status'; status: CmdEngineStatus; progress?: number; title?: string; id?: string };

const ENGINE_STATES: readonly CmdEngineState[] = ['idle', 'working', 'done', 'blocked', 'error'];
const BLOCKED_KINDS: readonly CmdBlockedKind[] = ['permission', 'question', 'auth'];
const STATUS_PAIR_RE = /^([a-z]{1,16})=([A-Za-z0-9_.+,/=-]*)$/u;

/**
 * `OSC 7501` 본문 → 뜻. 쓸 것이 없으면 null(어긋난 짝은 건너뛰고, 상한 초과·모르는 state·깨진 base64 는 보고를 통째로 버린다).
 * `id` 가 붙은 **하위 기록**은 그 `id` 를 달아 돌려준다 — 받는 쪽은 막힘과 그 해제만 얹는다(하위 작업의 끝을 턴의 끝으로 읽지 않게).
 */
export function parseProgramStatus(data: string): ProgramStatusMessage | null {
  if (data === '?') return { type: 'query' };
  if (data.length > CMD_PROGRAM_STATUS_LIMITS.report) return null;
  const pairs = new Map<string, string>();
  for (const part of data.split(':')) {
    const m = STATUS_PAIR_RE.exec(part);
    if (m) pairs.set(m[1]!, m[2]!);
  }
  const id = pairs.get('id');
  if (id === '') return null;
  const sub = id === undefined ? {} : { id };
  const state = pairs.get('state');
  if (state === 'clear') return { type: 'clear', ...sub };
  const known = ENGINE_STATES.find((s) => s === state);
  if (!known) return null;

  const texts: { title?: string; msg?: string } = {};
  for (const [key, limit] of [['title', CMD_PROGRAM_STATUS_LIMITS.titleB64], ['msg', CMD_PROGRAM_STATUS_LIMITS.messageB64]] as const) {
    const raw = pairs.get(key);
    if (!raw) continue;
    const text = raw.length <= limit ? decodeBase64Text(raw) : null;
    if (text === null || hasControlChar(text)) return null;
    texts[key] = text;
  }

  const status: CmdEngineStatus = { state: known };
  const kind = BLOCKED_KINDS.find((k) => k === pairs.get('kind'));
  if (known === 'blocked' && kind) status.kind = kind;
  const message = sanitizeCmdEngineText(texts.msg ?? '', CMD_BLOCK_REASON_MAX);
  if (message) status.message = message;

  const out: ProgramStatusMessage = { type: 'status', status, ...sub };
  const percent = pairs.get('progress');
  if ((known === 'working' || known === 'blocked') && percent && /^\d{1,3}$/u.test(percent) && Number(percent) <= 100) {
    out.progress = Number(percent);
  }
  const title = sanitizeCmdEngineText(texts.title ?? '', CMD_ENGINE_TITLE_MAX);
  if (title) out.title = title;
  return out;
}

export type Osc9Message =
  | { type: 'progress'; progress: CmdTerminalProgress | null }
  | { type: 'notice'; text: string };

/**
 * `OSC 9` 본문 — 두 규약이 한 번호를 나눠 쓴다: `9;<글자>` 는 알림, `9;<숫자>[;…]` 는 ConEmu 하위 명령이다.
 * 하위 명령 중 `4`(진행률)만 받는다 — 나머지를 알림으로 읽으면 진행률 한 칸마다 알림이 뜬다.
 */
export function parseOsc9(data: string): Osc9Message | null {
  if (/^\d+(?:;|$)/u.test(data)) {
    const m = /^4;([0-4])(?:;(\d*))?/u.exec(data);
    if (!m) return null;
    if (m[1] === '0') return { type: 'progress', progress: null };
    const progress: CmdTerminalProgress = { tone: m[1] === '2' ? 'error' : m[1] === '4' ? 'paused' : 'normal' };
    if (m[1] !== '3' && m[2]) progress.percent = Math.min(100, Number(m[2]));
    return { type: 'progress', progress };
  }
  const text = sanitizeCmdEngineText(data, CMD_BLOCK_REASON_MAX);
  return text ? { type: 'notice', text } : null;
}

const joinNotice = (title: string, body: string): string =>
  sanitizeCmdEngineText([title, body].filter((s) => s.trim().length > 0).join(' — '), CMD_BLOCK_REASON_MAX);

/** `OSC 777;notify;<제목>;<본문>` → 한 줄. 알림이 아니거나 비었으면 null. */
export function parseOsc777(data: string): string | null {
  const [verb, title = '', ...body] = data.split(';');
  if (verb !== 'notify') return null;
  return joinNotice(title, body.join(';')) || null;
}

/** 조각으로 나뉘어 오는 알림을 한 번에 몇 개까지 모아 두나 — 끝내지 않는 프로그램이 메모리를 쥐지 않게. */
const KITTY_PENDING_MAX = 8;

/** `OSC 99`(kitty) — 제목·본문이 같은 `i` 로 나뉘어 오고 `d=0` 이면 아직 덜 왔다. 다 모이면 한 줄을 낸다. */
export class KittyNotificationAssembler {
  private pending = new Map<string, { title: string; body: string }>();

  push(data: string): string | null {
    const sep = data.indexOf(';');
    if (sep < 0) return null;
    const meta = new Map(data.slice(0, sep).split(':').map((kv) => {
      const eq = kv.indexOf('=');
      return (eq < 0 ? [kv, ''] : [kv.slice(0, eq), kv.slice(eq + 1)]) as [string, string];
    }));
    const part = meta.get('p') ?? 'title';
    if (part !== 'title' && part !== 'body') return null; // 질의·닫기·아이콘은 알림이 아니다.
    const raw = data.slice(sep + 1);
    const text = meta.get('e') === '1' ? decodeBase64Text(raw) : raw;
    if (text === null) return null;

    const id = meta.get('i') ?? '';
    const cur = this.pending.get(id) ?? { title: '', body: '' };
    cur[part] = (cur[part] + text).slice(0, CMD_PROGRAM_STATUS_LIMITS.report);
    if (meta.get('d') === '0') {
      this.pending.set(id, cur);
      const oldest = this.pending.keys().next().value;
      if (this.pending.size > KITTY_PENDING_MAX && oldest !== undefined) this.pending.delete(oldest);
      return null;
    }
    this.pending.delete(id);
    return joinNotice(cur.title, cur.body) || null;
  }
}

/** `OSC 133` 본문 → 표지 글자. 이어 쓰는 줄의 프롬프트(`k=s`·`k=c`)는 새 턴이 아니라서 null. */
export function parseTurnMark(data: string): 'prompt' | 'output' | 'end' | null {
  const [mark, ...params] = data.split(';');
  if (mark === 'A') return params.some((p) => p === 'k=s' || p === 'k=c') ? null : 'prompt';
  if (mark === 'C') return 'output';
  return mark === 'D' ? 'end' : null;
}

/**
 * 창 제목 → 칩에 올릴 글자. 맨 앞 그림 글자(도는 표시)는 걷는다 — 프레임마다 바뀌어 같은 제목이 매초 새 신호가 된다.
 * 셸이 제 실행 파일 경로를 제목으로 올린 것은 제목이 아니다 — Windows 콘솔의 기본값이고, 명령을 띄우면 뒤에 ` - <명령>` 이 붙는다.
 */
export function normalizeWindowTitle(raw: string): string {
  const title = sanitizeCmdEngineText(raw, CMD_ENGINE_TITLE_MAX * 2).replace(/^[^\p{L}\p{N}/~.([]+/u, '');
  if (/^(?:[A-Za-z]:|\\\\)[^"]*?\.exe(?:\s+-\s.*)?$/iu.test(title)) return '';
  return sanitizeCmdEngineText(title, CMD_ENGINE_TITLE_MAX);
}

const TERMINAL_REPLY_RE = new RegExp(`^${String.fromCharCode(27)}(?:\\[[?>=]?[\\d;]*(?:[cRn]|\\$y)|[\\]P])`, 'u');

/** xterm 이 프로그램의 질의에 스스로 보낸 답인가(장치 속성·커서 자리·색 질의) — 사람이 친 것이 아니다. */
export function isTerminalReply(data: string): boolean {
  return TERMINAL_REPLY_RE.test(data);
}

/** 지금 화면 맨 윗줄에서 이전/다음 턴 줄. 갈 곳이 없으면 null. */
export function pickTurnLine(lines: readonly number[], viewportY: number, dir: 'prev' | 'next'): number | null {
  const ahead = lines.filter((l) => (dir === 'prev' ? l < viewportY : l > viewportY));
  if (ahead.length === 0) return null;
  return dir === 'prev' ? Math.max(...ahead) : Math.min(...ahead);
}

// ─── 한 터미널의 엔진 상태 ───

/** 서버로 올릴 신호 중 엔진 몫(`TerminalStateTracker.poll` 이 화면 판정에 얹는다). */
export type TerminalEngineReport = Pick<CmdTerminalSignal, 'engine' | 'progress' | 'title' | 'attention' | 'viewing' | 'answeredAgoMs'>;

/** 한 tick 에 겹친 알림 중 무엇을 남기나 — 큰 쪽. 턴 하나의 끝을 OSC 7501·OSC 9·BEL 로 겹쳐 알리는 엔진이 있다. */
const ATTENTION_RANK: Record<CmdAttentionKind, number> = { bell: 0, notice: 1, turnEnd: 2, error: 3 };

/** `undefined` = 한 번도 안 왔다(서버에 보내지 않는다), `null` = 왔다가 걷혔다. */
interface EngineFields {
  engine?: CmdEngineStatus | null;
  progress?: CmdTerminalProgress | null;
  title?: string | null;
}
const FIELD_KEYS = ['engine', 'progress', 'title'] as const;

/** 하위 기록의 막힘을 몇 개까지 들고 있나 — 걷는 말을 보내지 않는 프로그램이 메모리를 쥐지 않게. */
const SUB_BLOCK_MAX = 8;

/** 설명 없이 온 막힘에 바로 앞의 알림 글을 이유로 붙인다 — 코덱스는 승인 창을 `OSC 9` 로 먼저 알리고 `7501` 에는 종류만 싣는다(실측). */
const withNotice = (status: CmdEngineStatus, notice: string | null): CmdEngineStatus =>
  status.state === 'blocked' && !status.message && notice ? { ...status, message: notice } : status;

/** 엔진 신호를 모아 두었다가 **바뀐 것만** 내주는 상자. xterm 을 모른다 — 뷰가 없는 터미널도 이것을 쓴다. */
export class TerminalEngineState {
  private status: CmdEngineStatus | null | undefined;
  /** `id` 를 단 하위 기록의 막힘 — 루트가 무어라 하든 사람이 답해야 하는 창이다. 넣은 차례가 곧 최근 순이다. */
  private subBlocks = new Map<string, CmdEngineStatus>();
  /** 마지막 상태 보고 뒤에 온 알림 글. 다음 보고가 오면 비운다 — 지난 턴의 끝 알림이 다음 막힘의 이유가 되지 않게. */
  private noticeSinceStatus: string | null = null;
  private statusProgress: CmdTerminalProgress | null = null;
  private statusTitle: string | null = null;
  private oscProgress: CmdTerminalProgress | null | undefined;
  private windowTitle: string | null | undefined;
  private attention: CmdAttentionEvent | null = null;
  private kitty = new KittyNotificationAssembler();
  private sent: Partial<Record<(typeof FIELD_KEYS)[number], string>> = {};
  private replaying = false;
  private lastInputAt = Number.NEGATIVE_INFINITY;
  private answeredAt: number | null = null;

  /** 사용자가 이 터미널을 보고 있나 — 뷰가 채운다. */
  isViewing: () => boolean = () => false;
  /** 재부착 재생이 시작됐다 — 부착 함수가 그 조각이 다 풀린 때를 알려 준다(`endReplay`). */
  onReplayStart: (() => void) | null = null;

  /** 제어열 하나. 돌려준 글자가 있으면 PTY 로 그대로 답한다(지원 질의). */
  handleOsc(ident: number, data: string): string | null {
    if (ident === ENGINE_OSC.status) return this.handleStatus(data);
    if (ident === ENGINE_OSC.notify) {
      const msg = parseOsc9(data);
      if (msg?.type === 'progress') this.oscProgress = msg.progress;
      else if (msg) this.notice(msg.text);
    } else if (ident === ENGINE_OSC.notifyUrxvt || ident === ENGINE_OSC.notifyKitty) {
      const text = ident === ENGINE_OSC.notifyUrxvt ? parseOsc777(data) : this.kitty.push(data);
      if (text) this.notice(text);
    } else if (ident === ENGINE_OSC.turnMark && parseTurnMark(data) === 'end' && this.oscProgress) {
      this.oscProgress = null; // 명령이 끝났는데 진행률을 안 걷고 죽은 프로그램 — 막대가 영영 남지 않게.
    }
    return null;
  }

  /** 친 글자 뒤의 BEL 은 셸이 낸 "그건 안 된다"이지 부르는 소리가 아니다. */
  handleBell(now: number = Date.now()): void {
    if (!this.isEcho(now)) this.raise('bell');
  }

  handleWindowTitle(raw: string): void {
    const title = normalizeWindowTitle(raw);
    if (title || this.windowTitle) this.windowTitle = title || null;
  }

  noteInput(now: number = Date.now()): void {
    this.lastInputAt = now;
  }

  /** §4 (CMD 2차 ⑪(E)) — 사용자가 물음에 답하는 키를 눌렀다. 훅이 세운 막힘은 거절(Esc)을 알려 주는 훅이 없어 이것으로 걷는다. */
  noteAnswer(now: number = Date.now()): void {
    this.answeredAt = now;
  }

  /** §4 (CMD 2차 ⑩(E)) — 지금 온 출력이 방금 친 글자의 에코인가. */
  isEcho(now: number = Date.now()): boolean {
    return now - this.lastInputAt < CMD_INPUT_ECHO_GRACE_MS;
  }

  /** 재부착 재생 — 지난 출력을 다시 흘리는 동안의 알림·지원 질의는 이미 지난 일이다. 답하면 그 글자가 입력 줄에 찍힌다. */
  beginReplay(): void {
    this.replaying = true;
    if (this.onReplayStart) this.onReplayStart();
    else this.endReplay();
  }

  endReplay(): void {
    this.replaying = false;
  }

  get isReplaying(): boolean {
    return this.replaying;
  }

  /** 엔진이 지금 일한다고 말하고 있나 — 화면이 조용해도 도는 것이다. */
  get isWorking(): boolean {
    return this.status?.state === 'working';
  }

  /** PTY 가 끝났다 — 같은 termId 로 새 셸이 떠도 지난 엔진의 말이 남지 않게 처음으로 돌린다(서버 쪽은 `exited` 가 비운다). */
  clear(): void {
    this.status = undefined;
    this.subBlocks.clear();
    this.noticeSinceStatus = null;
    this.statusProgress = null;
    this.statusTitle = null;
    this.oscProgress = undefined;
    this.windowTitle = undefined;
    this.attention = null;
    this.answeredAt = null;
    this.sent = {};
  }

  /** 지난번 뒤로 바뀐 것. 없으면 null. `force` 면 들은 것을 전부 다시 낸다. */
  drain(force = false, now: number = Date.now()): TerminalEngineReport | null {
    const fields = this.fields();
    const out: TerminalEngineReport = {};
    for (const key of FIELD_KEYS) {
      const value = fields[key];
      if (value === undefined) continue;
      const sig = JSON.stringify(value);
      if (!force && this.sent[key] === sig) continue;
      this.sent[key] = sig;
      Object.assign(out, { [key]: value });
    }
    if (this.attention) {
      out.attention = this.attention;
      out.viewing = this.isViewing();
      this.attention = null;
    }
    if (this.answeredAt !== null) {
      // 시각이 아니라 흐른 시간으로 — 폰에서 열면 이 시계와 서버 시계가 다르다.
      out.answeredAgoMs = Math.max(0, now - this.answeredAt);
      this.answeredAt = null;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  private fields(): EngineFields {
    const progress = this.statusProgress ?? this.oscProgress;
    const title = this.statusTitle ?? this.windowTitle;
    let engine = this.status;
    for (const blocked of this.subBlocks.values()) engine = blocked; // 가장 최근의 하위 막힘이 루트보다 앞선다.
    return {
      ...(engine === undefined ? {} : { engine }),
      // 한 번 보낸 값은 사라져도 `null` 로 걷어 준다 — 안 그러면 서버에 옛 값이 남는다.
      ...(progress ? { progress } : this.sent.progress ? { progress: null } : {}),
      ...(title ? { title } : this.sent.title ? { title: null } : {}),
    };
  }

  private handleStatus(data: string): string | null {
    const msg = parseProgramStatus(data);
    if (!msg) return null;
    if (msg.type === 'query') return this.replaying ? null : CMD_PROGRAM_STATUS_REPLY;
    const notice = this.noticeSinceStatus;
    this.noticeSinceStatus = null;
    if (msg.id !== undefined) {
      this.handleSubStatus(msg.id, msg.type === 'status' ? withNotice(msg.status, notice) : null);
      return null;
    }
    const prev = this.status?.state;
    if (msg.type === 'clear') {
      // 온 적도 없는 기록을 걷으면 그대로 둔다 — `null` 이 되면 "왔다가 걷혔다"로 읽힌다.
      if (this.status) this.status = null;
      this.statusProgress = null;
      this.statusTitle = null;
      return null;
    }
    this.status = withNotice(msg.status, notice);
    this.statusProgress = msg.progress === undefined ? null : { percent: msg.progress, tone: 'normal' };
    this.statusTitle = msg.title ?? null;
    const { state, message } = msg.status;
    if (state !== 'working' && state !== 'blocked' && this.oscProgress) this.oscProgress = null;
    // 가장자리에서만 — 같은 `done` 을 되풀이 보고하는 엔진이 매번 알림을 만들지 않게.
    if (state === 'done' && prev !== 'done') this.raise('turnEnd', message);
    if (state === 'error' && prev !== 'error') this.raise('error', message);
    return null;
  }

  /** 하위 기록은 막힘과 그 해제만 얹는다 — 하위 작업의 끝은 턴의 끝이 아니라서 주의도 내지 않는다. */
  private handleSubStatus(id: string, status: CmdEngineStatus | null): void {
    const had = this.subBlocks.delete(id);
    if (status?.state === 'blocked') {
      this.subBlocks.set(id, status);
      const oldest = this.subBlocks.keys().next().value;
      if (this.subBlocks.size > SUB_BLOCK_MAX && oldest !== undefined) this.subBlocks.delete(oldest);
    } else if (had && this.status === undefined) {
      this.status = null; // 루트가 말한 적 없어도 서버에 선 막힘은 걷어야 한다 — `null` = 왔다가 걷혔다.
    }
  }

  private notice(text: string): void {
    this.noticeSinceStatus = text;
    this.raise('notice', text);
  }

  private raise(kind: CmdAttentionKind, text?: string): void {
    if (this.replaying) return;
    const prev = this.attention;
    const next: CmdAttentionEvent = text ? { kind, text } : { kind };
    if (!prev) {
      this.attention = next;
      return;
    }
    const [top, low] = ATTENTION_RANK[kind] >= ATTENTION_RANK[prev.kind] ? [next, prev] : [prev, next];
    const merged = top.text ?? low.text;
    this.attention = merged ? { kind: top.kind, text: merged } : { kind: top.kind };
  }
}

// ─── xterm 부착(얇게) ───

export interface TerminalEngineAttachOptions {
  engine: TerminalEngineState;
  /** PTY 로 되돌려 쓰기 — 지원 질의의 답에만 쓴다(개행 없음). */
  reply: (data: string) => void;
  isViewing: () => boolean;
  /** 사용자가 친 것 — xterm 이 질의에 스스로 보낸 답은 뺀다. */
  onInput: (data: string) => void;
  /** 이동할 수 있는 턴 표지 수가 바뀌었다(버튼 켜고 끄기). */
  onTurnMarks: (count: number) => void;
}

export interface TerminalEngineAttachment {
  /** 움직였으면 true — 갈 곳이 없으면 false(단축키를 셸에 넘긴다). */
  jumpTurn: (dir: 'prev' | 'next') => boolean;
  dispose: () => void;
}

/** 열린 xterm 에 엔진 신호 처리기를 붙인다. xterm 이 이미 푸는 바이트에서 뽑으므로 새 스트림이 없다. */
export function attachTerminalEngineSignals(term: Terminal, opts: TerminalEngineAttachOptions): TerminalEngineAttachment {
  const { engine, reply, isViewing, onInput, onTurnMarks } = opts;
  let disposed = false;
  let marks: IMarker[] = [];
  let markedThisTurn = false;

  const liveLines = (): number[] => marks.filter((m) => !m.isDisposed && m.line >= 0).map((m) => m.line);
  const notifyMarks = (): void => { if (!disposed) onTurnMarks(marks.length); };
  const addMark = (): void => {
    // 대체 화면(전체 화면 TUI)에는 스크롤백이 없어 xterm 이 표지를 주지 않는다 — 그때는 조용히 넘긴다.
    const marker = term.registerMarker(0) as IMarker | undefined;
    if (!marker) return;
    // 같은 줄을 다시 그린 프롬프트는 새 턴이 아니다.
    if (marks.some((m) => m.line === marker.line)) { marker.dispose(); return; }
    marks.push(marker);
    marker.onDispose(() => { marks = marks.filter((m) => m !== marker); notifyMarks(); });
    if (marks.length > CMD_TURN_MARK_MAX) marks[0]?.dispose();
    notifyMarks();
  };
  const handleMark = (data: string): void => {
    const mark = parseTurnMark(data);
    if (mark === 'end') markedThisTurn = false;
    // 프롬프트 표지 없이 출력 표지만 내는 프로그램도 턴 하나에 표지 하나를 갖는다.
    else if (mark === 'prompt' || (mark === 'output' && !markedThisTurn)) { addMark(); markedThisTurn = true; }
  };

  engine.isViewing = isViewing;
  // 재생 조각은 이 호출이 끝난 **뒤에** xterm 쓰기 줄에 선다. 빈 쓰기를 그 다음에 세워 그 콜백을 "다 풀렸다"로 읽는다.
  engine.onReplayStart = () => {
    markedThisTurn = false;
    queueMicrotask(() => {
      if (disposed) { engine.endReplay(); return; }
      term.write('', () => engine.endReplay());
    });
  };

  const onOsc = (ident: number) => term.parser.registerOscHandler(ident, (data) => {
    const answer = engine.handleOsc(ident, data);
    if (answer) reply(answer);
    if (ident === ENGINE_OSC.turnMark) handleMark(data);
    return true;
  });
  const disposables = [
    ...Object.values(ENGINE_OSC).map(onOsc),
    term.onBell(() => engine.handleBell()),
    term.onTitleChange((title) => engine.handleWindowTitle(title)),
    // `onKey` 로 바꾸지 마라 — 한글 조합과 붙여넣기가 거기로는 오지 않는다.
    term.onData((data) => { if (!isTerminalReply(data)) onInput(data); }),
  ];

  return {
    jumpTurn: (dir) => {
      const line = pickTurnLine(liveLines(), term.buffer.active.viewportY, dir);
      if (line === null) {
        if (dir === 'prev' || marks.length === 0) return false;
        term.scrollToBottom();
        return true;
      }
      term.scrollToLine(line);
      return true;
    },
    dispose: () => {
      disposed = true;
      engine.isViewing = () => false;
      engine.onReplayStart = null;
      engine.endReplay();
      for (const d of disposables) d.dispose();
      for (const m of [...marks]) m.dispose();
    },
  };
}
