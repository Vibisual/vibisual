/**
 * §3.2.3 보존 정책의 파일 쪽(sub-streams·attachments·워크트리) 집행 + 사용량 실측.
 * ① 살아있는 것은 나이 무관 보존 — 아카이브('다시 열기')도 포함(빼면 눌러도 빈 화면) ② 참조되는 첨부는 보존, 고아만 후보(git reachable 과 같은 갈래)
 * ③ 되돌릴 수 없는 정리는 사용자가 — 워크트리는 실측만, 자동 정리는 휴지통 경유(`trashRetentionDays`) ④ 조용히 지우지 않는다.
 * ⚠ 참조 목록을 못 읽은 프로젝트는 첨부를 건드리지 않는다 — 판단이 안 서면 지우지 않는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import type {
  ProjectInfo,
  ProjectStorageUsage,
  StorageCleanupResult,
  StorageUsageEntry,
  StorageUsageKind,
  StorageUsageReport,
  WorktreeStorageUsage,
} from '@vibisual/shared';
import { INSURANCE_DIR, isExpiredByDays, RETENTION_LOG_MAX, SUB_STREAM_ARCHIVE_SUFFIX } from '@vibisual/shared';
import type { RetentionLogEntry } from '@vibisual/shared';
import { appStateGetRetention } from './appState.js';
import { projectDirForInfo } from './statePersistence.js';
// 경로 대소문자 정책 SSOT — win32/darwin 만 접고 linux 는 접지 않는다.
import { CASE_INSENSITIVE_FS, pathKey } from './pathKey.js';
import { logger } from '../logger.js';

/** 한 번에 물어보는 파일 수. */
const STAT_BATCH = 32;
/** 한 번에 이어서 옮기는 파일 수 — 이만큼 옮기면 메인 스레드를 한 번 놓아 준다. */
const MOVE_BATCH = 25;

interface FileFact {
  path: string;
  bytes: number;
  mtimeMs: number;
}

function releaseThread(): Promise<void> {
  return new Promise((resolve) => { setImmediate(resolve); });
}

/** 파일 크기·시각을 묶음으로 잰다. 사라졌거나 못 여는 것은 빠진다. */
async function statFiles(paths: readonly string[]): Promise<FileFact[]> {
  const out: FileFact[] = [];
  for (let at = 0; at < paths.length; at += STAT_BATCH) {
    const facts = await Promise.all(paths.slice(at, at + STAT_BATCH).map(async (fp): Promise<FileFact | null> => {
      try {
        const st = await fs.promises.stat(fp);
        return { path: fp, bytes: st.size, mtimeMs: st.mtimeMs };
      } catch {
        return null;
      }
    }));
    for (const fact of facts) if (fact) out.push(fact);
  }
  return out;
}

/**
 * 하위 폴더까지 훑어 폴더마다 그 안의 파일을 준다(깊은 폴더 먼저).
 * §9 (E) — 휴지통·저장고는 파일이 수천 개라 메인 스레드에서 하나씩 재면 식은 디스크에서 몇 초씩 창이 멈춘다.
 */
async function* walkFiles(dir: string): AsyncGenerator<{ dir: string; files: FileFact[] }> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) if (e.isDirectory()) yield* walkFiles(path.join(dir, e.name));
  yield { dir, files: await statFiles(entries.filter((e) => e.isFile()).map((e) => path.join(dir, e.name))) };
}

/** 옮기기 직전 확인 — 재고 나서 누가 다시 쓴 파일이면 이번 회차에서 뺀다. */
function isUntouchedSince(fact: FileFact): boolean {
  try {
    return fs.statSync(fact.path).mtimeMs === fact.mtimeMs;
  } catch {
    return false;
  }
}

/** 재귀 용량 합산. 접근 못 하는 항목은 조용히 건너뛴다(실측이 목적이라 실패가 치명적이지 않다). */
async function measureDir(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  for await (const step of walkFiles(dir)) {
    files += step.files.length;
    for (const f of step.files) bytes += f.bytes;
  }
  return { bytes, files };
}

