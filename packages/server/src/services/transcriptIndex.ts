/**
 * §9 (C) 대화 기록 색인 — "이 세션의 기록이 어디 있나"를 폴더 목록으로 답한다. 방송·감시·스윕이 세션마다 존재 확인을 하지 않게 한다.
 * 처음 한 번만 동기로 읽고, 그 뒤에는 수정 시각이 달라진 폴더만 비동기로 다시 읽는다.
 * 지금 이 순간의 답이 필요한 호출자(라우트·부활·되찾기)는 `resolveSessionJsonlPath` 를 쓴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../logger.js';
import { PROJECTS_DIR, matchProjectSlug, transcriptRootsToScan } from './sessionDiscovery.js';

const TRANSCRIPT_INDEX = {
  /** 물을 때 이보다 오래됐으면 뒤에서 다시 맞춘다(ms). */
  refreshMs: 2_000,
  /** 수정 시각을 안 올리는 파일 시스템에 대비해 이 간격마다 전부 다시 읽는다(ms). */
  fullRefreshMs: 60_000,
  /** 읽기 직전에 바뀐 폴더는 한 번 더 읽는다 — 수정 시각 눈금이 거친 곳(FAT 2초)에서 같은 눈금 안의 새 파일을 놓치지 않게. */
  racyMs: 2_000,
  parallel: 8,
  missedMax: 4_096,
} as const;

const JSONL_EXT = '.jsonl';

interface DirRecord { mtimeMs: number; readAt: number; ids: ReadonlySet<string> }
interface RootRecord { mtimeMs: number; readAt: number; dirs: Map<string, DirRecord> }

function idsOf(names: readonly string[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const name of names) if (name.endsWith(JSONL_EXT)) ids.add(name.slice(0, -JSONL_EXT.length));
  return ids;
}

function needsRead(rec: { mtimeMs: number; readAt: number }, mtimeMs: number, full: boolean): boolean {
  return full || rec.mtimeMs !== mtimeMs || rec.readAt - mtimeMs < TRANSCRIPT_INDEX.racyMs;
}

export class TranscriptIndex {
  private roots: Map<string, RootRecord> | null = null;
  private slugs = new Map<string, string>();
  private refreshedAt = 0;
  private fullAt = 0;
  private refreshing: Promise<void> | null = null;
  /** 물었는데 없던 세션 — 나중에 기록이 생기면 화면을 다시 밀 근거다. */
  private readonly missed = new Set<string>();

  constructor(private readonly onFound: () => void) {}

  /** 기록 경로. 어디에도 없으면 `null`. cwd 폴더가 먼저, 없으면 다른 폴더(워크트리로 격리된 세션). */
  locate(cwd: string, sessionId: string): string | null {
    const roots = this.roots ??= this.loadSync();
    this.refreshIfDue();
    const host = roots.get(PROJECTS_DIR);
    if (host) {
      const slug = this.slugOf(cwd, host);
      if (host.dirs.get(slug)?.ids.has(sessionId)) return path.join(PROJECTS_DIR, slug, sessionId + JSONL_EXT);
    }
    for (const [root, rec] of roots) {
      for (const [dir, { ids }] of rec.dirs) {
        if (ids.has(sessionId)) return path.join(root, dir, sessionId + JSONL_EXT);
      }
    }
    if (this.missed.size >= TRANSCRIPT_INDEX.missedMax) this.missed.clear();
    this.missed.add(sessionId);
    return null;
  }

  /** 돌고 있는 갱신이 끝날 때까지(시험용). */
  async settled(): Promise<void> {
    while (this.refreshing) await this.refreshing;
  }

  reset(): void {
    this.roots = null;
    this.slugs.clear();
    this.refreshedAt = 0;
    this.fullAt = 0;
    this.missed.clear();
  }

  private slugOf(cwd: string, host: RootRecord): string {
    let slug = this.slugs.get(cwd);
    if (slug === undefined) {
      slug = matchProjectSlug(cwd, [...host.dirs.keys()]);
      this.slugs.set(cwd, slug);
    }
    return slug;
  }

