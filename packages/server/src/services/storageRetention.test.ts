/**
 * §3.2.3 파일 쪽 보존 시험 — 지우면 안 될 것: 아카이브 서브에이전트 대화 · 참조 중인 첨부 · 살아있는 폴더(부모 mtime 은 손자 추가를 모른다).
 * 실측 2026-08-19 손실 직전의 세 자리다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProjectInfo, RetentionSettings } from '@vibisual/shared';
import { DEFAULT_RETENTION_SETTINGS } from '@vibisual/shared';

// 보존 설정은 머신 단위(`~/.vibisual/app-state.json`) — 테스트가 사용자 실제 설정을 읽거나 쓰면 안 된다.
const retention = vi.hoisted(() => ({ current: null as RetentionSettings | null }));
vi.mock('./appState.js', () => ({
  appStateGetRetention: (): RetentionSettings => retention.current as RetentionSettings,
}));

const {
  pruneSubStreams,
  pruneAttachments,
  pruneTrash,
  listTrash,
  restoreFromTrash,
  runStorageCleanup,
  scanProjectStorage,
} = await import('./storageRetention.js');

const DAY = 24 * 60 * 60 * 1000;

let tmpRoot: string;
let project: ProjectInfo;
let saveDir: string;
let attachRoot: string;
let trashRoot: string;

beforeEach(() => {
  tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-storage-')));
  project = { name: 'proj', path: tmpRoot };
  saveDir = path.join(tmpRoot, '.vibisual', 'save');
  attachRoot = path.join(tmpRoot, '.vibisual', 'attachments');
  trashRoot = path.join(saveDir, 'trash');
  fs.mkdirSync(saveDir, { recursive: true });
  retention.current = { ...DEFAULT_RETENTION_SETTINGS };
});

afterEach(() => {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ }
});

/** 파일을 쓰고 나이를 강제로 늙힌다(mtime 조작 — 판정이 mtime 이라 시계를 돌릴 필요가 없다). */
function writeAged(abs: string, body: string, ageDays: number): void {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, 'utf8');
  if (ageDays > 0) {
    const t = new Date(Date.now() - ageDays * DAY);
    fs.utimesSync(abs, t, t);
  }
}

/** 체크포인트를 "이 첨부들을 참조하는 상태" 로 만든다 — 참조 수집이 문자열 훑기라 형태만 같으면 된다. */
function writeCheckpointReferencing(names: string[]): void {
  const nodes: Record<string, unknown> = {};
  for (const n of names) nodes[`.vibisual/attachments/sess-a/sub-live/${n}`] = { path: `.vibisual/attachments/sess-a/sub-live/${n}` };
  fs.writeFileSync(path.join(saveDir, 'checkpoint.json'), JSON.stringify({ graph: { nodes } }), 'utf8');
}

