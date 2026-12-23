// §9 「끝나지 않는 멈춤」 (C)~(E) — 감시 워커의 판정(순수). 스레드·inspector·파일은 `hangWatchWorker.ts` 와 `hangWatch.ts` 가 맡는다.

/** 메인과 워커가 나눠 보는 칸(`Int32Array`). */
export const HANG_SLOT = { beat: 0, armed: 1, ended: 2, heapMB: 3 } as const;
export const HANG_SLOT_COUNT = 4;

/** 메인이 박동을 올리는 간격(ms). */
export const HANG_BEAT_MS = 500;
/** 워커가 박동을 보는 간격(ms). */
export const HANG_CHECK_MS = 250;
/** 첫 기록까지(ms). 그 뒤는 15·30·60초, 다음부터 1분마다. */
export const HANG_LOG_AT_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000];
export const HANG_LOG_REPEAT_MS = 60_000;
/** 메인이 이 안에(ms) 답하면 자바스크립트가 도는 중, 아니면 외부(디스크·자식 프로세스)를 기다리는 중이다. */
export const HANG_ANSWER_MS = 1_000;
/** 이만큼(ms) 넘게 멎어야 끊는다 — 큰 프로젝트를 여는 가장 긴 멈춤(실측 15.5초)의 두 배. */
export const HANG_STOP_MS = 30_000;
/** 끊기 전에 잇달아 곧바로 답해야 하는 횟수. */
export const HANG_STOP_ANSWERS = 3;
/** 워커 자신의 시계가 이만큼(ms) 비었으면 절전·프로세스 정지다 — 메인의 멈춤으로 세지 않는다. */
export const HANG_SUSPEND_GAP_MS = 2_000;
/** 정상 종료를 표시한 뒤에도 이만큼(ms) 살아 있으면 종료가 취소된 것이다(로그아웃 취소) — 표시를 거둔다. */
export const RUN_ENDED_GRACE_MS = 120_000;
/** 살아 있음을 적는 간격(ms). */
export const RUN_ALIVE_WRITE_MS = 30_000;

export const RUN_RECORD_FILE = 'main-run.json';

const FRAMES_IN_LINE = 6;
const NAME_MAX = 80;

export interface HangFrame {
  functionName: string;
  /** 스크립트 경로(모르면 빈 글). 줄에는 파일 이름만 적는다. */
  url: string;
  /** 1부터. */
  line: number;
}

/**
 * Node 가 비동기 문맥의 짝을 **자바스크립트로** 맞추는 자리. 이 안에서 끊으면 닫는 쪽이 돌지 않아
 * `async hook stack has become corrupted` 로 프로세스가 죽는다(Electron 31 실측). IPC·훅 메시지·HTTP·파일·자식 프로세스 콜백은 안전했다.
 */
const UNSTOPPABLE_FRAMES: ReadonlySet<string> = new Set(['listOnTimeout', 'processImmediate', 'runInAsyncScope']);

export function canStopSafely(frames: readonly HangFrame[]): boolean {
  return frames.length > 0 && !frames.some((f) => UNSTOPPABLE_FRAMES.has(f.functionName));
}

/** `fn (file.cjs:12) < caller (file.cjs:40)` — 안쪽부터. */
export function describeFrames(frames: readonly HangFrame[]): string {
  return frames.slice(0, FRAMES_IN_LINE).map((f) => {
    const name = (f.functionName || '(anonymous)').slice(0, NAME_MAX);
    const file = f.url.split(/[\\/]/).pop() ?? '';
    return file ? `${name} (${file}:${f.line})` : name;
  }).join(' < ');
}

export type HangAction =
  /** 메인을 잠깐 세워 어디서 도는지 묻는다 — 답은 `answered` 로. */
  | { type: 'ask' }
  | { type: 'log'; hangMs: number; running: boolean; where: string; note: '' | 'stopping' | 'unstoppable' }
  | { type: 'stop'; hangMs: number; where: string }
  | { type: 'recovered'; hangMs: number; stopped: boolean; where: string };

/** 박동을 보고 할 일을 낸다. 시각은 전부 워커의 단조 시계(ms). */
export class HangJudge {
  private lastBeat: number | null = null;
  private lastTickAt: number | null = null;
  private since = 0;
  private askedAt: number | null = null;
  /** 물은 것에 제때 답이 없어 이미 "기다리는 중"으로 적었다. */
  private overdue = false;
  private nextLog = 0;
  private answers = 0;
  private reported = false;
  private stopTried = false;
  private stopped = false;
  private where = '';

  tick(now: number, beat: number): HangAction[] {
    const gap = this.lastTickAt === null ? 0 : now - this.lastTickAt;
    this.lastTickAt = now;
    if (beat !== this.lastBeat || gap > HANG_SUSPEND_GAP_MS) {
      const moved = beat !== this.lastBeat;
      const out: HangAction[] = moved && this.reported
        ? [{ type: 'recovered', hangMs: now - this.since, stopped: this.stopped, where: this.where }]
        : [];
      this.lastBeat = beat;
      this.reset(now);
      return out;
    }
    const hangMs = now - this.since;
    if (this.askedAt !== null && !this.overdue && now - this.askedAt >= HANG_ANSWER_MS) {
      this.overdue = true;
      this.answers = 0;
      return [this.log(hangMs, false, '')];
    }
    if (hangMs < this.dueAt()) return [];
    this.nextLog += 1;
    // 답이 밀려 있으면 또 묻지 않는다 — 풀려날 때 한꺼번에 세우게 된다.
    if (this.askedAt !== null) return [this.log(hangMs, false, '')];
    this.askedAt = now;
    this.overdue = false;
    return [{ type: 'ask' }];
  }

