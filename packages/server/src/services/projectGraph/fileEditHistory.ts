/** 에이전트가 고친 파일의 전후 기록과 보관 한도. */
import path from 'node:path';
import { pathKey } from '../pathKey.js';
import type { FileEdit, HookEventPayload } from '@vibisual/shared';
import { MAX_FILE_EDITS, MAX_WRITE_DIFF_BYTES, isExpiredByDays, capMapSize } from '@vibisual/shared';
import { BASH_WRITE_PENDING_MAX } from '@vibisual/shared';
import { EDIT_INPUT_TOOLS, parseEditToolObject, joinEditHunks, clampEditSide } from '@vibisual/shared';
import { logger } from '../../logger.js';
import { appStateGetRetention } from '../appState.js';
import { normalize, resolveRelative, isAbsoluteNormalized } from '../projectLocation.js';
import { hashString, readDiffSideFromDisk, isPostToolPhase, SPECIAL_TOOL_TYPES } from '../toolPayload.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type FileEditHistoryHost = Pick<
  ProjectGraph,
  | 'bashWritePathsFor' | 'sessionCwds' | 'projectNameForSession' | 'agents' | 'insurance' | 'projects'
  | 'getProjectForCwd' | 'toRelative' | 'external' | 'messages' | 'nodes' | 'bumpMutationVersion' | 'root'
>;

export class FileEditHistory {
  constructor(private readonly graph: FileEditHistoryHost) {}

  /** 파일별 수정 기록 (normalized file path → 최신순 FileEdit[]) */
  fileEdits = new Map<string, FileEdit[]>();

  /** tool_use_id 중복 방지 (Pre + Post 양쪽 모두 기록 방지) */
  fileEditSeen = new Set<string>();

  /**
   * §2.1 #3 쓰기 축 — Bash diff 합성용 **사전 스냅샷**(`tool_use_id` → 절대경로 → 그때의 디스크 본문).
   * `null` 은 "그때 그 자리에 파일이 없었다(또는 이진이라 못 읽었다)"는 뜻이다.
   */
  private bashWritePre = new Map<string, Map<string, string | null>>();

  /**
   * §2.1 #3 — 셸로 고친 파일의 이력: old/new 가 없어 디스크를 사전·사후로 떠 diff 한다. 내용이 같거나 사전 스냅샷이 없으면 적지 않는다(오탐 · 통째 새 파일로 보임 방지).
   * 중복 키는 `<uid>:<경로>` — uid 만이면 두 번째 파일부터 사라진다.
   */
  recordBashFileEdits(payload: HookEventPayload): void {
    const uid = payload.tool_use_id;
    if (!uid) return; // 짝을 지을 수 없으면 사전·사후를 이을 방법이 없다.
    const paths = this.graph.bashWritePathsFor(payload);
    if (paths.length === 0) return;

    if (!isPostToolPhase(payload)) {
      const snap = new Map<string, string | null>();
      for (const abs of paths) snap.set(abs, readDiffSideFromDisk(abs, { rejectBinary: true }));
      this.bashWritePre.set(uid, snap);
      // 사후가 영영 오지 않는 경우(중단·크래시·훅 유실)를 위한 안전망 — §3.2.4 F′축.
      capMapSize(this.bashWritePre, BASH_WRITE_PENDING_MAX);
      return;
    }

    const pre = this.bashWritePre.get(uid);
    this.bashWritePre.delete(uid);
    if (!pre) return;
    const sessionCwd = this.graph.sessionCwds.get(payload.session_id);

    for (const absPath of paths) {
      const seenKey = `${uid}:${pathKey(absPath)}`;
      if (this.fileEditSeen.has(seenKey)) continue;
      const after = readDiffSideFromDisk(absPath, { rejectBinary: true });
      if (after === null) continue; // 지워졌거나 이진이라 diff 로 옮길 수 없다.
      const before = pre.get(absPath) ?? '';
      if (before === after) continue; // 안 바뀌었다 — 오탐이거나 no-op 이다.

      this.fileEditSeen.add(seenKey);
      this.appendFileEdit(
        this.canonicalFileKey(normalize(absPath), sessionCwd),
        {
          id: seenKey,
          filePath: absPath.replace(/\\/g, '/'),
          oldString: this.clampDiffSide(before),
          newString: this.clampDiffSide(after),
          timestamp: Date.now(),
        },
        'bash',
        payload.session_id,
      );
    }
  }