  private loadSync(): Map<string, RootRecord> {
    const now = Date.now();
    const roots = new Map<string, RootRecord>();
    for (const root of transcriptRootsToScan()) {
      try {
        const rec: RootRecord = { mtimeMs: fs.statSync(root).mtimeMs, readAt: now, dirs: new Map() };
        for (const e of fs.readdirSync(root, { withFileTypes: true })) {
          if (e.isFile()) continue;
          const dir = path.join(root, e.name);
          try {
            rec.dirs.set(e.name, { mtimeMs: fs.statSync(dir).mtimeMs, readAt: now, ids: idsOf(fs.readdirSync(dir)) });
          } catch { /* 폴더가 아니거나 못 읽는다 */ }
        }
        roots.set(root, rec);
      } catch { /* 그 홈에 아직 projects 가 없다 */ }
    }
    this.refreshedAt = now;
    this.fullAt = now;
    return roots;
  }

  private refreshIfDue(): void {
    const now = Date.now();
    if (this.refreshing || Math.abs(now - this.refreshedAt) < TRANSCRIPT_INDEX.refreshMs) return;
    this.refreshedAt = now;
    const full = Math.abs(now - this.fullAt) >= TRANSCRIPT_INDEX.fullRefreshMs;
    if (full) this.fullAt = now;
    this.refreshing = this.refresh(full)
      .catch((err: unknown) => logger.debug('[transcript-index] refresh failed', err))
      .finally(() => { this.refreshing = null; });
  }

  private async refresh(full: boolean): Promise<void> {
    const roots = this.roots;
    if (!roots) return;
    const wanted = transcriptRootsToScan();
    for (const root of [...roots.keys()]) if (!wanted.includes(root)) roots.delete(root);
    let found = false;
    for (const root of wanted) {
      const now = Date.now();
      const st = await fs.promises.stat(root).catch(() => null);
      if (!st) { roots.delete(root); continue; }
      let rec = roots.get(root);
      if (!rec) roots.set(root, rec = { mtimeMs: -1, readAt: 0, dirs: new Map() });
      if (needsRead(rec, st.mtimeMs, full)) {
        const entries = await fs.promises.readdir(root, { withFileTypes: true });
        const names = new Set(entries.filter((e) => !e.isFile()).map((e) => e.name));
        for (const name of [...rec.dirs.keys()]) if (!names.has(name)) rec.dirs.delete(name);
        for (const name of names) if (!rec.dirs.has(name)) rec.dirs.set(name, { mtimeMs: -1, readAt: 0, ids: new Set() });
        rec.mtimeMs = st.mtimeMs;
        rec.readAt = now;
        this.slugs.clear();
      }
      if (await this.refreshDirs(root, rec, full)) found = true;
    }
    if (found && this.roots === roots) this.onFound();
  }

  /** 달라진 폴더만 다시 읽는다. 찾던 세션이 나타났으면 `true`. */
  private async refreshDirs(root: string, rec: RootRecord, full: boolean): Promise<boolean> {
    let found = false;
    const names = [...rec.dirs.keys()];
    const one = async (name: string): Promise<void> => {
      const dir = path.join(root, name);
      const now = Date.now();
      try {
        const { mtimeMs } = await fs.promises.stat(dir);
        const prev = rec.dirs.get(name);
        if (!prev || !needsRead(prev, mtimeMs, full)) return;
        const ids = idsOf(await fs.promises.readdir(dir));
        rec.dirs.set(name, { mtimeMs, readAt: now, ids });
        for (const id of this.missed) {
          if (!ids.has(id)) continue;
          this.missed.delete(id);
          found = true;
        }
      } catch {
        rec.dirs.delete(name); // 사라졌거나 폴더가 아니다 — 돌아오면 뿌리의 수정 시각이 바뀐다.
      }
    };
    for (let i = 0; i < names.length; i += TRANSCRIPT_INDEX.parallel) {
      await Promise.all(names.slice(i, i + TRANSCRIPT_INDEX.parallel).map(one));
    }
    return found;
  }
}
