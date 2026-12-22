/** 바뀐 줄을 모아 검수를 묻고 판정을 받는다(§5.16). */
import type { Express } from 'express';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WSMessage, QueuedCommand, AgentReview } from '@vibisual/shared';
import type { WorktreeMergeOutcome } from '../services/worktreeMergeOutcome.js';
import { REVIEW_FILES_MAX, REVIEW_DIFF_MAX_BYTES } from '@vibisual/shared';
import { createReviewDecisionHandler } from '../services/reviewDecisionRoute.js';
import { mergeReviewChecks, reportedReviewFields, reviewShellChecks } from '../services/reviewEvidence.js';
import { reviewAppChecks } from '../services/reviewAppChecks.js';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import type { ReviewFileChange, ReviewFileChangeType } from '@vibisual/shared';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface ReviewRoutesDeps extends Pick<RouteContext, 'runGit' | 'broadcastSnapshot' | 'saveCheckpoint' | 'commandQueues' | 'processNextCommand'> {
  readonly getWorktreeBranch: (parentCwd: string, wtAbsolutePath: string) => Promise<string | null>;
  readonly performWorktreeMerge: (nodeId: string) => Promise<WorktreeMergeOutcome>;
}

/** §5.16 — 워크트리 변경분(`merge-base` 기준 커밋분 + 미커밋분). 읽기 전용 — add/stash ❌. */
export interface WorktreeChangeSet {
  sourceCommit?: string;
  captureComplete: boolean;
  files: ReviewFileChange[];
  diff: string;
  filesTruncated: boolean;
  diffTruncated: boolean;
}