  /**
   * §5.26 (C) ② — 덮기 직전 사본(`PreToolUse` 에서만). 경로는 §2.1 #3 쓰기 축 것을 그대로 쓴다(두 벌 ❌).
   * ⚠ 바이트는 저장고가 읽는다 — `readDiffSideFromDisk` 는 이진을 `null` 로 떨구는데 이진이 가장 사본이 필요하다.
   */
  captureInsurancePreimages(payload: HookEventPayload): void {
    if (payload.hook_event_name !== 'PreToolUse') return;
    const tool = payload.tool_name;
    if (!tool) return;
    const projectName = this.graph.projectNameForSession(payload.session_id, payload.cwd);
    if (!projectName) return; // 프로젝트를 모르면 저장고 자리가 없다

    const targets: string[] = [];
    if (SPECIAL_TOOL_TYPES[tool] === 'bash') {
      targets.push(...this.graph.bashWritePathsFor(payload));
    } else if (EDIT_INPUT_TOOLS.has(tool) && payload.tool_input) {
      const parsed = parseEditToolObject(tool, payload.tool_input);
      if (parsed?.filePath) {
        const norm = normalize(parsed.filePath);
        const cwd = this.graph.sessionCwds.get(payload.session_id) ?? payload.cwd;
        if (isAbsoluteNormalized(norm)) targets.push(norm);
        else if (cwd) targets.push(resolveRelative(cwd, norm));
      }
    }
    if (targets.length === 0) return;

    const agent = this.graph.agents.get(payload.session_id);
    for (const absPath of targets) {
      this.graph.insurance.recordFilePreimage({
        projectName,
        sessionId: payload.session_id,
        ...(agent?.id ? { agentId: agent.id } : {}),
        absPath,
        toolName: tool,
        ...(payload.tool_use_id ? { toolUseId: payload.tool_use_id } : {}),
      });
    }
  }

  /**
   * fileEdits 키를 노드 키와 같게 — `routeToolFilePath` 세 갈래(internal 상대경로+wt 접두 · external `__ext__<부모>/<파일>` · 워크트리 세션의 남의 파일 = external+wt 접두)를 따른다.
   * 따로 내면 diff 가 노드에 안 붙는다.
   */
  canonicalFileKey(absPath: string, sessionCwd?: string): string {
    const norm = normalize(absPath);
    const sessionProject = sessionCwd ? this.graph.projects.get(normalize(sessionCwd)) ?? null : null;
    const isHomeWorktree = !!sessionProject?.parentProjectPath;
    const fileProject = this.graph.getProjectForCwd(norm);

    // 라우팅의 external 갈림(어느 프로젝트에도 없음 · 워크트리 세션이 다른 프로젝트 파일)을 그대로 따른다 — 어긋나면 버블 내용이 비고 체크포인트에서도 버려진다.
    const routedExternal = !fileProject
      || (isHomeWorktree && fileProject.path !== sessionProject!.path);

    if (fileProject && !routedExternal) {
      const rel = this.graph.toRelative(norm, fileProject.path);
      if (rel) {
        // worktree 파일은 부모와 격리하는 네임스페이스 prefix (processInternalFile 5197행과 동일 규칙)
        if (fileProject.parentProjectPath) {
          return `wt${hashString(normalize(fileProject.path)).toString(36)}__${rel}`;
        }
        return rel;
      }
    }

    const wtPrefix = isHomeWorktree
      ? `wt${hashString(normalize(sessionProject!.path)).toString(36)}__`
      : '';
    return this.externalFileNodeKey(norm, wtPrefix);
  }

  /** 외부 파일의 직속 부모 폴더(§2.1). `processExternalFile` 과 `canonicalFileKey` 가 공유한다 — 두 벌이면 키가 어긋난다. */
  externalParentFolder(normAbs: string): string {
    const folderAbs = path.dirname(normAbs).replace(/\\/g, '/');
    // 의미있는 부모 없음 → 경로 자체를 폴더로 폴백
    if (!folderAbs || folderAbs === '.' || folderAbs === '/') return normAbs;
    return folderAbs;
  }

  /** 외부 파일 위성의 노드 키 — `registerExternalSatellite` 가 실제로 쓰는 키와 같아야 한다. */
  externalFileNodeKey(normAbs: string, wtPrefix = ''): string {
    return this.graph.external.externalFolderKey(wtPrefix, `${this.externalParentFolder(normAbs)}/${path.basename(normAbs)}`);
  }