describe('pruneSubStreams — 규칙 1(살아있는 것 + 아카이브는 나이 무관 보존)', () => {
  function seedStream(subId: string, ageDays: number): string {
    const fp = path.join(saveDir, 'sub-streams', 'agent-1', `${subId}.jsonl`);
    writeAged(fp, '{"t":1}\n', ageDays);
    return fp;
  }

  it('보호 목록에 든 서브에이전트의 스트림은 만료돼도 남는다 — registry 든 archive 든', async () => {
    const live = seedStream('sub-live', 90);
    const archived = seedStream('sub-archived', 90);
    const orphan = seedStream('sub-orphan', 90);

    const r = await pruneSubStreams([saveDir], () => new Set(['sub-live', 'sub-archived']), 30);

    expect(fs.existsSync(live)).toBe(true);
    expect(fs.existsSync(archived)).toBe(true);
    expect(fs.existsSync(orphan)).toBe(false);
    expect(r.removedFiles).toBe(1);
    expect(r.skipped).toBe(2);
  });

  it('아카이브를 보호 목록에서 빼면 그 대화가 사라진다 — 회귀하면 이 테스트가 먼저 깨진다', async () => {
    const archived = seedStream('sub-archived', 90);
    await pruneSubStreams([saveDir], () => new Set<string>(), 30); // 종전 동작(registry 만)
    expect(fs.existsSync(archived)).toBe(false);
  });

  it('훑는 사이에 다시 열린 탭의 스트림과 다시 쓰인 스트림은 옮기지 않는다', async () => {
    const reopened = seedStream('sub-reopened', 90);
    const rewritten = seedStream('sub-rewritten', 90);
    const orphan = seedStream('sub-orphan', 90);
    let asked = 0;
    const r = await pruneSubStreams([saveDir], () => {
      asked += 1;
      if (asked === 1) return new Set<string>();
      fs.appendFileSync(rewritten, '{"t":2}\n', 'utf8');
      return new Set(['sub-reopened']);
    }, 30);

    expect(fs.existsSync(reopened)).toBe(true);
    expect(fs.existsSync(rewritten)).toBe(true);
    expect(fs.existsSync(orphan)).toBe(false);
    expect(r.removedFiles).toBe(1);
  });

  it('만료 전 파일은 건드리지 않고, 0(무제한)이면 아무것도 지우지 않는다', async () => {
    const fresh = seedStream('sub-fresh', 3);
    const old = seedStream('sub-old', 90);

    expect((await pruneSubStreams([saveDir], () => new Set(), 30)).removedFiles).toBe(1);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(old)).toBe(false);

    const old2 = seedStream('sub-old2', 999);
    expect((await pruneSubStreams([saveDir], () => new Set(), 0)).removedFiles).toBe(0);
    expect(fs.existsSync(old2)).toBe(true);
  });

  it('지운 것은 사라지지 않고 휴지통에 남는다(규칙 3) — 복원 후보가 된다', async () => {
    seedStream('sub-orphan', 90);
    await pruneSubStreams([saveDir], () => new Set(), 30);
    expect(fs.existsSync(path.join(trashRoot, 'sub-streams', 'agent-1', 'sub-orphan.jsonl'))).toBe(true);
  });

  // §3.2.3 — 컴팩션 보관 파일(`<subId>.archive.jsonl`)은 그 세션의 앞부분이다. 한 번 쓰이면 mtime 이 멈춰
  //   본 파일보다 먼저 늙으므로, 따로 판정하면 살아 있는 대화의 앞부분만 먼저 버려진다.
  function seedArchive(subId: string, ageDays: number): string {
    const fp = path.join(saveDir, 'sub-streams', 'agent-1', `${subId}.archive.jsonl`);
    writeAged(fp, '{"t":0}\n', ageDays);
    return fp;
  }

  it('보관 파일은 주인 세션 id 로 보호된다 — 주인이 보호 목록에 있으면 나이와 무관하게 남는다', async () => {
    const live = seedStream('sub-long', 90);
    const archive = seedArchive('sub-long', 120);

    const r = await pruneSubStreams([saveDir], () => new Set(['sub-long']), 30);

    expect(fs.existsSync(live)).toBe(true);
    expect(fs.existsSync(archive)).toBe(true);
    expect(r.removedFiles).toBe(0);
  });

  it('주인 본 파일이 아직 보존 기간 안이면 늙은 보관 파일도 남긴다', async () => {
    const live = seedStream('sub-recent', 2);
    const archive = seedArchive('sub-recent', 60);

    await pruneSubStreams([saveDir], () => new Set(), 30);

    expect(fs.existsSync(live)).toBe(true);
    expect(fs.existsSync(archive)).toBe(true);
  });

  it('주인 본 파일과 보관 파일이 둘 다 늙었으면 함께 휴지통으로 간다(규칙 3 그대로)', async () => {
    seedStream('sub-stale', 90);
    seedArchive('sub-stale', 120);

    const r = await pruneSubStreams([saveDir], () => new Set(), 30);

    expect(r.removedFiles).toBe(2);
    expect(fs.existsSync(path.join(trashRoot, 'sub-streams', 'agent-1', 'sub-stale.jsonl'))).toBe(true);
    expect(fs.existsSync(path.join(trashRoot, 'sub-streams', 'agent-1', 'sub-stale.archive.jsonl'))).toBe(true);
  });
});

