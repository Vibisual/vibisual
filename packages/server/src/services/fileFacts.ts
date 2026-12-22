/**
 * §9 (A) 파일 사실판 — 방송 경로가 묻는 "이 파일은 얼마나 크고 언제 바뀌었나"의 유일한 소유자.
 * 아는 경로는 지난 답을 바로 주고, 기한이 지났으면 워커가 다시 확인한다. 달라졌을 때만 `onChange` 로 알린다.
 * ⚠ 아는 경로를 여기서 동기로 다시 묻게 되돌리지 마라 — 노드 수천 개가 방송마다 메인 스레드를 잡는다.
 */
import fs from 'node:fs';
import { BackgroundWorker, workerSource } from './backgroundWorker.js';

export interface FileFact { size: number; mtimeMs: number }

const FILE_FACTS = {
  /** 이보다 오래된 답은 뒤에서 다시 확인한다(ms). */
  freshMs: 3_000,
  /** 처음 보는 경로를 그 자리에서 확인해 주는 몫 — 이 창마다 개수·시간 둘 다 넘지 않는다. 넘은 것은 뒤에서 채운다. */
  coldWindowMs: 200,
  coldMaxCount: 64,
  coldMaxMs: 8,
  /** 지워진 경로가 쌓이지 않게 넘으면 통째로 비운다(다시 물으면 된다). */
  maxEntries: 20_000,
  fallbackParallel: 32,
} as const;

interface StatReply { size: Float64Array; mtime: Float64Array }

const NOT_A_FILE = -1;

const statWorker = new BackgroundWorker<string[], StatReply>('fileFacts', () => workerSource(`
function handle(paths) {
  const size = new Float64Array(paths.length);
  const mtime = new Float64Array(paths.length);
  for (let i = 0; i < paths.length; i++) {
    let st;
    try { st = fs.statSync(paths[i], { throwIfNoEntry: false }); } catch { st = undefined; }
    if (st && st.isFile()) { size[i] = st.size; mtime[i] = Math.round(st.mtimeMs); }
    else size[i] = ${NOT_A_FILE};
  }
  return { size, mtime };
}
`));

export function stopFileFactsWorker(): void {
  statWorker.stop();
}

function toFact(st: fs.Stats | undefined): FileFact | null {
  return st?.isFile() ? { size: st.size, mtimeMs: Math.round(st.mtimeMs) } : null;
}

function statFactSync(absPath: string): FileFact | null {
  try {
    return toFact(fs.statSync(absPath, { throwIfNoEntry: false }));
  } catch {
    return null;
  }
}

/** 워커를 못 쓸 때의 길 — libuv 스레드에서 조금씩 확인한다. */
async function statFactsAsync(paths: readonly string[]): Promise<(FileFact | null)[]> {
  const out: (FileFact | null)[] = [];
  for (let i = 0; i < paths.length; i += FILE_FACTS.fallbackParallel) {
    out.push(...await Promise.all(paths.slice(i, i + FILE_FACTS.fallbackParallel)
      .map((p) => fs.promises.stat(p).then(toFact, () => null))));
  }
  return out;
}

async function statFacts(paths: string[]): Promise<(FileFact | null)[]> {
  const reply = await statWorker.request(paths);
  if (!reply) return statFactsAsync(paths);
  return paths.map((_, i) => (reply.size[i] === NOT_A_FILE ? null : { size: reply.size[i]!, mtimeMs: reply.mtime[i]! }));
}

interface FactEntry {
  /** `null` = 없거나 파일이 아니다(또는 아직 모름 — 그때 `checkedAt` 이 0). */
  fact: FileFact | null;
  checkedAt: number;
}

export class FileFacts {
  private readonly entries = new Map<string, FactEntry>();
  private readonly queue = new Set<string>();
  private inFlight: Promise<void> | null = null;
  private cold = { since: 0, count: 0, spentMs: 0 };

  constructor(private readonly onChange: () => void) {}

  /** 아는 답. 없거나 파일이 아니거나 아직 모르면 `undefined`. `touchedAt` 뒤로 확인한 적이 없으면 기한과 무관하게 다시 확인한다(방금 누가 만진 파일). */
  get(absPath: string, maxAgeMs: number = FILE_FACTS.freshMs, touchedAt = 0): FileFact | undefined {
    const now = Date.now();
    const known = this.entries.get(absPath);
    if (known) {
      if (known.checkedAt < touchedAt || Math.abs(now - known.checkedAt) >= maxAgeMs) this.enqueue(absPath);
      return known.fact ?? undefined;
    }
    if (this.entries.size >= FILE_FACTS.maxEntries) this.entries.clear();
    if (this.takeColdSlot(now)) {
      const from = performance.now();
      const fact = statFactSync(absPath);
      this.cold.spentMs += performance.now() - from;
      this.entries.set(absPath, { fact, checkedAt: now });
      return fact ?? undefined;
    }
    this.entries.set(absPath, { fact: null, checkedAt: 0 });
    this.enqueue(absPath);
    return undefined;
  }

  /** 걸어 둔 확인이 다 끝날 때까지(시험용). */
  async settled(): Promise<void> {
    while (this.inFlight || this.queue.size > 0) await (this.inFlight ?? Promise.resolve());
  }

  private takeColdSlot(now: number): boolean {
    if (Math.abs(now - this.cold.since) >= FILE_FACTS.coldWindowMs) this.cold = { since: now, count: 0, spentMs: 0 };
    if (this.cold.count >= FILE_FACTS.coldMaxCount || this.cold.spentMs >= FILE_FACTS.coldMaxMs) return false;
    this.cold.count += 1;
    return true;
  }

  private enqueue(absPath: string): void {
    this.queue.add(absPath);
    // 한 번에 하나만 떠 있다 — 같은 방송이 물은 것이 한 묶음으로 나가고, 그 사이 물은 것은 다음 묶음이 된다.
    this.inFlight ??= Promise.resolve().then(() => this.drain()).finally(() => { this.inFlight = null; });
  }

  private async drain(): Promise<void> {
    while (this.queue.size > 0) {
      const paths = [...this.queue];
      const facts = await statFacts(paths);
      const now = Date.now();
      let changed = false;
      for (let i = 0; i < paths.length; i++) {
        const absPath = paths[i]!;
        const fact = facts[i] ?? null;
        const before = this.entries.get(absPath)?.fact ?? null;
        this.entries.set(absPath, { fact, checkedAt: now });
        this.queue.delete(absPath);
        if (before?.size !== fact?.size || before?.mtimeMs !== fact?.mtimeMs) changed = true;
      }
      if (changed) this.onChange();
    }
  }
}