  /**
   * Write diff 한 쪽 본문 대용량 가드 — 초과분은 잘라 표식 추가(스냅샷/메모리 폭증 방지).
   * 본체는 shared `clampEditSide` 한 벌이다 — §5.25 (F) 코덱스 패치 장부가 같은 표식으로 미리 자른다.
   */
  private clampDiffSide(text: string): string {
    return clampEditSide(text, MAX_WRITE_DIFF_BYTES);
  }

  /**
   * 편집 도구 → 수정 기록(Pre/Post, dedup). 입력 모양은 shared `parseEditToolObject` 한 곳(§2.1 #3, 클라 `IDE/diffTool.ts` 와 맞춘다).
   * `MultiEdit` 은 한 줄로 접는다(아니면 한 호출이 `MAX_FILE_EDITS` 를 먹는다). `Write` 의 old 는 PreToolUse 때 디스크에서(못 읽으면 ""). 확장자 필터 없음.
   */
  recordFileEdit(payload: HookEventPayload): void {
    const tool = payload.tool_name;
    if (!tool || !EDIT_INPUT_TOOLS.has(tool) || !payload.tool_input) return;

    // tool_use_id 중복 방지 (Pre/Post 같은 uid). add 는 엔트리 확정 직전에 — 중도 bail 한
    // Pre 가 후속 Post 를 막지 않도록.
    const uid = payload.tool_use_id;
    if (uid && this.fileEditSeen.has(uid)) return;

    const parsed = parseEditToolObject(tool, payload.tool_input);
    if (!parsed) return;

    const rawPath = parsed.filePath;
    const absPath = normalize(rawPath);
    // 라우팅과 **같은** 세션 cwd 를 쓴다(routeToolFilePath 와 동일 — payload.cwd 폴백 ❌).
    const key = this.canonicalFileKey(absPath, this.graph.sessionCwds.get(payload.session_id));

    const joined = joinEditHunks(parsed.hunks);
    let oldStr = joined.oldString;
    let newStr = joined.newString;

    // Write — 쓰기 직전 디스크 내용(= old). PreToolUse 만 정확(Post 는 이미 덮어쓴 상태라 복구 불가).
    if (parsed.mode === 'create' && payload.hook_event_name === 'PreToolUse') {
      oldStr = readDiffSideFromDisk(rawPath) ?? '';
    }

    oldStr = this.clampDiffSide(oldStr);
    newStr = this.clampDiffSide(newStr);

    // 원본 경로 (forward slash, 원래 대소문자 유지 → VS Code에서 열기용)
    const originalPath = rawPath.replace(/\\/g, '/');

    const entry: FileEdit = {
      id: uid ?? `edit-${Date.now()}`,
      filePath: originalPath,
      oldString: oldStr,
      newString: newStr,
      timestamp: Date.now(),
    };

    if (uid) this.fileEditSeen.add(uid);
    this.appendFileEdit(key, entry, tool.toLowerCase(), payload.session_id);
  }

  /**
   * §5.25 (F) — 프로바이더(코덱스 `apply_patch`) 수정 이력. 버블은 경로만 실린 사후 `Write` 가 세웠고 그건 `recordFileEdit` 이 버려 여기서 붙인다.
   * 키는 같은 `canonicalFileKey`(같은 cwd)로. 본문은 `codexPatchEdits.ts` 가 이미 잘랐다(또 자르면 표식이 둘).
   * @returns 새로 적었으면 true.
   */
  recordProviderFileEdit(
    sessionId: string,
    filePath: string,
    edit: { id: string; oldString: string; newString: string },
  ): boolean {
    if (!filePath || !edit.id || this.fileEditSeen.has(edit.id)) return false;
    if (edit.oldString === edit.newString) return false;
    const key = this.canonicalFileKey(normalize(filePath), this.graph.sessionCwds.get(sessionId));
    this.fileEditSeen.add(edit.id);
    this.appendFileEdit(
      key,
      {
        id: edit.id,
        // 원본 경로(forward slash, 원래 대소문자) — 연필 단추가 에디터에서 그 파일을 연다.
        filePath: filePath.replace(/\\/g, '/'),
        oldString: edit.oldString,
        newString: edit.newString,
        timestamp: Date.now(),
      },
      'apply_patch',
      sessionId,
    );
    return true;
  }

