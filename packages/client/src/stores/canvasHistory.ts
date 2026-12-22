import type { RequestFailReason } from '../utils/apiRequest.js';
import { invertOps, opSize, renameInOp, type CanvasOp, type OpOutcome } from './canvasHistoryOps.js';

/**
 * §5.4 #44 — 실행 취소·다시 실행 목록. 프로젝트마다 따로, 이 창의 메모리에만 산다(저장 ❌).
 * 두 목록 모두 "꺼냈을 때 할 일"을 들고 있다 — 취소 목록에는 한 일의 반대가, 다시 실행 목록에는 취소의 반대가 선다.
 */

export const CANVAS_HISTORY_MAX = 50;

/** 무엇을 한 기록인가 — `canvas.history.what.<kind>` 문구와 이름이 같다. */
export type CanvasActionKind = 'move' | 'tidy' | 'resizeBox' | 'createBox' | 'deleteBox' | 'createEdge' | 'deleteEdge' | 'trashAgents' | 'deleteSelection';
export type HistoryDirection = 'undo' | 'redo';

type Change = readonly CanvasOp[] | Promise<readonly CanvasOp[]>;

interface Entry {
  readonly kind: CanvasActionKind;
  /** 요청이 아직 가는 중이면 `null` — 자리는 한 차례대로 먼저 잡아 둔다. */
  ops: readonly CanvasOp[] | null;
}

interface Stacks {
  undo: Entry[];
  redo: Entry[];
  /** 적힌 새 조작의 수 — 취소가 서버를 다녀오는 사이 새 조작이 들어왔는지 본다. */
  recorded: number;
}

export interface StepResult {
  readonly direction: HistoryDirection;
  readonly kind: CanvasActionKind;
  /** 실제로 해낸 일. */
  readonly done: readonly CanvasOp[];
  /** 대상이 없거나 잠겨 건너뛴 수. */
  readonly gone: number;
  /** 서버가 받지 않아 남겨 둔 이유. */
  readonly reason?: RequestFailReason | undefined;
}

const count = (ops: readonly CanvasOp[]): number => ops.reduce((sum, op) => sum + opSize(op), 0);

export class CanvasHistory {
  private readonly projects = new Map<string, Stacks>();
  private readonly pending = new Set<Promise<void>>();
  private group: Promise<readonly CanvasOp[]>[] | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  private stacks(project: string): Stacks {
    const found = this.projects.get(project);
    if (found) return found;
    const made: Stacks = { undo: [], redo: [], recorded: 0 };
    this.projects.set(project, made);
    return made;
  }

  private push(list: Entry[], entry: Entry): void {
    list.push(entry);
    if (list.length > CANVAS_HISTORY_MAX) list.splice(0, list.length - CANVAS_HISTORY_MAX);
  }

  /** 한 일을 적는다. 서버 답을 기다려야 하면 약속을 넘긴다 — 거절된 일(빈 배열·실패)은 적히지 않는다. */
  record(project: string | null | undefined, kind: CanvasActionKind, change: Change): void {
    const settled = Promise.resolve(change).catch((): readonly CanvasOp[] => []);
    if (this.group) { this.group.push(settled); return; }
    if (!project) return;
    const stacks = this.stacks(project);
    const entry: Entry = { kind, ops: null };
    const fill = (done: readonly CanvasOp[]): void => {
      if (count(done) === 0) { stacks.undo = stacks.undo.filter((e) => e !== entry); return; }
      entry.ops = invertOps(done);
      // 새 조작 뒤에는 다시 실행할 앞날이 없다.
      stacks.redo = [];
      stacks.recorded += 1;
    };
    this.push(stacks.undo, entry);
    if (!(change instanceof Promise)) { fill(change); return; }
    const waiting = settled.then(fill).finally(() => { this.pending.delete(waiting); });
    this.pending.add(waiting);
  }

  /** `run` 안에서 적은 것을 기록 하나로 묶는다(여러 종류를 한 번에 지우기). */
  grouped(project: string | null | undefined, kind: CanvasActionKind, run: () => void): void {
    if (this.group) { run(); return; }
    const changes: Promise<readonly CanvasOp[]>[] = [];
    this.group = changes;
    try { run(); } finally { this.group = null; }
    if (changes.length > 0) this.record(project, kind, Promise.all(changes).then((all) => all.flat()));
  }

  depth(project: string | null | undefined): Readonly<Record<HistoryDirection, number>> {
    const stacks = project ? this.projects.get(project) : undefined;
    return { undo: stacks?.undo.length ?? 0, redo: stacks?.redo.length ?? 0 };
  }

  /** 다시 만들어 바뀐 id 를 이 프로젝트의 두 목록 전부에서 잇는다. */
  private rename(stacks: Stacks, from: string, to: string): void {
    for (const entry of [...stacks.undo, ...stacks.redo]) entry.ops = entry.ops?.map((op) => renameInOp(op, from, to)) ?? null;
  }

  /** 기록 하나를 꺼내 실행한다. 겹쳐 불러도 하나씩 차례로 돈다. 꺼낼 것이 없으면 `null`. */
  step(project: string, direction: HistoryDirection, perform: (op: CanvasOp) => Promise<OpOutcome>): Promise<StepResult | null> {
    const run = this.queue.then(() => this.stepNow(project, direction, perform));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async stepNow(project: string, direction: HistoryDirection, perform: (op: CanvasOp) => Promise<OpOutcome>): Promise<StepResult | null> {
    await Promise.all(this.pending);
    const stacks = this.stacks(project);
    const entry = stacks[direction].pop();
    if (!entry) return null;
    const recordedBefore = stacks.recorded;
    let todo = [...(entry.ops ?? [])];
    const done: CanvasOp[] = [];
    const rest: CanvasOp[] = [];
    let gone = 0;
    let reason: RequestFailReason | undefined;
    while (todo.length > 0) {
      const outcome = await perform(todo[0] as CanvasOp);
      todo = todo.slice(1);
      gone += outcome.gone;
      if (outcome.done) done.push(outcome.done);
      if (outcome.renamed) {
        const { from, to } = outcome.renamed;
        this.rename(stacks, from, to);
        todo = todo.map((op) => renameInOp(op, from, to));
      }
      if (outcome.rest) {
        // 서버에 닿지 않는데 나머지를 보내면 순서만 뒤바뀐다 — 남은 일을 통째로 둔다.
        rest.push(outcome.rest, ...todo);
        reason = outcome.reason;
        break;
      }
    }
    if (rest.length > 0) this.push(stacks[direction], { kind: entry.kind, ops: rest });
    const other = direction === 'undo' ? 'redo' : 'undo';
    // 취소하는 사이 새 조작이 적혔으면 다시 실행할 앞날은 이미 없다.
    if (done.length > 0 && (other === 'undo' || stacks.recorded === recordedBefore)) {
      this.push(stacks[other], { kind: entry.kind, ops: invertOps(done) });
    }
    return { direction, kind: entry.kind, done, gone, reason };
  }
}

/** 이 창의 기록 하나. */
export const canvasHistory = new CanvasHistory();