  /** 메인이 섰다. 부르는 쪽은 낸 일을 한 뒤 곧바로 메인을 이어 돌린다. `armed` — 끊어도 되는 때인가(창이 떴고 종료 중이 아니다). */
  answered(now: number, beat: number, frames: readonly HangFrame[], armed: boolean): HangAction[] {
    const asked = this.askedAt;
    this.askedAt = null;
    // 그사이 풀렸거나, 외부를 기다리다 돌아온 순간이다 — 끊으면 안 되는 일을 끊게 된다.
    if (asked === null || this.overdue || beat !== this.lastBeat) {
      this.overdue = false;
      return [];
    }
    const hangMs = now - this.since;
    this.answers += 1;
    this.where = describeFrames(frames);
    const wantStop = armed && !this.stopTried && hangMs >= HANG_STOP_MS && this.answers >= HANG_STOP_ANSWERS;
    if (!wantStop) return [this.log(hangMs, true, '')];
    if (!canStopSafely(frames)) return [this.log(hangMs, true, 'unstoppable')];
    this.stopTried = true;
    this.stopped = true;
    return [this.log(hangMs, true, 'stopping'), { type: 'stop', hangMs, where: this.where }];
  }

  private dueAt(): number {
    const last = HANG_LOG_AT_MS.length - 1;
    const at = HANG_LOG_AT_MS[Math.min(this.nextLog, last)] ?? HANG_LOG_REPEAT_MS;
    return at + Math.max(0, this.nextLog - last) * HANG_LOG_REPEAT_MS;
  }

  private log(hangMs: number, running: boolean, note: '' | 'stopping' | 'unstoppable'): HangAction {
    this.reported = true;
    return { type: 'log', hangMs, running, where: running ? this.where : '', note };
  }

  private reset(now: number): void {
    this.since = now;
    this.askedAt = null;
    this.overdue = false;
    this.nextLog = 0;
    this.answers = 0;
    this.reported = false;
    this.stopTried = false;
    this.stopped = false;
    this.where = '';
  }
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

/** 멈춘 **동안** 남기는 줄. `main-stall.log` 의 다른 줄처럼 멈춤이 시작된 시각을 앞에 둔다. */
export function formatHangLine(action: Extract<HangAction, { type: 'log' | 'recovered' }>, at: number, heapMB: number): string {
  const head = `[${new Date(at - action.hangMs).toISOString()}] main-thread hang`;
  if (action.type === 'recovered') {
    return `${head} over after ${seconds(action.hangMs)}${action.stopped ? ' — the task was stopped' : ''}\n`;
  }
  const state = action.running ? `running ${action.where}` : 'waiting on the system (no script running)';
  const note = action.note === 'stopping' ? ' — stopping this task'
    : action.note === 'unstoppable' ? ' — cannot be stopped safely inside a timer' : '';
  return `${head} for ${seconds(action.hangMs)} and still going: ${state}${note} heapMB=${heapMB}\n`;
}

/** 한 실행의 살아 있음 기록(`logs/main-run.json`). */
export interface RunRecord {
  pid: number;
  version: string;
  startedAt: number;
  /** 메인이 마지막으로 움직인 시각(epoch ms). */
  aliveAt: number;
  heapMB: number;
  /** 정상 종료했다. */
  clean: boolean;
  /** 멎어 있으면 그 길이와 자리. */
  hang?: { ms: number; where: string };
}

export function parseRunRecord(text: string): RunRecord | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!num(r['pid']) || !num(r['startedAt']) || !num(r['aliveAt']) || typeof r['clean'] !== 'boolean') return null;
  const hang = r['hang'] as { ms?: unknown; where?: unknown } | undefined;
  return {
    pid: r['pid'],
    version: typeof r['version'] === 'string' ? r['version'] : 'unknown',
    startedAt: r['startedAt'],
    aliveAt: r['aliveAt'],
    heapMB: num(r['heapMB']) ? r['heapMB'] : 0,
    clean: r['clean'],
    ...(typeof hang === 'object' && hang !== null && num(hang.ms)
      ? { hang: { ms: hang.ms, where: typeof hang.where === 'string' ? hang.where : '' } } : {}),
  };
}

/** 지난 실행이 정상 종료하지 않았으면 `crash.log` 에 옮길 한 줄, 했으면 null. */
export function describeUncleanRun(prev: RunRecord | null): string | null {
  if (!prev || prev.clean || !isValidDate(prev.aliveAt)) return null;
  const up = Math.max(0, Math.round((prev.aliveAt - prev.startedAt) / 60_000));
  const hang = prev.hang
    ? ` — it had been hung for at least ${seconds(prev.hang.ms)}, ${prev.hang.where ? `running ${prev.hang.where}` : 'waiting on the system'}`
    : '';
  return `previous run ended without a clean exit (v${prev.version}, pid ${prev.pid}, last alive ${new Date(prev.aliveAt).toISOString()}, `
    + `up ${up}min, heap ${prev.heapMB}MB)${hang}`;
}

function isValidDate(ms: number): boolean {
  return Number.isFinite(new Date(ms).getTime());
}