  /** §3.2.3 — 병합창·항목 수·나이·경로 LRU 네 축이 여기 한 곳이다. 훅 편집과 Bash 쓰기가 같은 길을 쓴다(두 벌이면 상한이 어긋난다). */
  private appendFileEdit(key: string, entry: FileEdit, toolLabel: string, writerSessionId?: string): void {
    // §5.1 #3-4 (B) — 수정 이력이 세는 모든 쓰기(편집 도구·셸 쓰기·코덱스 패치)가 지나는 한 곳이라 여기서 쓴 이를 남긴다.
    this.graph.messages.noteFileWriter(key, writerSessionId, entry.timestamp);
    let list = this.fileEdits.get(key);
    if (!list) { list = []; this.fileEdits.set(key, list); }

    // unlimitedFileEdits 노드는 세 축 모두에서 뺀다 — 상한이 사용자 지정을 뒤집지 않게.
    const fileNode = this.graph.nodes.get(key);
    const unlimited = fileNode?.unlimitedFileEdits === true;
    const retention = appStateGetRetention();

    // D축 병합창(§3.2.3) — 연속 수정은 마지막 항목에 합친다(없으면 MAX_FILE_EDITS 가 한 턴에 찬다). oldString 은 처음 것을 둔다.
    // ⚠ head 는 새 객체로 바꾼다 — `fileEditsViewCache` 가 head 참조로 판정해 제자리 수정이면 화면이 안 바뀐다.
    const head = list[0];
    const withinMergeWindow =
      !unlimited
      && retention.fileEditMergeWindowMs > 0
      && head !== undefined
      && head.filePath === entry.filePath
      && entry.timestamp - head.timestamp <= retention.fileEditMergeWindowMs;

    if (withinMergeWindow && head) {
      list[0] = { ...head, newString: entry.newString, timestamp: entry.timestamp };
    } else {
      list.unshift(entry);
    }

    // B축 — 파일당 항목 수 (기존 동작 그대로)
    if (!unlimited && list.length > MAX_FILE_EDITS) {
      list.length = MAX_FILE_EDITS;
    }
    // A축 — 이 파일의 오래된 편집 정리(리스트가 ≤20건이라 뜨거운 경로에서도 싸다)
    if (!unlimited) this.pruneFileEditListByAge(key, list, retention.fileEditRetentionDays);
    // E축 — 편집 이력을 든 **경로 키 개수** 상한(우리에게 없던 축 — 597개까지 늘었던 자리)
    this.enforceFileEditPathCap(retention.maxFileEditPaths);

    logger.debug(`Recorded file ${toolLabel}: ${key} (${list.length} total${withinMergeWindow ? ', merged' : ''})`);
  }

  /** A축(§3.2.3) — 기간 지난 편집을 뒤에서 자른다(최신순). 전부 만료면 키를 지운다(빈 배열은 E축 상한의 헛자리). */
  private pruneFileEditListByAge(key: string, list: FileEdit[], days: number): void {
    if (days <= 0 || list.length === 0) return; // 0 = 무제한
    let keep = list.length;
    while (keep > 0 && isExpiredByDays(list[keep - 1]?.timestamp ?? 0, days)) keep -= 1;
    if (keep === list.length) return;
    if (keep === 0) this.fileEdits.delete(key);
    else list.length = keep;
  }

  /** E축 — 이력을 든 경로 키 수 상한(LRU). `pruneExpired()` 가 비활성이라 산 노드 필터로는 안 준다(실측 597키). */
  private enforceFileEditPathCap(maxPaths: number): void {
    if (maxPaths <= 0 || this.fileEdits.size <= maxPaths) return; // 0 = 무제한
    const candidates: { key: string; lastAt: number }[] = [];
    for (const [k, edits] of this.fileEdits) {
      if (this.graph.nodes.get(k)?.unlimitedFileEdits) continue; // 사용자 명시 보존은 건드리지 않는다
      candidates.push({ key: k, lastAt: edits[0]?.timestamp ?? 0 });
    }
    const overflow = this.fileEdits.size - maxPaths;
    if (overflow <= 0 || candidates.length === 0) return;
    candidates.sort((a, b) => a.lastAt - b.lastAt); // 오래된 것 먼저
    for (let i = 0; i < Math.min(overflow, candidates.length); i += 1) {
      this.fileEdits.delete(candidates[i]?.key ?? '');
    }
  }