function measureFile(fp: string): { bytes: number; files: number } {
  try {
    return { bytes: fs.statSync(fp).size, files: 1 };
  } catch {
    return { bytes: 0, files: 0 };
  }
}

/** `<file>.bak1..N` 합계 — 본체와 따로 보여 줘야 "백업이 3벌 더 있다"가 눈에 띈다. */
function measureBackups(fp: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  for (let i = 1; i <= 5; i += 1) {
    const m = measureFile(`${fp}.bak${i}`);
    bytes += m.bytes;
    files += m.files;
  }
  return { bytes, files };
}

// 휴지통(§3.2.3 ③) — 정리는 이동이다. 상대 구조를 보존해 복원이 계산이고, 휴지통 자체가 "지운 목록"이라 기록 파일이 없다(§3.2 별도 JSON 금지).

/** 휴지통 루트 — 프로젝트 저장 폴더 안. 저장 폴더와 같은 볼륨이라 `rename` 이 성립한다. */
const TRASH_SUBDIR = 'trash';

/** 휴지통 상대경로 → 원래 절대경로. `attachments/…` 는 `.vibisual` 아래, 그 밖은 저장 폴더 아래. */
export function originalPathForTrashRel(projectPath: string, saveDir: string, trashRel: string): string {
  const rel = trashRel.replace(/\\/g, '/');
  if (rel.startsWith('attachments/')) return path.join(projectPath, '.vibisual', rel);
  return path.join(saveDir, rel);
}

/** 휴지통 상대경로의 첫 세그먼트로 갈래를 정한다(목록 표시·복원 검증 공용). */
function kindForTrashRel(trashRel: string): RetentionLogEntry['kind'] | null {
  const head = trashRel.replace(/\\/g, '/').split('/')[0];
  if (head === 'attachments') return 'attachments';
  if (head === 'sub-streams') return 'subStreams';
  // §5.26 저장고도 휴지통을 거친다 — 여기서 갈래를 못 알아보면 옮겨는 놓고 목록에 안 떠서
  // 사용자가 되돌릴 수단이 사라진다(옮긴 의미가 없어진다).
  if (head === INSURANCE_DIR) return 'insurance';
  return null;
}

/**
 * 파일을 휴지통으로 옮긴다. 같은 이름이 이미 있으면 `-1`, `-2` 를 붙여 덮어쓰기를 피한다.
 * 반환은 실제로 들어간 휴지통 상대경로(복원 요청에 그대로 쓰인다). 실패하면 null.
 */
export function moveFileToTrash(saveDir: string, trashRel: string, absPath: string): string | null {
  return moveToTrash(saveDir, trashRel, absPath);
}

