import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SESSION_LEDGER_DECISION_MAX_CHARS,
  SESSION_LEDGER_DECISIONS_MAX,
  SESSION_LEDGER_DIRECTIVES_MAX,
  SESSION_LEDGER_ENTRY_MAX_CHARS,
  SESSION_LEDGERS_MAX_PER_PROJECT,
} from '@vibisual/shared';
import type { SessionLedgerEntryKind, SessionLedgerOrigin } from '@vibisual/shared';
import { SessionLedgerService, ledgerFileName, resolveLedgerLineage, type SessionLedgerDeps } from './sessionLedger.js';

// §5.26 (K) — 세션 장부: 덧붙이기만 하는 기록 + 접은 모양. 쓰기 실패는 거짓말 없이 센다.

const PROJECT = 'demo';
const LINEAGE = 'sub-1';
const DAY = 24 * 60 * 60 * 1000;

let tmp: string;
let dir: string;
let trashed: string[];
let failAppend: boolean;

function deps(over: Partial<SessionLedgerDeps> = {}): SessionLedgerDeps {
  return {
    ledgerDir: (p) => (p === PROJECT ? dir : null),
    trash: (_p, file) => {
      trashed.push(file);
      fs.rmSync(file, { force: true });
      return true;
    },
    append: (file, data) => {
      if (failAppend) throw new Error('disk full');
      fs.appendFileSync(file, data, 'utf8');
    },
    ...over,
  };
}

function origin(over: Partial<SessionLedgerOrigin> = {}): SessionLedgerOrigin {
  return { at: 1000, via: 'queue', ...over };
}

function add(svc: SessionLedgerService, id: string, text: string, kind: SessionLedgerEntryKind = 'directive', lineageId = LINEAGE, now = 1000) {
  return svc.record({ projectName: PROJECT, lineageId, id, kind, text, origin: origin({ at: now, ...(kind !== 'directive' ? { via: 'agent' } : {}) }) }, now);
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vib-ledger-'));
  dir = path.join(tmp, 'insurance', 'ledger');
  trashed = [];
  failAppend = false;
});

afterEach(() => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 정리 실패는 시험 결과가 아니다 */ }
});

describe('resolveLedgerLineage — 계보 키', () => {
  it('탭이 있으면 탭 id, 물려받은 키가 있으면 그것, 탭이 없으면 CLI 세션 UUID', () => {
    expect(resolveLedgerLineage({ id: 'sub-a' }, 'uuid-1')).toBe('sub-a');
    expect(resolveLedgerLineage({ id: 'sub-b', ledgerLineageId: 'sub-a' }, 'uuid-2')).toBe('sub-a');
    expect(resolveLedgerLineage(undefined, 'uuid-3')).toBe('uuid-3');
  });

  it('파일 이름은 경로 문자를 좁힌다', () => {
    expect(ledgerFileName('../x/y')).toBe('.._x_y.jsonl');
    expect(ledgerFileName('sub-1')).toBe('sub-1.jsonl');
  });
});