  /** §3.2.3 — 이력 전체 정리(부팅 1회 + 보존 설정 변경). 오래 안 건드린 경로는 여기서만 정리된다. 반환값은 저장소 사용량 화면이 쓴다. */
  pruneFileEditRetention(): { removedEdits: number; removedPaths: number } {
    const retention = appStateGetRetention();
    let removedEdits = 0;
    let removedPaths = 0;

    if (retention.fileEditRetentionDays > 0) {
      for (const [k, list] of Array.from(this.fileEdits)) {
        if (this.graph.nodes.get(k)?.unlimitedFileEdits) continue;
        const before = list.length;
        this.pruneFileEditListByAge(k, list, retention.fileEditRetentionDays);
        const after = this.fileEdits.has(k) ? list.length : 0;
        removedEdits += before - after;
        if (!this.fileEdits.has(k)) removedPaths += 1;
      }
    }

    const beforePaths = this.fileEdits.size;
    this.enforceFileEditPathCap(retention.maxFileEditPaths);
    removedPaths += beforePaths - this.fileEdits.size;

    // ⚠ 내부 Map 을 직접 건드렸으므로 스냅샷 캐시를 무효화해야 화면·테스트에 반영된다
    //   (mutationVersion 누락 = "고쳤는데 안 보인다"로 오진하는 자리).
    if (removedEdits > 0 || removedPaths > 0) {
      this.graph.bumpMutationVersion();
      logger.info(`fileEdits retention: removed ${removedEdits} edit(s), ${removedPaths} path(s) — ${this.fileEdits.size} path(s) remain`);
    }
    return { removedEdits, removedPaths };
  }

  /**
   * §9 — 파일별 보정 결과 메모(WeakMap). 매번 새로 만들면 스냅샷마다 전 edit 을 복사한다(실측 1,194건·2.2MB).
   * 엔트리 불변 + 앞 추가·뒤 자르기만이라 (길이, 첫 원소)가 같으면 재사용 — 참조가 남아 클라 structuralShare 도 알아본다.
   */
  private fileEditsViewCache = new WeakMap<
    FileEdit[],
    { len: number; head: FileEdit | undefined; absPath: string; out: FileEdit[] }
  >();

  /**
   * §9 — 키맵 슬라이스 복사본 메모(WeakMap). 원본은 제자리로 바뀌어 그대로 실으면 델타(`encodeSnapshotMessage`)가 변경을 놓치고,
   * 매번 복사하면 델타·`structuralShare` 가 무력해진다(실측 2026-09-02: 941KB 유지율 0%).
   * 무효화는 길이 + 첫·마지막 원소(한쪽에 붙이고 다른 쪽을 자르는 꼴). 원소는 불변 — 고칠 때 새 객체로.
   */
  private sliceCopyCache = new WeakMap<
    readonly unknown[],
    { len: number; head: unknown; tail: unknown; out: readonly unknown[] }
  >();

  /** 안 바뀐 배열은 지난 복사본을 그대로 돌려준다(규약 본문은 `sliceCopyCache` 주석). */
  stableCopy<T>(src: readonly T[]): T[] {
    const memo = this.sliceCopyCache.get(src);
    if (memo && memo.len === src.length && memo.head === src[0] && memo.tail === src[src.length - 1]) {
      return memo.out as T[];
    }
    const out = [...src];
    this.sliceCopyCache.set(src, { len: src.length, head: src[0], tail: src[src.length - 1], out });
    return out;
  }

  /** 파일별 edit history → file node ID 기준 Record */
  buildFileEditsRecord(): Record<string, FileEdit[]> {
    const result: Record<string, FileEdit[]> = {};
    for (const [relPath, edits] of this.fileEdits) {
      const node = this.graph.nodes.get(relPath);
      if (!node) continue;
      // filePath 누락된 기존 엔트리 보정 (root + 상대경로).
      // 외부 위성 키는 그 자체가 절대경로를 품고 있어(`[wt…]__ext__<abs>`) root 를 앞에 붙이면
      // 존재하지 않는 경로가 된다 — 접두사를 걷어 낸 뒤쪽이 곧 절대경로다.
      const extAt = relPath.indexOf('__ext__');
      const absPath = extAt >= 0
        ? relPath.slice(extAt + '__ext__'.length)
        : this.graph.root ? `${this.graph.root}/${relPath}` : relPath;
      const memo = this.fileEditsViewCache.get(edits);
      if (
        memo !== undefined &&
        memo.len === edits.length &&
        memo.head === edits[0] &&
        memo.absPath === absPath
      ) {
        result[node.id] = memo.out;
        continue;
      }
      const out = edits.map((e) => ({
        ...e,
        filePath: e.filePath || absPath,
      }));
      this.fileEditsViewCache.set(edits, { len: edits.length, head: edits[0], absPath, out });
      result[node.id] = out;
    }
    return result;
  }
}
