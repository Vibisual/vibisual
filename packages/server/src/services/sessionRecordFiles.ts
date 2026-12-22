/**
 * §9 — 설정 홈들(`~/.claude` + Cowork 홈)의 `sessions/*.json` 을 읽는 유일한 곳(여러 벌이면 한쪽만 고쳐진다).
 * 2초·10초 스윕은 비동기 판을 쓴다 — 파일 몇 개뿐이어도 디스크가 멎으면 동기 `readdir` 하나가 메인 스레드를 몇 초 세운다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { entrypointFromConfigHome, type SessionEntrypoint } from '@vibisual/shared';
import { listClaudeConfigHomes, listClaudeConfigHomesAsync, type ClaudeConfigHome } from './claudeConfigHomes.js';
import { pathKey } from './pathKey.js';

/** 세션 JSON 한 건 — 파일에서 뽑은 원시 필드 + **어느 홈에서 읽었는지**. */
export interface SessionRecord {
  file: string;
  sessionId: string;
  pid: number;
  cwd: string;
  /** 출처 홈이 정한다 — Cowork 의 `entrypoint` 값은 실측된 바 없어 추측하지 않는다. */
  entrypoint: SessionEntrypoint;
  /** `-1` = 못 읽었거나 JSON 이 아니다. */
  startedAt: number;
}

const SESSION_RECORDS = {
  /** 고친 지 이만큼 안 지난 파일을 읽은 결과는 믿지 않는다(ms) — 시계 눈금 안에서 같은 크기로 또 바뀌면 지문이 같다. FAT 의 눈금이 2초다. */
  racyMs: 2_000,
  /** 홈 하나에서 기억하는 파일 수. 넘는 것은 매번 읽는다. */
  maxKnownPerHome: 512,
} as const;

interface KnownFile { stamp: string; settled: boolean; record: SessionRecord }
type KnownHome = Map<string, KnownFile>;

/** 홈의 `sessions` 폴더 키 → 파일별 지난 읽기. 스캔마다 그때 보인 것으로 갈아 끼워 지워진 파일·홈이 남지 않는다. */
let knownHomes = new Map<string, KnownHome>();

export function __resetSessionRecordFilesForTest(): void {
  knownHomes = new Map();
}

function unreadable(file: string, startedAt: number): SessionRecord {
  return { file, sessionId: '', pid: 0, cwd: '', entrypoint: 'unknown', startedAt };
}

function parseRecord(file: string, text: string, source: ClaudeConfigHome['source']): SessionRecord {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return unreadable(file, -1);
  }
  if (typeof raw !== 'object' || raw === null) return unreadable(file, 0);
  const d = raw as Record<string, unknown>;
  return {
    file,
    sessionId: typeof d['sessionId'] === 'string' ? d['sessionId'] : '',
    pid: typeof d['pid'] === 'number' ? d['pid'] : 0,
    cwd: typeof d['cwd'] === 'string' ? d['cwd'] : '',
    entrypoint: entrypointFromConfigHome(d['entrypoint'], source),
    startedAt: typeof d['startedAt'] === 'number' ? d['startedAt'] : 0,
  };
}

/** 고친 시각을 되돌린 덮어쓰기는 ctime 이, 바꿔치기는 inode 가 드러낸다. */
function stampOf(st: fs.Stats): string {
  return `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;
}

function recall(before: KnownHome | undefined, file: string, stamp: string): KnownFile | null {
  const hit = before?.get(file);
  return hit?.settled && hit.stamp === stamp ? hit : null;
}

function remember(next: KnownHome, file: string, st: fs.Stats, readAt: number, record: SessionRecord): void {
  if (next.size >= SESSION_RECORDS.maxKnownPerHome) return;
  const settled = readAt - Math.max(st.mtimeMs, st.ctimeMs) >= SESSION_RECORDS.racyMs;
  next.set(file, { stamp: stampOf(st), settled, record });
}

const isRecordFile = (name: string): boolean => name.endsWith('.json');

/** 지금 이 순간의 답(훅·라우트용). 바뀌지 않은 파일은 `stat` 만 한다. */
export function readSessionRecords(): SessionRecord[] {
  const out: SessionRecord[] = [];
  const nextHomes = new Map<string, KnownHome>();
  for (const home of listClaudeConfigHomes()) {
    const dir = path.join(home.dir, 'sessions');
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter(isRecordFile);
    } catch {
      continue; // 홈이 아직 없거나 못 읽는다 — 설치 안 된 기계가 정상이다
    }
    const key = pathKey(dir);
    const before = knownHomes.get(key);
    const next: KnownHome = new Map();
    nextHomes.set(key, next);
    for (const file of files) {
      const abs = path.join(dir, file);
      try {
        const st = fs.statSync(abs);
        const hit = recall(before, file, stampOf(st));
        if (hit) {
          next.set(file, hit);
          out.push(hit.record);
          continue;
        }
        const readAt = Date.now();
        const record = parseRecord(file, fs.readFileSync(abs, 'utf8'), home.source);
        remember(next, file, st, readAt, record);
        out.push(record);
      } catch {
        out.push(unreadable(file, -1));
      }
    }
  }
  knownHomes = nextHomes;
  return out;
}

/** 같은 답을 메인 스레드를 세우지 않고. 한 파일씩 읽는다 — 디스크가 멎었을 때 libuv 스레드를 한 자리만 쓴다. */
export async function readSessionRecordsAsync(): Promise<SessionRecord[]> {
  const out: SessionRecord[] = [];
  const nextHomes = new Map<string, KnownHome>();
  for (const home of await listClaudeConfigHomesAsync()) {
    const dir = path.join(home.dir, 'sessions');
    let files: string[];
    try {
      files = (await fs.promises.readdir(dir)).filter(isRecordFile);
    } catch {
      continue;
    }
    const key = pathKey(dir);
    const before = knownHomes.get(key);
    const next: KnownHome = new Map();
    nextHomes.set(key, next);
    for (const file of files) {
      const abs = path.join(dir, file);
      try {
        const st = await fs.promises.stat(abs);
        const hit = recall(before, file, stampOf(st));
        if (hit) {
          next.set(file, hit);
          out.push(hit.record);
          continue;
        }
        const readAt = Date.now();
        const record = parseRecord(file, await fs.promises.readFile(abs, 'utf8'), home.source);
        remember(next, file, st, readAt, record);
        out.push(record);
      } catch {
        out.push(unreadable(file, -1));
      }
    }
  }
  knownHomes = nextHomes;
  return out;
}