function moveToTrash(saveDir: string, trashRel: string, absPath: string): string | null {
  const base = path.join(saveDir, TRASH_SUBDIR);
  let rel = trashRel.replace(/\\/g, '/');
  let target = path.join(base, rel);
  try {
    const ext = path.extname(rel);
    const stem = rel.slice(0, rel.length - ext.length);
    for (let i = 1; fs.existsSync(target) && i <= 50; i += 1) {
      rel = `${stem}-${i}${ext}`;
      target = path.join(base, rel);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    try {
      fs.renameSync(absPath, target);
    } catch (err) {
      // 볼륨이 다르면 rename 이 EXDEV 로 실패한다 — 복사 후 원본 삭제로 같은 결과를 만든다.
      if ((err as NodeJS.ErrnoException)?.code !== 'EXDEV') throw err;
      fs.copyFileSync(absPath, target);
      fs.unlinkSync(absPath);
    }
    // ⚠ 휴지통 시계는 **들어온 시점**부터다. `rename` 은 원본 mtime 을 그대로 옮기므로 이 한 줄이 없으면
    //   90일 된 파일은 휴지통에 들어가는 순간 이미 만료 상태여서 같은 회차에 영구 삭제된다
    //   = 유예가 0 이 되어 휴지통이 이름만 남는다(테스트로 못 박아 둔 자리).
    try {
      const now = new Date();
      fs.utimesSync(target, now, now);
    } catch { /* 시각 갱신 실패는 치명적이지 않다 — 다음 정리에서 지워질 뿐 */ }
    return rel;
  } catch {
    return null; // 잠김/권한 — 다음 부팅에 다시 본다(원본은 그대로 남는다)
  }
}

/** 빈 폴더를 위로 접는다(고아 폴더가 쌓이면 목록만 길어진다). `stopAt` 위로는 올라가지 않는다. */
function pruneEmptyDirsUpTo(startDir: string, stopAt: string): void {
  let cur = path.resolve(startDir);
  const stop = path.resolve(stopAt);
  while (cur.length > stop.length && cur.startsWith(stop)) {
    try {
      if (fs.readdirSync(cur).length > 0) return;
      fs.rmdirSync(cur);
    } catch {
      return;
    }
    cur = path.dirname(cur);
  }
}

/** 휴지통 목록 — 폴더를 훑어 만든다. `reason` 만 갈래로 추론(첨부 = 참조 0 + 나이, 스트림 = 나이), 나머지는 파일이 사실이다. */
export async function listTrash(projects: ProjectInfo[]): Promise<{ entries: RetentionLogEntry[]; totalBytes: number }> {
  const entries: RetentionLogEntry[] = [];
  let totalBytes = 0;
  for (const info of projects) {
    let saveDir: string;
    try {
      saveDir = projectDirForInfo(info);
    } catch {
      continue;
    }
    const root = path.join(saveDir, TRASH_SUBDIR);
    for await (const { files } of walkFiles(root)) {
      for (const file of files) {
        const trashRel = path.relative(root, file.path).replace(/\\/g, '/');
        const kind = kindForTrashRel(trashRel);
        if (!kind) continue;
        totalBytes += file.bytes;
        entries.push({
          at: file.mtimeMs,
          kind,
          projectPath: info.path,
          projectName: info.name,
          trashRel,
          originalPath: originalPathForTrashRel(info.path, saveDir, trashRel).replace(/\\/g, '/'),
          bytes: file.bytes,
          reason: kind === 'attachments' ? 'orphan-expired' : 'expired',
        });
      }
    }
  }
  // 최근 것이 위로. 목록은 화면용이라 개수에 상한을 둔다(§3.2.3 — 값이 아니라 개수에도 캡).
  entries.sort((a, b) => b.at - a.at);
  return { entries: entries.slice(0, RETENTION_LOG_MAX), totalBytes };
}

/**
 * 휴지통에서 되살린다. 원래 자리에 이미 파일이 있으면 **덮어쓰지 않고** 실패로 돌려준다
 * (되살리기가 지금 것을 지우는 일이 되면 안 된다).
 */
export function restoreFromTrash(info: ProjectInfo, trashRel: string): { ok: boolean; error?: string; restoredTo?: string } {
  const rel = trashRel.replace(/\\/g, '/');
  if (!kindForTrashRel(rel)) return { ok: false, error: 'unknown trash kind' };
  let saveDir: string;
  try {
    saveDir = projectDirForInfo(info);
  } catch {
    return { ok: false, error: 'project has no save dir' };
  }
  const root = path.resolve(path.join(saveDir, TRASH_SUBDIR));
  const src = path.resolve(path.join(root, rel));
  // 경로 탈출 차단 — `..` 이 섞인 요청이 휴지통 밖을 건드리지 못하게.
  if (!src.startsWith(root + path.sep)) return { ok: false, error: 'path outside trash' };
  if (!fs.existsSync(src)) return { ok: false, error: 'not found in trash' };
  const dest = originalPathForTrashRel(info.path, saveDir, rel);
  if (fs.existsSync(dest)) return { ok: false, error: 'destination already exists' };
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      fs.renameSync(src, dest);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EXDEV') throw err;
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    }
    pruneEmptyDirsUpTo(path.dirname(src), root);
    return { ok: true, restoredTo: dest.replace(/\\/g, '/') };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 휴지통 만료분 **영구 삭제**. 여기가 유일하게 되돌릴 수 없는 자리라, 지운 양을 따로 돌려준다.
 * `days <= 0` 이면 영구 보관(지우지 않음).
 */
export async function pruneTrash(
  saveDirs: string[],
  days: number,
): Promise<{ purgedFiles: number; purgedBytes: number }> {
  let purgedFiles = 0;
  let purgedBytes = 0;
  if (days <= 0) return { purgedFiles, purgedBytes };

  for (const saveDir of saveDirs) {
    const root = path.join(saveDir, TRASH_SUBDIR);
    for await (const { dir, files } of walkFiles(root)) {
      let kept = 0;
      for (const file of files) {
        if (!isExpiredByDays(file.mtimeMs, days)) { kept += 1; continue; }
        try {
          await fs.promises.unlink(file.path);
          purgedBytes += file.bytes;
          purgedFiles += 1;
        } catch { kept += 1; /* 사라짐/잠김 — 다음 부팅에 다시 본다 */ }
      }
      if (kept === 0) pruneEmptyDirsUpTo(dir, root);
    }
  }
  return { purgedFiles, purgedBytes };
}

// ─── 참조 수집 (§3.2.3 규칙 2) ───

/**
 * 아직 참조되는 첨부 파일명(못 읽으면 `null` → 정리 건너뜀). basename 인 이유: 상대·절대경로가 섞여 있고 이름은 업로드 UUID 라
 * 겹쳐도 더 남기는 쪽으로만 틀린다. 문자열 훑기 — 수 MB 파싱 피크를 만들지 않는다.
 */
async function collectReferencedAttachmentNames(saveDir: string): Promise<Set<string> | null> {
  const names = new Set<string>();
  let readAny = false;
  for (const fname of ['checkpoint.json', 'activity.json']) {
    const fp = path.join(saveDir, fname);
    if (!fs.existsSync(fp)) continue; // 없는 것은 정상(활동 분리 전 버전 등)
    let text: string;
    try {
      text = await fs.promises.readFile(fp, 'utf8');
    } catch {
      return null; // 있는데 못 읽었다 = 판단이 서지 않는다 → 정리 금지
    }
    readAny = true;
    const re = /attachments\/[^"\\]+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const seg = m[0].split('/');
      const last = seg[seg.length - 1];
      if (last) names.add(foldAttachmentName(last));
    }
  }
  // 저장 데이터가 하나도 없으면 참조를 확정할 수 없다 — 이 경우도 건드리지 않는다.
  return readAny ? names : null;
}

/** 첨부 파일명 대조 키 — 대소문자를 실제로 무시하는 FS 에서만 접는다(linux 는 별개 파일이다).
 *  참조 목록과 후보 목록이 **같은 함수**를 써야 "참조 중인데 지움"이 안 생긴다. */
function foldAttachmentName(name: string): string {
  return CASE_INSENSITIVE_FS ? name.toLowerCase() : name;
}

/** 프로젝트 하나의 `.vibisual` 사용량을 갈래별로 실측. */
export async function scanProjectStorage(info: ProjectInfo): Promise<ProjectStorageUsage> {
  const saveDir = projectDirForInfo(info);
  const vibiDir = path.join(info.path, '.vibisual');
  const add = (kind: StorageUsageKind, m: { bytes: number; files: number }): StorageUsageEntry =>
    ({ kind, bytes: m.bytes, fileCount: m.files });

  const cp = measureFile(path.join(saveDir, 'checkpoint.json'));
  const cpBak = measureBackups(path.join(saveDir, 'checkpoint.json'));
  const activity = measureFile(path.join(saveDir, 'activity.json'));
  const activityBak = measureBackups(path.join(saveDir, 'activity.json'));
  const identity = measureFile(path.join(saveDir, 'identity.json'));
  const identityBak = measureBackups(path.join(saveDir, 'identity.json'));
  const subStreams = await measureDir(path.join(saveDir, 'sub-streams'));
  const trash = await measureDir(path.join(saveDir, TRASH_SUBDIR));
  const attachments = await measureDir(path.join(vibiDir, 'attachments'));
  /* 절차 저장고는 새 자리 + 옛 브레인 자리를 합쳐 센다(§5.10) — 옛 자리도 아직 읽히므로 빼면 지우지도 않았는데 총합이 줄어 표가 거짓이 된다. */
  const newSkills = await measureDir(path.join(vibiDir, 'skills'));
  const legacySkills = await measureDir(path.join(vibiDir, 'brain'));
  const skills = {
    bytes: newSkills.bytes + legacySkills.bytes,
    files: newSkills.files + legacySkills.files,
  };
  const logs = await measureDir(path.join(vibiDir, 'logs'));
  const video = await measureDir(path.join(vibiDir, 'video'));
  const insurance = await measureDir(path.join(saveDir, INSURANCE_DIR));

  const entries: StorageUsageEntry[] = [
    add('checkpoint', cp),
    add('activity', activity),
    add('identity', identity),
    // 백업 3세대는 본체와 같은 크기라 합치면 "왜 4배인가"가 안 보인다 — 한 줄로 따로 세운다.
    add('checkpointBackups', {
      bytes: cpBak.bytes + activityBak.bytes + identityBak.bytes,
      files: cpBak.files + activityBak.files + identityBak.files,
    }),
    add('subStreams', subStreams),
    add('attachments', attachments),
    add('insurance', insurance),
    // 휴지통은 본체와 따로 세운다 — 합치면 "정리했는데 왜 안 줄었나"가 안 보인다.
    add('trash', trash),
    add('skills', skills),
    add('logs', logs),
    add('video', video),
  ].filter((e) => e.bytes > 0);

  const totalBytes = entries.reduce((s, e) => s + e.bytes, 0);
  return { projectPath: info.path, projectName: info.name, totalBytes, entries };
}

/**
 * `<project>/.claude/worktrees/*` 실측. **삭제하지 않는다** — 사용자 산출물이 섞일 수 있어
 * §3.2.3 대로 화면에 보여 주고 사용자가 고른다.
 */
export async function scanWorktrees(projectPaths: string[]): Promise<WorktreeStorageUsage[]> {
  const out: WorktreeStorageUsage[] = [];
  const seen = new Set<string>();
  for (const root of projectPaths) {
    const wtRoot = path.join(root, '.claude', 'worktrees');
    let names: string[];
    try {
      names = fs.readdirSync(wtRoot);
    } catch {
      continue;
    }
    for (const name of names) {
      const p = path.join(wtRoot, name);
      // 중복 제거 키 — linux 에서 접으면 케이스만 다른 두 워크트리 중 하나가 보고에서 사라진다.
      const key = pathKey(path.resolve(p));
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const st = fs.statSync(p);
        if (!st.isDirectory()) continue;
        const m = await measureDir(p);
        out.push({
          path: p.replace(/\\/g, '/'),
          name,
          bytes: m.bytes,
          alive: fs.existsSync(path.join(p, '.git')),
          lastModifiedAt: st.mtimeMs,
        });
      } catch { /* 사라짐 — 무시 */ }
    }
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

/** 전체 사용량 보고 — `GET /api/storage-usage`. */
export async function scanStorageUsage(projects: ProjectInfo[]): Promise<StorageUsageReport> {
  const seen = new Set<string>();
  const uniq = projects.filter((p) => {
    // 중복 제거 키 — linux 에서 접으면 케이스만 다른 두 프로젝트 중 하나가 사용량 보고에서 빠진다.
    const k = pathKey(path.resolve(p.path));
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const projectUsages: ProjectStorageUsage[] = [];
  for (const info of uniq) projectUsages.push(await scanProjectStorage(info));
  projectUsages.sort((a, b) => b.totalBytes - a.totalBytes);
  // 워크트리는 부모 프로젝트에만 있다(워크트리 안의 `.claude/worktrees` 는 보지 않는다).
  const worktrees = await scanWorktrees(uniq.filter((p) => !p.parentProjectPath).map((p) => p.path));
  const totalBytes =
    projectUsages.reduce((s, p) => s + p.totalBytes, 0) + worktrees.reduce((s, w) => s + w.bytes, 0);
  return { projects: projectUsages, worktrees, totalBytes, scannedAt: Date.now() };
}

/** 보관 파일의 주인 본 파일이 아직 보존 기간 안인가 — 없거나 못 읽으면 `false`(보관 파일 자신의 나이로 판정). */
function isLiveStreamFileFresh(liveFile: string, days: number): boolean {
  try {
    return !isExpiredByDays(fs.statSync(liveFile).mtimeMs, days);
  } catch {
    return false;
  }
}

/** 나이와 무관하게 지키는 서브에이전트 id. 훑는 동안에도 탭이 열리고 닫히므로 옮기기 직전에 다시 묻는다. */
export type ProtectedSubAgentIds = () => ReadonlySet<string>;

/** 만료 `sub-streams/<agentId>/<subId>.jsonl` 정리. ⚠ 보호 목록은 나이 무관 보존(지우면 IDE 재오픈이 빈 화면 — §3.2.3 ①). */
export async function pruneSubStreams(
  saveDirs: string[],
  protectedSubAgentIds: ProtectedSubAgentIds,
  days: number,
): Promise<{ removedFiles: number; freedBytes: number; skipped: number }> {
  let removedFiles = 0;
  let freedBytes = 0;
  let skipped = 0;
  if (days <= 0) return { removedFiles, freedBytes, skipped }; // 0 = 무제한

  // §3.2.3 — 컴팩션 보관 파일(`<subId>.archive.jsonl`)은 그 세션의 **앞부분**이다. 주인 id 로 보존을
  //   판정하고, 주인 본 파일이 아직 보존 기간 안이면 함께 남긴다. 따로 늙게 두면 보관 파일은 한 번
  //   쓰인 뒤 mtime 이 멈추므로 먼저 버려지고, 다시 열었을 때 대화 앞부분만 사라진다.
  const ownerOf = (name: string): { subId: string; isArchive: boolean } => {
    const isArchive = name.endsWith(SUB_STREAM_ARCHIVE_SUFFIX);
    return { isArchive, subId: name.slice(0, -(isArchive ? SUB_STREAM_ARCHIVE_SUFFIX : '.jsonl').length) };
  };

  for (const saveDir of saveDirs) {
    const root = path.join(saveDir, 'sub-streams');
    let agentDirs: string[];
    try {
      agentDirs = await fs.promises.readdir(root);
    } catch {
      continue;
    }
    for (const agentDir of agentDirs) {
      const dir = path.join(root, agentDir);
      let files: string[];
      try {
        files = await fs.promises.readdir(dir);
      } catch {
        continue;
      }
      const streams = files.filter((f) => f.endsWith('.jsonl'));
      // 규칙 1 — 살아있는 것 + **아카이브(다시 열기 목록)** 는 나이와 무관하게 보존.
      const keep = protectedSubAgentIds();
      const candidates = streams.filter((f) => !keep.has(ownerOf(f).subId));
      skipped += streams.length - candidates.length;
      const expired = (await statFiles(candidates.map((f) => path.join(dir, f))))
        .filter((fact) => isExpiredByDays(fact.mtimeMs, days));

      let moved = 0;
      const keepNow = expired.length > 0 ? protectedSubAgentIds() : keep;
      for (const fact of expired) {
        const name = path.basename(fact.path);
        const { subId, isArchive } = ownerOf(name);
        if (keepNow.has(subId)) { skipped += 1; continue; }
        if (isArchive && isLiveStreamFileFresh(path.join(dir, `${subId}.jsonl`), days)) continue;
        if (!isUntouchedSince(fact)) continue;
        // 규칙 3 — 지우지 않고 휴지통으로. 실패하면 원본을 그대로 두고 넘어간다.
        if (!moveToTrash(saveDir, `sub-streams/${agentDir}/${name}`, fact.path)) continue;
        freedBytes += fact.bytes;
        removedFiles += 1;
        moved += 1;
      }
      // 비었으면 폴더도 접는다(고아 폴더가 쌓이면 목록만 길어진다).
      if (files.length === moved) {
        try {
          if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
        } catch { /* noop */ }
      }
    }
  }
  return { removedFiles, freedBytes, skipped };
}

/**
 * 만료된 고아 첨부 정리. ⚠ 살아있음·참조를 본다 — 참조하는 쪽(위성 노드·완료 명령)은 나이 제한이 없다.
 * 판정은 파일 mtime — 폴더 mtime 은 손자 추가를 모르고 폴더째 지우면 참조 파일까지 날아간다(실측 2026-08-19 손실 직전).
 * 클라 썸네일은 실패를 조용히 걸러 사라짐이 안 보이고, 붙여넣은 스크린샷은 이 파일이 유일본이다.
 */
export async function pruneAttachments(
  projects: ProjectInfo[],
  protectedSubAgentIds: ProtectedSubAgentIds,
  days: number,
): Promise<{ removedFiles: number; freedBytes: number; keptReferenced: number; skippedProjects: number }> {
  let removedFiles = 0;
  let freedBytes = 0;
  let keptReferenced = 0;
  let skippedProjects = 0;
  if (days <= 0) return { removedFiles, freedBytes, keptReferenced, skippedProjects }; // 0 = 무제한

  for (const info of projects) {
    let saveDir: string;
    try {
      saveDir = projectDirForInfo(info);
    } catch {
      continue;
    }
    const attachRoot = path.join(info.path, '.vibisual', 'attachments');

    // ① 파일 단위 mtime 으로 후보를 모은다 — 부모 폴더 mtime 은 직속 자식만 반영한다(`<세션>/<서브>/<파일>` 은 늘 손자).
    const candidates: { fact: FileFact; rel: string; subId: string; name: string }[] = [];
    for await (const { files } of walkFiles(attachRoot)) {
      for (const fact of files) {
        if (!isExpiredByDays(fact.mtimeMs, days)) continue;
        const rel = path.relative(attachRoot, fact.path).replace(/\\/g, '/');
        const seg = rel.split('/');
        candidates.push({
          fact,
          rel,
          // `<세션키>/<서브에이전트id>/<파일>` — 서브가 없는 옛 구조면 빈 문자열.
          subId: seg.length >= 3 ? (seg[seg.length - 2] ?? '') : '',
          name: foldAttachmentName(seg[seg.length - 1] ?? ''),
        });
      }
    }
    if (candidates.length === 0) continue; // 후보가 없으면 참조 목록도 읽지 않는다(부팅 비용 0)

    // ② 참조 목록. 못 읽었으면 이 프로젝트는 아예 건드리지 않는다("판단이 서지 않으면 지우지 않는다").
    const referenced = await collectReferencedAttachmentNames(saveDir);
    if (!referenced) {
      skippedProjects += 1;
      logger.warn(
        `storage cleanup: attachments untouched for "${info.name}" — 참조 목록을 읽지 못했다(체크포인트 손상/권한). ` +
        `후보 ${candidates.length}건은 그대로 남긴다.`,
      );
      continue;
    }

    let keep = protectedSubAgentIds();
    let sinceRelease = 0;
    for (const c of candidates) {
      // 규칙 2 — 아직 가리켜지고 있으면 나이와 무관하게 남긴다.
      //   (a) 체크포인트·활동 이력에 이름이 남아 있다(위성 파일 노드 · 완료 명령 썸네일).
      //   (b) 그 대화 자체를 보존 중이다 — 살아있거나 "다시 열기" 목록에 있는 서브에이전트의 첨부.
      if (referenced.has(c.name) || (c.subId && keep.has(c.subId))) {
        keptReferenced += 1;
        continue;
      }
      if (!isUntouchedSince(c.fact)) continue;
      if (!moveToTrash(saveDir, `attachments/${c.rel}`, c.fact.path)) continue;
      removedFiles += 1;
      freedBytes += c.fact.bytes;
      pruneEmptyDirsUpTo(path.dirname(c.fact.path), attachRoot);
      sinceRelease += 1;
      if (sinceRelease >= MOVE_BATCH) {
        sinceRelease = 0;
        await releaseThread();
        keep = protectedSubAgentIds();
      }
    }
  }
  return { removedFiles, freedBytes, keptReferenced, skippedProjects };
}

/** 파일 쪽 정리 한 번(부팅 1회 + [정리]) — 결과는 그대로 보여 준다(조용히 지우지 않는다). */
export async function runStorageCleanup(opts: {
  projects: ProjectInfo[];
  /**
   * 나이와 무관하게 지키는 서브에이전트 id — **registry(살아있는 것) + archive(다시 열기 목록)** 합집합.
   * 호출부에서 합쳐 넘긴다(여기서 `getSnapshot()` 만 보면 아카이브가 새어 나간다).
   */
  protectedSubAgentIds: ProtectedSubAgentIds;
}): Promise<StorageCleanupResult> {
  const retention = appStateGetRetention();
  const saveDirs: string[] = [];
  for (const p of opts.projects) {
    try {
      saveDirs.push(projectDirForInfo(p));
    } catch { /* path 빈 ghost meta — 건너뛴다 */ }
  }

  const streams = await pruneSubStreams(saveDirs, opts.protectedSubAgentIds, retention.subStreamRetentionDays);
  const attachments = await pruneAttachments(opts.projects, opts.protectedSubAgentIds, retention.attachmentRetentionDays);
  // 휴지통 만료분은 **마지막에** 지운다 — 방금 옮긴 것이 같은 회차에 사라지지 않게(mtime 이 지금이라 안전하지만
  // 순서를 뒤집으면 "옮겼다가 곧 지웠다"는 흐름이 로그에서 뒤바뀌어 읽힌다).
  const trash = await pruneTrash(saveDirs, retention.trashRetentionDays);

  const skipped: string[] = [];
  if (streams.skipped > 0) skipped.push(`protected-sub-streams:${streams.skipped}`);
  if (attachments.keptReferenced > 0) skipped.push(`referenced-attachments:${attachments.keptReferenced}`);
  if (attachments.skippedProjects > 0) skipped.push(`attachments-unknown-refs:${attachments.skippedProjects}`);
  if (retention.subStreamRetentionDays <= 0) skipped.push('sub-streams:disabled');
  if (retention.attachmentRetentionDays <= 0) skipped.push('attachments:disabled');
  if (retention.trashRetentionDays <= 0) skipped.push('trash:kept-forever');

  const result: StorageCleanupResult = {
    removedFiles: streams.removedFiles + attachments.removedFiles,
    freedBytes: streams.freedBytes + attachments.freedBytes,
    byKind: {
      subStreams: streams.freedBytes,
      attachments: attachments.freedBytes,
      trash: trash.purgedBytes,
    },
    skipped,
    purgedFiles: trash.purgedFiles,
    purgedBytes: trash.purgedBytes,
    keptReferenced: attachments.keptReferenced,
  };

  if (result.removedFiles > 0 || trash.purgedFiles > 0) {
    logger.info(
      `storage cleanup: moved ${result.removedFiles} file(s) to trash (${(result.freedBytes / 1024 / 1024).toFixed(1)}MB) ` +
      `— sub-streams ${streams.removedFiles}, attachments ${attachments.removedFiles}` +
      `${streams.skipped > 0 ? `, kept ${streams.skipped} protected` : ''}` +
      `${attachments.keptReferenced > 0 ? `, kept ${attachments.keptReferenced} referenced` : ''}` +
      `; purged ${trash.purgedFiles} from trash (${(trash.purgedBytes / 1024 / 1024).toFixed(1)}MB)`,
    );
  }
  return result;
}