describe('pruneAttachments — 규칙 2(참조되는 것은 나이 무관 보존)', () => {
  it('체크포인트가 이름을 가리키는 첨부는 만료돼도 남고, 고아만 치운다', async () => {
    const kept = path.join(attachRoot, 'sess-a', 'sub-live', 'kept.png');
    const orphan = path.join(attachRoot, 'sess-a', 'sub-live', 'orphan.png');
    writeAged(kept, 'k', 90);
    writeAged(orphan, 'o', 90);
    writeCheckpointReferencing(['kept.png']);

    const r = await pruneAttachments([project], () => new Set(), 30);

    expect(fs.existsSync(kept)).toBe(true);
    expect(fs.existsSync(orphan)).toBe(false);
    expect(r.removedFiles).toBe(1);
    expect(r.keptReferenced).toBe(1);
  });

  it('그 대화를 보존 중이면(살아있음·아카이브) 참조 문자열이 없어도 첨부를 남긴다', async () => {
    const inProtected = path.join(attachRoot, 'sess-a', 'sub-keepme', 'shot.png');
    writeAged(inProtected, 's', 90);
    writeCheckpointReferencing([]); // 아무것도 참조하지 않는 체크포인트

    const r = await pruneAttachments([project], () => new Set(['sub-keepme']), 30);

    expect(fs.existsSync(inProtected)).toBe(true);
    expect(r.keptReferenced).toBe(1);
    expect(r.removedFiles).toBe(0);
  });

  it('나이는 폴더가 아니라 **파일** 기준 — 오래된 폴더 안의 새 파일은 살아남는다', async () => {
    const sessDir = path.join(attachRoot, 'sess-old');
    const fresh = path.join(sessDir, 'sub-x', 'fresh.png');
    const stale = path.join(sessDir, 'sub-x', 'stale.png');
    writeAged(stale, 'st', 90);
    writeAged(fresh, 'fr', 0);
    // 세션 폴더 자체를 아주 늙힌다 — 종전 판정(폴더 mtime)이면 통째로 지워졌다.
    const t = new Date(Date.now() - 400 * DAY);
    fs.utimesSync(sessDir, t, t);
    writeCheckpointReferencing([]);

    const r = await pruneAttachments([project], () => new Set(), 30);

    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
    expect(r.removedFiles).toBe(1);
  });

  it('참조 목록을 읽을 수 없으면 아예 건드리지 않는다 — "판단이 서지 않으면 지우지 않는다"', async () => {
    const orphan = path.join(attachRoot, 'sess-a', 'sub-a', 'orphan.png');
    writeAged(orphan, 'o', 90);
    // checkpoint.json / activity.json 이 없다 = 참조를 확정할 수 없다.

    const r = await pruneAttachments([project], () => new Set(), 30);

    expect(fs.existsSync(orphan)).toBe(true);
    expect(r.removedFiles).toBe(0);
    expect(r.skippedProjects).toBe(1);
  });

  it('0(무제한)이면 만료·고아여도 지우지 않는다', async () => {
    const orphan = path.join(attachRoot, 'sess-a', 'sub-a', 'orphan.png');
    writeAged(orphan, 'o', 999);
    writeCheckpointReferencing([]);

    expect((await pruneAttachments([project], () => new Set(), 0)).removedFiles).toBe(0);
    expect(fs.existsSync(orphan)).toBe(true);
  });

  it('활동 이력(activity.json)만 가리켜도 보존된다 — 완료 명령 썸네일이 사는 자리', async () => {
    const kept = path.join(attachRoot, 'sess-a', 'sub-a', 'thumb.png');
    writeAged(kept, 'k', 90);
    fs.writeFileSync(path.join(saveDir, 'activity.json'), JSON.stringify({
      completedCommands: { 'sess-a': [{ attachments: [`${tmpRoot}/.vibisual/attachments/sess-a/sub-a/thumb.png`] }] },
    }), 'utf8');

    const r = await pruneAttachments([project], () => new Set(), 30);
    expect(fs.existsSync(kept)).toBe(true);
    expect(r.keptReferenced).toBe(1);
  });
});