describe('record — 적기와 접기', () => {
  it('적힌 순서대로 접히고 색인 수가 맞는다', () => {
    const svc = new SessionLedgerService(deps());
    expect(add(svc, 'cmd:1', '첫 지시').ok).toBe(true);
    expect(add(svc, 'agent:1', 'A 대신 B 로 간다', 'decision').ok).toBe(true);
    expect(add(svc, 'agent:2', 'main 에 직접 push 금지', 'prohibition').ok).toBe(true);
    const list = svc.list(PROJECT, LINEAGE);
    expect(list.map((e) => e.id)).toEqual(['cmd:1', 'agent:1', 'agent:2']);
    const idx = svc.index(PROJECT, LINEAGE)!;
    expect(idx.counts).toMatchObject({ directives: 1, decisions: 1, prohibitions: 1, pinned: 2, deleted: 0 });
    expect(fs.existsSync(path.join(dir, 'sub-1.jsonl'))).toBe(true);
  });

  it('결정·금지는 적히는 순간 고정이다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'agent:1', '결정', 'decision');
    add(svc, 'cmd:1', '지시');
    const byId = new Map(svc.list(PROJECT, LINEAGE).map((e) => [e.id, e]));
    expect(byId.get('agent:1')?.pinned).toBe(true);
    expect(byId.get('cmd:1')?.pinned).toBeUndefined();
  });

  it('같은 id 는 두 번 적지 않는다(재전송·재시도 멱등)', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    const again = add(svc, 'cmd:1', '지시');
    expect(again).toMatchObject({ ok: true, duplicate: true });
    expect(svc.list(PROJECT, LINEAGE)).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, 'sub-1.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('빈 글은 적지 않는다', () => {
    const svc = new SessionLedgerService(deps());
    expect(add(svc, 'cmd:1', '   ').error).toBe('empty');
    expect(svc.hasAny(PROJECT)).toBe(false);
  });

  it('저장 폴더를 모르면 no-dir', () => {
    const svc = new SessionLedgerService(deps({ ledgerDir: () => null }));
    expect(add(svc, 'cmd:1', '지시').error).toBe('no-dir');
  });

  it('긴 지시는 자르고 표시한다 · 에이전트 신고는 더 짧게', () => {
    const svc = new SessionLedgerService(deps());
    const long = add(svc, 'cmd:1', 'x'.repeat(SESSION_LEDGER_ENTRY_MAX_CHARS + 50));
    expect(long.truncated).toBe(true);
    const agent = add(svc, 'agent:1', 'y'.repeat(SESSION_LEDGER_DECISION_MAX_CHARS + 50), 'decision');
    expect(agent.truncated).toBe(true);
    const byId = new Map(svc.list(PROJECT, LINEAGE).map((e) => [e.id, e]));
    expect(byId.get('cmd:1')!.text.length).toBeLessThanOrEqual(SESSION_LEDGER_ENTRY_MAX_CHARS + 1);
    expect(byId.get('agent:1')!.text.length).toBeLessThanOrEqual(SESSION_LEDGER_DECISION_MAX_CHARS + 1);
    expect(byId.get('cmd:1')!.truncated).toBe(true);
  });

  it('쓰기에 실패하면 적었다고 하지 않고 `unrecorded` 로 센다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    failAppend = true;
    const out = add(svc, 'cmd:2', '두 번째');
    expect(out).toMatchObject({ ok: false, error: 'unwritable' });
    expect(svc.index(PROJECT, LINEAGE)?.unrecorded).toBe(1);
    expect(svc.list(PROJECT, LINEAGE)).toHaveLength(1);
  });

  it('캐시가 비어도 파일에서 같은 모양으로 다시 접힌다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'edit', id: 'cmd:1', text: '고친 지시' });
    const revived = new SessionLedgerService(deps());
    revived.restore(PROJECT, svc.toCheckpoint(PROJECT));
    const [e] = revived.list(PROJECT, LINEAGE);
    expect(e?.text).toBe('고친 지시');
    expect(e?.editedAt).toBeDefined();
  });
});

describe('상한 — 밀린 것은 수로 남는다', () => {
  it('지시가 상한을 넘으면 오래된 고정 안 된 줄부터 밀리고 `retired` 가 센다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:pin', '고정할 지시', 'directive', LINEAGE, 1);
    svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'pin', id: 'cmd:pin' });
    for (let i = 0; i < SESSION_LEDGER_DIRECTIVES_MAX + 2; i += 1) add(svc, `cmd:${i}`, `지시 ${i}`, 'directive', LINEAGE, 10 + i);
    const live = svc.list(PROJECT, LINEAGE).filter((e) => !e.deletedAt);
    expect(live.length).toBe(SESSION_LEDGER_DIRECTIVES_MAX);
    expect(live.some((e) => e.id === 'cmd:pin')).toBe(true);
    expect(live.some((e) => e.id === 'cmd:0')).toBe(false);
    expect(svc.index(PROJECT, LINEAGE)?.retired.directives).toBe(3);
  });

  it('밀린 줄의 id 가 다시 와도 새 줄이 되지 않는다', () => {
    const svc = new SessionLedgerService(deps());
    for (let i = 0; i < SESSION_LEDGER_DECISIONS_MAX + 1; i += 1) add(svc, `agent:${i}`, `결정 ${i}`, 'decision', LINEAGE, i);
    expect(add(svc, 'agent:0', '결정 0', 'decision').duplicate).toBe(true);
    expect(svc.index(PROJECT, LINEAGE)?.retired.decisions).toBe(1);
  });
});

describe('edit — 사람은 무엇이든, 에이전트는 자기 줄의 글만', () => {
  it('지움·되살림·고정·풀기', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'delete', id: 'cmd:1' }).ok).toBe(true);
    expect(svc.index(PROJECT, LINEAGE)?.counts.deleted).toBe(1);
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'restore', id: 'cmd:1' }).ok).toBe(true);
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'pin', id: 'cmd:1' }).ok).toBe(true);
    expect(svc.index(PROJECT, LINEAGE)?.counts).toMatchObject({ deleted: 0, pinned: 1 });
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'unpin', id: 'cmd:1' }).ok).toBe(true);
    expect(svc.index(PROJECT, LINEAGE)?.counts.pinned).toBe(0);
  });

  it('사람이 줄을 더하면 user: id 로 선다', () => {
    const svc = new SessionLedgerService(deps());
    const out = svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'add', kind: 'prohibition', text: 'DB 스키마 바꾸지 말 것' });
    expect(out.ok).toBe(true);
    expect(out.id.startsWith('user:')).toBe(true);
    expect(svc.list(PROJECT, LINEAGE)[0]).toMatchObject({ kind: 'prohibition', pinned: true });
  });

  it('에이전트는 사람의 지시도, 사람이 고친 자기 줄도 못 고친다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    add(svc, 'agent:1', '결정', 'decision');
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'edit', id: 'cmd:1', text: 'x', by: 'agent' }).error).toBe('forbidden');
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'edit', id: 'agent:1', text: '갈음', by: 'agent' }).ok).toBe(true);
    svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'edit', id: 'agent:1', text: '사람이 고침' });
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'edit', id: 'agent:1', text: '또', by: 'agent' }).error).toBe('forbidden');
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'delete', id: 'agent:1', by: 'agent' }).error).toBe('forbidden');
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'add', text: 'x', by: 'agent' }).error).toBe('forbidden');
  });

  it('없는 줄은 not-found', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    expect(svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'delete', id: 'nope' }).error).toBe('not-found');
  });
});