export function registerReviewRoutes(app: Express, {
  runGit, getWorktreeBranch, broadcastSnapshot, saveCheckpoint, commandQueues, processNextCommand, performWorktreeMerge,
}: ReviewRoutesDeps) {
  // ─── §5.16 — 리뷰·승인 레인 (머지 전에 사람이 붙잡는 자리) ───

  /** `git diff --numstat` → 경로별 증감. 바이너리는 `-`/`-` 로 오므로 0/0 이다. */
  function parseNumstat(out: string): Map<string, { additions: number; deletions: number }> {
    const map = new Map<string, { additions: number; deletions: number }>();
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m) continue;
      // rename 은 `old => new` 형태로 오므로 화살표 뒤(현재 경로)를 쓴다.
      const rawPath = m[3]!.trim();
      const arrow = rawPath.lastIndexOf('=>');
      const filePath = (arrow >= 0 ? rawPath.slice(arrow + 2) : rawPath)
        .replace(/[{}]/g, '')
        .replace(/\\/g, '/')
        .trim();
      if (filePath === '') continue;
      map.set(filePath, {
        additions: m[1] === '-' ? 0 : Number(m[1]),
        deletions: m[2] === '-' ? 0 : Number(m[2]),
      });
    }
    return map;
  }

  /** git 의 상태 문자 한 개 → 우리 변경 종류. 모르는 문자는 숨기지 않고 `unknown` 으로 남긴다. */
  function toReviewChangeType(code: string): ReviewFileChangeType {
    switch (code) {
      case 'A': return 'added';
      case '?': return 'added';
      case 'M': return 'modified';
      case 'T': return 'modified';
      case 'D': return 'deleted';
      case 'R': return 'renamed';
      case 'C': return 'renamed';
      default: return 'unknown';
    }
  }

  /** `git diff --name-status` → 경로별 변경 종류. */
  function parseNameStatus(out: string): Map<string, ReviewFileChangeType> {
    const map = new Map<string, ReviewFileChangeType>();
    for (const line of out.split(/\r?\n/)) {
      const parts = line.split('\t');
      if (parts.length < 2) continue;
      const code = (parts[0] ?? '').trim().charAt(0);
      // rename/copy 는 `R100 <old> <new>` — 마지막 칸이 현재 경로다.
      const filePath = (parts[parts.length - 1] ?? '').replace(/\\/g, '/').trim();
      if (filePath === '') continue;
      map.set(filePath, toReviewChangeType(code));
    }
    return map;
  }

  /** 미커밋 목록은 `git status --porcelain` 이 근거다 — `git diff HEAD` 는 추적 안 된 새 파일을 못 본다. */
  function parsePorcelainStatus(out: string): { path: string; changeType: ReviewFileChangeType }[] {
    const rows: { path: string; changeType: ReviewFileChangeType }[] = [];
    for (const line of out.split(/\r?\n/)) {
      if (line.trim() === '') continue;
      const codes = line.slice(0, 2);
      let rest = line.slice(3).trim();
      // rename 은 `R  <old> -> <new>` — 현재 경로만 남긴다.
      const arrow = rest.indexOf(' -> ');
      if (arrow >= 0) rest = rest.slice(arrow + 4).trim();
      const filePath = rest.replace(/^"/, '').replace(/"$/, '').replace(/\\/g, '/').trim();
      if (filePath === '') continue;
      const code = codes.trim().charAt(0) || codes.charAt(1);
      rows.push({ path: filePath, changeType: toReviewChangeType(code) });
    }
    return rows;
  }

  /** §5.16 — git 이 아는 것만 읽는다. 커밋분은 `merge-base` 기준(부모 최신 커밋이 안 섞인다), 미커밋분은 `uncommitted` 표시(승인해도 병합에 안 들어간다). */
  async function collectWorktreeChanges(
    parentAbs: string,
    wtAbs: string,
    branch: string | null,
  ): Promise<WorktreeChangeSet> {
    const byPath = new Map<string, ReviewFileChange>();
    const diffParts: string[] = [];
    const head = await runGit(wtAbs, ['rev-parse', '--verify', 'HEAD']);
    const sourceCommit = head.code === 0 && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head.stdout.trim()) ? head.stdout.trim() : undefined;
    let capturedRange = false;

    // 1) 커밋분 — merge-base..HEAD
    if (branch) {
      const base = await runGit(parentAbs, ['merge-base', 'HEAD', sourceCommit ?? branch]);
      const baseSha = base.code === 0 ? base.stdout.trim() : '';
      if (baseSha !== '') {
        const range = `${baseSha}..${sourceCommit ?? 'HEAD'}`;
        const [numstat, nameStatus, body] = await Promise.all([
          runGit(wtAbs, ['diff', '--numstat', range]),
          runGit(wtAbs, ['diff', '--name-status', range]),
          runGit(wtAbs, ['diff', range]),
        ]);
        const counts = parseNumstat(numstat.stdout);
        capturedRange = numstat.code === 0 && nameStatus.code === 0 && body.code === 0;
        for (const [filePath, changeType] of parseNameStatus(nameStatus.stdout)) {
          const c = counts.get(filePath);
          byPath.set(filePath, {
            path: filePath,
            changeType,
            additions: c?.additions ?? 0,
            deletions: c?.deletions ?? 0,
          });
        }
        if (body.code === 0 && body.stdout.trim() !== '') diffParts.push(body.stdout);
      }
    }

    // 2) 미커밋분 — 목록은 status(추적 안 된 파일 포함), 증감은 diff HEAD.
    const [status, unNumstat, unBody] = await Promise.all([
      runGit(wtAbs, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']),
      runGit(wtAbs, ['diff', '--numstat', sourceCommit ?? 'HEAD']),
      runGit(wtAbs, ['diff', sourceCommit ?? 'HEAD']),
    ]);
    if (status.code === 0) {
      const counts = parseNumstat(unNumstat.stdout);
      for (const row of parsePorcelainStatus(status.stdout)) {
        const c = counts.get(row.path);
        byPath.set(row.path, {
          path: row.path,
          changeType: row.changeType,
          additions: c?.additions ?? 0,
          deletions: c?.deletions ?? 0,
          uncommitted: true,
        });
      }
    }
    if (unBody.code === 0 && unBody.stdout.trim() !== '') diffParts.push(unBody.stdout);

    const all = [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
    const files = all.slice(0, REVIEW_FILES_MAX);
    const joined = diffParts.join('\n');
    return {
      sourceCommit,
      captureComplete: Boolean(sourceCommit) && capturedRange && status.code === 0 && unNumstat.code === 0
        && unBody.code === 0 && !/^\?\? /m.test(status.stdout) && !/^-\t-\t/m.test(unNumstat.stdout)
        && !/^\+Subproject commit [0-9a-f]+-dirty$/m.test(unBody.stdout)
        && (unBody.stdout.trim() === '' || files.some((file) => file.uncommitted))
        && all.length === files.length && joined.length <= REVIEW_DIFF_MAX_BYTES,
      files,
      diff: joined.slice(0, REVIEW_DIFF_MAX_BYTES),
      filesTruncated: all.length > files.length,
      diffTruncated: joined.length > REVIEW_DIFF_MAX_BYTES,
    };
  }

  function captureReviewEvidence(agentId: string, subAgentId?: string, turnId?: string, reported?: string[], previous?: AgentReview['evidence']): NonNullable<AgentReview['evidence']> {
    if (!turnId || !subAgentId) return { checks: [] };
    const shell = reviewShellChecks(graphManager.getAgentShellHistory(agentId), subAgentId, turnId, reported);
    const app = reviewAppChecks(graphManager.getVerificationRuns(subAgentId), turnId);
    return { checks: mergeReviewChecks(previous?.checks ?? [], [...shell, ...app]) };
  }

  /**
   * §5.16 — 턴이 끝났을 때 넷 다 맞을 때만 리뷰를 만든다: 커스텀 에이전트 · 워크트리 프로젝트 · 실제 변경분 · 미결정 리뷰 없음.
   * 아니면 조용히 넘긴다(턴마다 카드가 쌓이면 소음이다).
   */
  async function maybeCreateReviewRequest(agentId: string, command: QueuedCommand): Promise<void> {
    const turnId = command.id;
    const subAgentId = command.subAgentId ?? undefined;
    const agent = graphManager.findSnapshotAgent(agentId);
    if (!agent || agent.customCreated !== true || agent.trashed === true) return;  // (a)
    // §9 — 턴이 끝날 때마다 온다. 워크트리에서 도는 에이전트가 아니면 전량 스냅샷을 짓기 전에 여기서 끝난다.
    if (!graphManager.isAgentInWorktree(agentId)) return;                           // (b)
    const snap = graphManager.getSnapshot();
    const projectName = snap.agentProjects[agentId];
    if (!projectName) return;
    const info = graphManager.getProjectByName(projectName);
    if (!info?.parentProjectPath) return;                                          // (b)
    if (graphManager.findOpenReviewRequestByAgent(agentId)) return;                 // (d)
    const prior = snap.agentReviews?.[agentId]?.slice().reverse().find((card) => card.subAgentId === subAgentId && card.turnId === turnId && !card.reviewRequestId);
    const fields = reportedReviewFields(prior ?? {});
    const evidence = captureReviewEvidence(agentId, subAgentId, turnId, fields.reportedChecks, prior?.evidence);

    const wtAbs = info.path.replace(/\//g, path.sep);
    const parentAbs = info.parentProjectPath.replace(/\//g, path.sep);
    const branch = await getWorktreeBranch(parentAbs, wtAbs);
    const changes = await collectWorktreeChanges(parentAbs, wtAbs, branch);
    if (changes.files.length === 0) return;                                        // (c)

    const baseRes = await runGit(parentAbs, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const baseBranch = baseRes.code === 0 ? baseRes.stdout.trim() : '';
    // 부모 캔버스의 worktree 버블 id = 승인 병합의 키. `worktreeProjects`(nodeId → 프로젝트명) 역인덱스.
    const nodeId = Object.entries(snap.worktreeProjects ?? {}).find(([, name]) => name === projectName)?.[0];

    const created = graphManager.createReviewRequest({
      projectName,
      parentProjectName: path.basename(info.parentProjectPath),
      agentId,
      ...(subAgentId ? { subAgentId } : {}),
      ...(nodeId ? { worktreeNodeId: nodeId } : {}),
      worktreePath: info.path,
      ...(branch ? { branch } : {}),
      ...(baseBranch !== '' ? { baseBranch } : {}),
      sourceCommit: changes.sourceCommit,
      captureComplete: changes.captureComplete,
      files: changes.files,
      filesTruncated: changes.filesTruncated,
      diff: changes.diff,
      diffTruncated: changes.diffTruncated,
    });
    if (!created) return;

    // 표시는 §4 검수 카드 자리 — `reviewRequestId` 로 레코드를 가리킨다(새 카드 계열 ❌).
    const shown = changes.files
      .slice(0, 8)
      .map((f) => `${f.path} (+${f.additions}/-${f.deletions})${f.uncommitted === true ? ' *' : ''}`);
    if (changes.files.length > shown.length) shown.push(`… +${changes.files.length - shown.length}`);
    const card: AgentReview = {
      id: randomUUID(),
      agentId,
      ...(subAgentId ? { subAgentId } : {}),
      changes: shown,
      checkpoints: [],
      reviewRequestId: created.id,
      turnId,
      ...fields,
      evidence,
      createdAt: Date.now(),
    };
    graphManager.addAgentReview(card);
    broadcast({ type: 'agent_review', payload: { agentId, subAgentId } } as WSMessage);
    broadcastSnapshot();
    saveCheckpoint();
    logger.info(`[review-lane] created review=${created.id} agent=${agent.label} branch=${branch ?? '?'} files=${changes.files.length}`);
  }


  function enqueueAgentCommand(agentId: string, text: string, idTag: string, subAgentId?: string, commandId?: string): boolean {
    const agent = graphManager.findSnapshotAgent(agentId);
    if (!agent) return false;
    const sessionId = agent.path;
    const sub = subAgentId ? subAgentManager.getSub(subAgentId)
      : subAgentManager.getPrimarySub(agentId) ?? subAgentManager.create(agentId);
    // A review belongs to its original conversation. A removed/foreign session is never replaced by the primary tab.
    if (!sub || sub.parentAgentId !== agentId) return false;
    const cmd: QueuedCommand = {
      id: commandId ?? `cmd-${Date.now().toString(36)}-${idTag}${Math.random().toString(36).slice(2, 5)}`,
      text,
      timestamp: Date.now(),
      subAgentId: sub.id,
      status: 'queued',
    };
    const queue = commandQueues.get(sessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(sessionId, queue);
    processNextCommand(sessionId);
    return true;
  }

  /**
   * §5.16 — 승인 / 반려 / 보류.
   * 승인: §7.6 `performWorktreeMerge()` 를 그대로 — 실패면 `pending` 으로 돌아가 다시 승인할 수 있다.
   * 반려: 사유 필수, 클라가 번역해 조립한 `reworkPrompt` 를 명령 큐로(없으면 사유만 — 서버는 언어를 정하지 않는다). 보류: 적재만.
   */
  app.post('/api/review-requests/:id/decision', createReviewDecisionHandler({
    getReview: (id) => graphManager.getReviewRequest(id),
    recordDecision: (id, decision) => graphManager.recordReviewDecision(id, decision),
    enqueue: enqueueAgentCommand,
    merge: performWorktreeMerge,
    publish: () => { broadcastSnapshot(); saveCheckpoint(); },
    logInfo: (message) => logger.info(message),
    logError: (message, error) => logger.error(message, error),
  }));
  /** DELETE /api/review-requests/:id — 사람이 레인에서 치운다(서버는 스스로 지우지 않는다). §5.16 */
  app.delete('/api/review-requests/:id', (req, res) => {
    const removed = graphManager.deleteReviewRequest(req.params.id);
    if (!removed) { res.status(404).json({ ok: false, error: 'review not found' }); return; }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  return { collectWorktreeChanges, captureReviewEvidence, maybeCreateReviewRequest, enqueueAgentCommand };
}