describe('휴지통 — 규칙 3(되돌릴 수 있게) · 규칙 4(무엇을 치웠는지 보인다)', () => {
  async function seedTrashedAttachment(ageDays = 0): Promise<string> {
    const orphan = path.join(attachRoot, 'sess-a', 'sub-a', 'gone.png');
    writeAged(orphan, 'body', 90);
    writeCheckpointReferencing([]);
    await pruneAttachments([project], () => new Set(), 30);
    const inTrash = path.join(trashRoot, 'attachments', 'sess-a', 'sub-a', 'gone.png');
    if (ageDays > 0) {
      const t = new Date(Date.now() - ageDays * DAY);
      fs.utimesSync(inTrash, t, t);
    }
    return inTrash;
  }

  it('치운 파일은 휴지통에 있고 목록에 뜬다 — 원래 경로까지 함께', async () => {
    const inTrash = await seedTrashedAttachment();
    expect(fs.existsSync(inTrash)).toBe(true);

    const { entries, totalBytes } = await listTrash([project]);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.kind).toBe('attachments');
    expect(entries[0]!.trashRel).toBe('attachments/sess-a/sub-a/gone.png');
    expect(entries[0]!.originalPath.endsWith('/.vibisual/attachments/sess-a/sub-a/gone.png')).toBe(true);
    expect(totalBytes).toBeGreaterThan(0);
  });

  it('복원하면 원래 자리로 돌아오고 휴지통에서는 빠진다', async () => {
    await seedTrashedAttachment();
    const original = path.join(attachRoot, 'sess-a', 'sub-a', 'gone.png');
    expect(fs.existsSync(original)).toBe(false);

    const r = restoreFromTrash(project, 'attachments/sess-a/sub-a/gone.png');

    expect(r.ok).toBe(true);
    expect(fs.existsSync(original)).toBe(true);
    expect(fs.readFileSync(original, 'utf8')).toBe('body');
    expect((await listTrash([project])).entries).toHaveLength(0);
  });

  it('원래 자리에 파일이 있으면 덮어쓰지 않고 실패한다 — 복원이 지금 것을 지우면 안 된다', async () => {
    await seedTrashedAttachment();
    const original = path.join(attachRoot, 'sess-a', 'sub-a', 'gone.png');
    writeAged(original, 'newer', 0);

    const r = restoreFromTrash(project, 'attachments/sess-a/sub-a/gone.png');

    expect(r.ok).toBe(false);
    expect(fs.readFileSync(original, 'utf8')).toBe('newer');
  });

  it('휴지통 밖을 가리키는 요청은 거부한다(경로 탈출)', async () => {
    await seedTrashedAttachment();
    expect(restoreFromTrash(project, '../checkpoint.json').ok).toBe(false);
    expect(restoreFromTrash(project, 'attachments/../../checkpoint.json').ok).toBe(false);
    expect(fs.existsSync(path.join(saveDir, 'checkpoint.json'))).toBe(true);
  });

  it('휴지통 보존일이 지나면 영구 삭제하고, 0이면 영구 보관한다', async () => {
    const inTrash = await seedTrashedAttachment(30);
    expect((await pruneTrash([saveDir], 0)).purgedFiles).toBe(0);
    expect(fs.existsSync(inTrash)).toBe(true);

    const r = await pruneTrash([saveDir], 14);
    expect(r.purgedFiles).toBe(1);
    expect(r.purgedBytes).toBeGreaterThan(0);
    expect(fs.existsSync(inTrash)).toBe(false);
  });

  it('방금 치운 것은 같은 회차의 휴지통 정리에 걸리지 않는다', async () => {
    const inTrash = await seedTrashedAttachment(0);
    expect((await pruneTrash([saveDir], 14)).purgedFiles).toBe(0);
    expect(fs.existsSync(inTrash)).toBe(true);
  });

  it('저장소 사용량에 휴지통이 따로 잡힌다 — "정리했는데 왜 안 줄었나" 가 보이게', async () => {
    await seedTrashedAttachment();
    const usage = await scanProjectStorage(project);
    expect(usage.entries.find((e) => e.kind === 'trash')?.bytes).toBeGreaterThan(0);
  });
});

describe('runStorageCleanup — 결과 보고(규칙 4)', () => {
  it('보존한 것·치운 것·영구 삭제한 것을 각각 돌려준다', async () => {
    // 고아 첨부 1건 + 참조된 첨부 1건 + 보호된 스트림 1건 + 만료된 휴지통 1건.
    // 고아는 **보호 목록에 없는** 서브 폴더에 둔다 — 같은 폴더에 두면 규칙 2(b)로 보존돼 후보가 아니다.
    writeAged(path.join(attachRoot, 'sess-a', 'sub-live', 'kept.png'), 'k', 90);
    writeAged(path.join(attachRoot, 'sess-a', 'sub-dead', 'orphan.png'), 'o', 90);
    writeCheckpointReferencing(['kept.png']);
    writeAged(path.join(saveDir, 'sub-streams', 'agent-1', 'sub-live.jsonl'), '{}\n', 90);
    writeAged(path.join(trashRoot, 'attachments', 'old', 'x.png'), 'x', 60);

    const result = await runStorageCleanup({ projects: [project], protectedSubAgentIds: () => new Set(['sub-live']) });

    expect(result.removedFiles).toBe(1); // 고아 첨부만
    expect(result.keptReferenced).toBe(1);
    expect(result.purgedFiles).toBe(1); // 만료된 휴지통
    expect(result.skipped).toContain('protected-sub-streams:1');
    expect(result.skipped).toContain('referenced-attachments:1');
    expect(fs.existsSync(path.join(saveDir, 'sub-streams', 'agent-1', 'sub-live.jsonl'))).toBe(true);
  });

  it('보존일이 전부 0이면 아무것도 치우지 않고 그 사실을 알려 준다', async () => {
    retention.current = {
      ...DEFAULT_RETENTION_SETTINGS,
      subStreamRetentionDays: 0,
      attachmentRetentionDays: 0,
      trashRetentionDays: 0,
    };
    writeAged(path.join(attachRoot, 'sess-a', 'sub-a', 'orphan.png'), 'o', 999);
    writeCheckpointReferencing([]);

    const result = await runStorageCleanup({ projects: [project], protectedSubAgentIds: () => new Set() });

    expect(result.removedFiles).toBe(0);
    expect(result.skipped).toContain('attachments:disabled');
    expect(result.skipped).toContain('sub-streams:disabled');
    expect(result.skipped).toContain('trash:kept-forever');
  });
});