describe('findLineage — 탭이 사라진 세션의 계보', () => {
  it('탭 id → 세션 UUID → 첫 세션 순', () => {
    const svc = new SessionLedgerService(deps());
    svc.record({ projectName: PROJECT, lineageId: 'sub-9', id: 'cmd:1', kind: 'directive', text: '지시', origin: origin(), rootSessionId: 'uuid-root' });
    expect(svc.findLineage(PROJECT, 'x', 'sub-9')).toBe('sub-9');
    expect(svc.findLineage(PROJECT, 'uuid-root')).toBe('sub-9');
    expect(svc.findLineage(PROJECT, 'unknown')).toBeUndefined();
  });
});

describe('보존 — 묘비 걷기 · 나이 · 계보 수', () => {
  it('지운 줄과 밀린 줄은 보존 한 바퀴에서만 파일에서 걷힌다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '하나', 'directive', LINEAGE, Date.now());
    add(svc, 'cmd:2', '둘', 'directive', LINEAGE, Date.now());
    svc.edit({ projectName: PROJECT, lineageId: LINEAGE, op: 'delete', id: 'cmd:1' });
    const file = path.join(dir, 'sub-1.jsonl');
    expect(fs.readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(3);
    svc.applyRetention(30, Date.now());
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines.length).toBeLessThan(3);
    const revived = new SessionLedgerService(deps());
    revived.restore(PROJECT, svc.toCheckpoint(PROJECT));
    expect(revived.list(PROJECT, LINEAGE).filter((e) => !e.deletedAt).map((e) => e.text)).toEqual(['둘']);
  });

  it('오래 안 움직인 계보는 휴지통으로 — 살아 있는 탭의 계보는 남긴다', () => {
    const svc = new SessionLedgerService(deps());
    const old = Date.now() - 400 * DAY;
    add(svc, 'cmd:1', '옛 지시', 'directive', 'sub-old', old);
    add(svc, 'cmd:2', '산 탭 지시', 'directive', 'sub-live', old);
    svc.liveLineages = () => new Set(['sub-live']);
    expect(svc.applyRetention(30, Date.now())).toBe(true);
    expect(svc.index(PROJECT, 'sub-old')).toBeUndefined();
    expect(svc.index(PROJECT, 'sub-live')).toBeDefined();
    expect(trashed.some((f) => f.endsWith('sub-old.jsonl'))).toBe(true);
  });

  it('휴지통으로 못 옮기면 색인을 지우지 않는다', () => {
    const svc = new SessionLedgerService(deps({ trash: () => false }));
    add(svc, 'cmd:1', '옛 지시', 'directive', 'sub-old', Date.now() - 400 * DAY);
    svc.applyRetention(30, Date.now());
    expect(svc.index(PROJECT, 'sub-old')).toBeDefined();
  });

  it('프로젝트당 계보 수 상한 — 가장 오래 안 움직인 것부터', () => {
    const svc = new SessionLedgerService(deps());
    for (let i = 0; i <= SESSION_LEDGERS_MAX_PER_PROJECT; i += 1) add(svc, `cmd:${i}`, `지시 ${i}`, 'directive', `sub-${i}`, 1000 + i);
    expect(svc.listIndexes(PROJECT).length).toBe(SESSION_LEDGERS_MAX_PER_PROJECT);
    expect(svc.index(PROJECT, 'sub-0')).toBeUndefined();
  });
});

describe('영속 — 색인만 체크포인트에', () => {
  it('비면 체크포인트에 키가 없다', () => {
    const svc = new SessionLedgerService(deps());
    expect(svc.toCheckpoint(PROJECT)).toBeUndefined();
  });

  it('relabel 은 프로젝트 이름을 옮긴다', () => {
    const svc = new SessionLedgerService(deps());
    add(svc, 'cmd:1', '지시');
    svc.relabel(PROJECT, 'renamed');
    expect(svc.hasAny(PROJECT)).toBe(false);
    expect(svc.index('renamed', LINEAGE)?.projectName).toBe('renamed');
  });
});
