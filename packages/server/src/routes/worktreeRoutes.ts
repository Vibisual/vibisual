/** 워크트리 만들기 · 상태 · 합치기 · 정리(§5.6). */
import type { Express } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { getCmdTerminalController } from '../services/cmdTerminalController.js';
import { reapWorktree, selectWorktreeAgents, EMPTY_REAP, type WorktreeReapResult } from '../services/worktreeReaper.js';
import { worktreeRootOf } from '../services/worktreeLocation.js';
import type { WorktreeMergeOutcome } from '../services/worktreeMergeOutcome.js';
import { graphManager } from '../services/projectGraphManager.js';
import { WORKTREE_REAP_SETTLE_MS } from '@vibisual/shared';
import { invalidateWorktreeLiveness, beginWorktreeCreation, endWorktreeCreation, isWorktreeUnderConstruction } from '../services/worktreeLiveness.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { HOST_PLATFORM, pathKey, samePath } from '../services/pathKey.js';
import { gitStatusService } from '../services/gitStatusService.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type WorktreeRoutesDeps = Pick<RouteContext, 'respondNoProjectFolder' | 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerWorktreeRoutes(app: Express, { respondNoProjectFolder, broadcastSnapshot, saveCheckpoint }: WorktreeRoutesDeps) {
  /** `git worktree add` 실행. base 브랜치 후보를 차례로 시도(master → main). */
  function runGitWorktreeAdd(
    parentCwd: string,
    targetDir: string,
    newBranch: string,
    baseCandidates: string[],
  ): Promise<{ ok: true; base: string } | { ok: false; error: string }> {
    return new Promise((resolve) => {
      const tryNext = (i: number): void => {
        if (i >= baseCandidates.length) {
          resolve({ ok: false, error: `No matching base ref (tried: ${baseCandidates.join(', ')})` });
          return;
        }
        const base = baseCandidates[i]!;
        execFile(
          'git',
          ['-C', parentCwd, 'worktree', 'add', '-b', newBranch, targetDir, base],
          { windowsHide: true },
          (err, _stdout, stderr) => {
            if (!err) { resolve({ ok: true, base }); return; }
            const msg = (stderr || String(err)).trim();
            // base 를 찾지 못한 경우 → 다음 후보 시도
            if (/invalid reference|unknown revision|not a valid object/i.test(msg)) {
              tryNext(i + 1);
              return;
            }
            resolve({ ok: false, error: msg });
          },
        );
      };
      tryNext(0);
    });
  }

  /** POST /api/create-worktree — 캔버스에서 `master` 기준 새 git worktree + 버블 생성 */
  /** 워크트리 한 벌 만들기 — `/api/create-worktree` 와 §5.18 랩이 같이 쓴다(베끼면 한쪽만 고쳐진다). 브로드캐스트·저장은 호출부 몫(랩은 N개 뒤 한 번). */
  async function createWorktreeUnder(input: {
    project?: string | undefined;
    name?: string | undefined;
    base?: string | undefined;
    x?: number | undefined;
    y?: number | undefined;
  }): Promise<
    | { ok: true; name: string; branch: string; base: string; path: string; nodeId: string; parentPath: string }
    | { ok: false; status: number; error: string }
  > {
    // 1) 부모 프로젝트 resolve — worktree 프로젝트가 넘어오면 부모로 승격
    const requested = typeof input.project === 'string' && input.project.length > 0 ? input.project : null;
    const info = requested ? graphManager.getProjectByName(requested) : graphManager.getPrimaryProject();
    if (!info) {
      return { ok: false, status: 400, error: 'No project available to create a worktree under.' };
    }
    let parentInfo = info;
    if (info.parentProjectPath) {
      // `getProjectByName`은 모든 인스턴스를 훑으므로 worktree 본인일 수도 있다 → 부모로 치환
      const parent = graphManager.getProjectByName(path.basename(info.parentProjectPath));
      if (parent) parentInfo = parent;
    }
    const parentCwd = parentInfo.path.replace(/\//g, path.sep);

    // 2) 이름 자동 생성 (미지정 시 timestamp). 파일 시스템 안전 문자만 허용.
    const sanitize = (s: string): string => s.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^-+|-+$/g, '');
    const autoName = (() => {
      const d = new Date();
      const pad = (n: number): string => n.toString().padStart(2, '0');
      return `wt-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    })();
    let wtName = sanitize(typeof input.name === 'string' && input.name.trim() ? input.name.trim() : autoName);
    if (!wtName) wtName = autoName;

    const wtRoot = path.join(parentCwd, '.claude', 'worktrees');
    try { fs.mkdirSync(wtRoot, { recursive: true }); } catch { /* ignore */ }

    // 3) 중복 회피 — 같은 이름 존재 시 `-2`, `-3`... 접미어.
    //    디스크에 아직 없어도 **지금 만들어지는 중**인 이름은 피한다 — 랩(§5.18)이 변형 N개를
    //    연달아 만들 때 앞 건의 폴더가 생기기 전에 뒤 건이 같은 이름을 집는 것을 막는다.
    let targetDir = path.join(wtRoot, wtName);
    let attempt = 1;
    while (fs.existsSync(targetDir) || isWorktreeUnderConstruction(targetDir)) {
      attempt += 1;
      targetDir = path.join(wtRoot, `${wtName}-${attempt}`);
    }
    const finalName = path.basename(targetDir);
    const branch = `wt/${finalName}`;

    // 4) `git worktree add` — base 후보: 지정값 → master → main. 도는 동안 생성 유예로 폴더를 숨긴다 — git 이 `.git` 을 먼저 붙여,
    // 그 사이 10초 스윕이 주우면 좌표가 정해지기 전에 버블이 엉뚱한 자리에 태어난다. 해제는 반드시 `finally`.
    const baseCandidates = input.base ? [input.base, 'master', 'main'] : ['master', 'main'];
    beginWorktreeCreation(targetDir);
    const result = await runGitWorktreeAdd(parentCwd, targetDir, branch, baseCandidates)
      .finally(() => endWorktreeCreation(targetDir));
    if (!result.ok) {
      logger.warn(`create-worktree git failed: ${result.error}`);
      return { ok: false, status: 500, error: `git worktree add failed: ${result.error}` };
    }

    // 방금 만든 워크트리가 "죽은 폴더" 캐시에 걸려 발견에서 밀리지 않게 즉시 무효화.
    invalidateWorktreeLiveness(targetDir);

    // 5) 등록 + 버블 생성
    //    부모가 이미 등록돼 있으면 manager.registerProject(wtCwd) 는 부모로 리다이렉트 후 early return 하므로,
    //    `scanAllProjects` 로 부모 인스턴스의 `discoverWorktrees` 를 강제 실행시켜 worktree 노드를 생성한다.
    try {
      graphManager.registerProject(parentCwd); // 부모 인스턴스 확보 (idempotent)
    } catch (err) {
      // §3.2.1-4 — 부모가 read-only 격리(load-error)면 워크트리 생성 불가.
      logger.warn(`create-worktree: parent registerProject("${parentCwd}") failed: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, status: 409, error: `parent project not available (possibly read-only isolated): ${parentCwd}` };
    }
    graphManager.scanAllProjects();          // `.claude/worktrees/*` 재스캔 → ensureWorktreeNode

    // 6) 위치 부여 — ensureWorktreeNode 의 id 규칙: `worktree-${hashString(normalized)}`
    // `ensureWorktreeNode` 의 키(= projectGraph.normalize) 와 **같은 규칙**이어야 id 가 맞는다.
    const normalizedWt = pathKey(targetDir);
    let hash = 5381;
    for (let i = 0; i < normalizedWt.length; i++) {
      hash = ((hash << 5) + hash + normalizedWt.charCodeAt(i)) >>> 0;
    }
    const nodeId = `worktree-${hash}`;
    if (typeof input.x === 'number' && typeof input.y === 'number') {
      const positioned = graphManager.updateBubblePosition(nodeId, input.x, input.y);
      if (!positioned) {
        logger.warn(`create-worktree: node not found after scan — id=${nodeId}, path=${normalizedWt}`);
      }
    }

    return { ok: true, name: finalName, branch, base: result.base, path: targetDir, nodeId, parentPath: parentCwd };
  }

  app.post('/api/create-worktree', (req, res) => {
    void (async () => {
      try {
        const { project, x, y, name, base } = req.body as {
          project?: string; x?: number; y?: number; name?: string; base?: string;
        };
        // §4 온보딩 ③ — 워크트리는 **부모 프로젝트의 사본**이라, 부모가 없으면 만들 것 자체가 없다.
        if (!graphManager.hasOpenProject()) { respondNoProjectFolder(res, 'create-worktree'); return; }
        const created = await createWorktreeUnder({ project, x, y, name, base });
        if (!created.ok) {
          res.status(created.status).json({ error: created.error });
          return;
        }
        broadcastSnapshot();
        saveCheckpoint();
        res.json({ ok: true, name: created.name, branch: created.branch, base: created.base, path: created.path, nodeId: created.nodeId });
      } catch (err) {
        logger.error('POST /api/create-worktree failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  /** git 명령 실행 헬퍼 — stdout/stderr/exitCode 를 한 번에 반환 */
  function runGit(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      execFile('git', ['-C', cwd, ...args], { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
        const code = err && typeof (err as NodeJS.ErrnoException).code === 'number'
          ? (err as NodeJS.ErrnoException).code as unknown as number
          : err ? 1 : 0;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      });
    });
  }

  /** 주어진 worktree 경로에 매칭되는 branch 를 `git worktree list --porcelain` 로 조회 */
  async function getWorktreeBranch(parentCwd: string, wtAbsolutePath: string): Promise<string | null> {
    const r = await runGit(parentCwd, ['worktree', 'list', '--porcelain']);
    if (r.code !== 0) return null;
    const targetNorm = pathKey(path.resolve(wtAbsolutePath));
    const blocks = r.stdout.split(/\r?\n\r?\n/);
    for (const block of blocks) {
      const m = block.match(/^worktree\s+(.+)$/m);
      if (!m) continue;
      const wt = pathKey(path.resolve(m[1]!.trim()));
      if (wt !== targetNorm) continue;
      const b = block.match(/^branch\s+refs\/heads\/(.+)$/m);
      return b ? b[1]!.trim() : null;
    }
    return null;
  }

  /**
   * nodeId → worktree 버블의 부모 저장소·워크트리 뿌리. 부모는 등록된 워크트리 프로젝트의 `parentProjectPath` 로 찾는다 —
   * 경로 모양(`.claude/worktrees/<이름>`)만 보면 그 밖의 git 워크트리는 승인·삭제·Sync 가 전부 "not found" 가 된다.
   */
  function resolveWorktreeNode(nodeId: string): { parentAbs: string; wtAbs: string; wtNormalized: string } | null {
    const snap = graphManager.getSnapshot();
    const found = snap.topFolders.find((n) => n.id === nodeId && n.bubbleType === 'worktree');
    if (!found) return null;
    const wtNormalized = found.path;
    const toNative = (p: string): string => p.replace(/\//g, path.sep);
    let parentAbs: string | null = null;
    let wtAbs = toNative(found.absolutePath ?? wtNormalized);
    const projectName = snap.worktreeProjects?.[nodeId];
    const info = projectName ? graphManager.getProjectByName(projectName) : undefined;
    const root = info ? worktreeRootOf(info, HOST_PLATFORM) : null;
    if (info?.parentProjectPath && root) {
      parentAbs = toNative(info.parentProjectPath);
      wtAbs = toNative(root);
    } else {
      const m = wtNormalized.match(/^(.+?)\/\.claude\/worktrees\/[^/]+$/);
      if (m) parentAbs = toNative(m[1]!);
    }
    // 삭제 경로가 이 값을 지운다 — 부모 저장소를 워크트리로 돌려주는 일은 어떤 경우에도 없어야 한다.
    if (!parentAbs || samePath(parentAbs, wtAbs)) return null;
    return { parentAbs, wtAbs, wtNormalized };
  }

  /**
   * §7.6 — 그 워크트리에서 일하던 커스텀 에이전트(충돌 넘기기의 상대). `agentProjects` 로 고른다 — 새 매핑 ❌.
   * 훅 버블·휴지통은 제외(§5.5 #17-29: 관측 대상에는 명령을 넣지 않는다). 없으면 화면은 버튼을 그리지 않는다.
   */
  function findWorktreeOwnerAgentId(wtAbs: string): string | undefined {
    const wtName = path.basename(wtAbs);
    const snap = graphManager.getSnapshot();
    let best: { id: string; at: number } | null = null;
    for (const agent of snap.agents) {
      if (agent.customCreated !== true || agent.trashed === true) continue;
      if (snap.agentProjects[agent.id] !== wtName) continue;
      const at = agent.lastActivity ?? 0;
      if (!best || at > best.at) best = { id: agent.id, at };
    }
    return best?.id;
  }

  /**
   * `reapWorktreeBeforeDelete` — §7.10 지우기 직전에 그 안에서 돌던 것을 강제로 끝낸다(팝업에서 확인됨). 고르는 규칙은 `worktreeReaper`.
   * 반드시 `removeBubble` 전에 — 프로젝트 등록이 사라지면 `agentProjects` 가 부모로 접혀 아무도 못 고른다.
   */
  /** 그 워크트리 경로의 **프로젝트 표시명**. 예고(status)와 실행(delete)이 같은 답을 써야 한다. */
  function resolveWorktreeProjectName(wtAbs: string): string {
    const snap = graphManager.getSnapshot();
    return Object.values(snap.worktreeProjects ?? {}).find(
      (name) => samePath(graphManager.getProjectByName(name)?.path ?? '', wtAbs),
    ) ?? path.basename(wtAbs);
  }

  /** §7.10 — 지금 지우면 무엇이 강제 종료되는지 세기만 한다 — 팝업이 확인 전에 보여 준다(모르고 dev 서버를 끄지 않게). */
  function countWorktreeReapTargets(wtAbs: string): { agents: number; terminals: number } {
    try {
      const snap = graphManager.getSnapshot();
      const agents = selectWorktreeAgents(
        snap.agents.map((a) => ({
          id: a.id,
          project: snap.agentProjects[a.id],
          customCreated: a.customCreated,
          trashed: a.trashed,
        })),
        resolveWorktreeProjectName(wtAbs),
      ).length;
      const terminals = getCmdTerminalController()?.listUnder(wtAbs).length ?? 0;
      return { agents, terminals };
    } catch {
      return { agents: 0, terminals: 0 };
    }
  }

  function reapWorktreeBeforeDelete(wtAbs: string): WorktreeReapResult {
    try {
      const snap = graphManager.getSnapshot();
      return reapWorktree({
        worktreePath: wtAbs,
        worktreeProjectName: resolveWorktreeProjectName(wtAbs),
        agents: snap.agents.map((a) => ({
          id: a.id,
          project: snap.agentProjects[a.id],
          customCreated: a.customCreated,
          trashed: a.trashed,
        })),
        stopAllSessions: (agentId) => subAgentManager.stopAll(agentId),
        trashAgent: (agentId) => graphManager.tryTrashCustomAgentByBubbleId(agentId),
        killTerminalsUnder: getCmdTerminalController()?.killUnder ?? null,
      });
    } catch (err) {
      // 회수가 실패해도 삭제는 진행한다 — 남은 잠금은 아래 부분 삭제 보고로 사용자에게 간다.
      logger.warn(`reapWorktreeBeforeDelete failed: ${err instanceof Error ? err.message : String(err)}`);
      return EMPTY_REAP;
    }
  }

  /** 삭제 뒤 남은 파일(상대경로)을 최대 `max`개 — 잠금 파일로 반만 지워진 것을 보여 주는 진단용. */
  function listRemainingFiles(dir: string, max: number): string[] {
    const out: string[] = [];
    const walk = (cur: string): void => {
      if (out.length >= max) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        out.push(path.relative(dir, cur) || path.basename(cur));
        return;
      }
      if (entries.length === 0 && cur !== dir) {
        out.push(`${path.relative(dir, cur)}${path.sep}`);
        return;
      }
      for (const e of entries) {
        if (out.length >= max) return;
        const full = path.join(cur, e.name);
        if (e.isDirectory()) walk(full);
        else out.push(path.relative(dir, full));
      }
    };
    try {
      if (!fs.existsSync(dir)) return out;
      walk(dir);
    } catch { /* 접근 실패 — 수집된 것까지만 보고 */ }
    return out;
  }

  /** GET /api/worktree/:nodeId/status — 브랜치명 + master/main 병합 여부 조회 */
  app.get('/api/worktree/:nodeId/status', (req, res) => {
    void (async () => {
      try {
        const info = resolveWorktreeNode(req.params.nodeId);
        if (!info) { res.status(404).json({ error: 'worktree node not found' }); return; }
        const branch = await getWorktreeBranch(info.parentAbs, info.wtAbs);
        // base branch 결정 — master → main 순 존재 확인
        const masterRef = await runGit(info.parentAbs, ['rev-parse', '--verify', '--quiet', 'refs/heads/master']);
        const baseBranch = masterRef.code === 0 ? 'master' : 'main';
        let isMerged = false;
        if (branch) {
          const anc = await runGit(info.parentAbs, ['merge-base', '--is-ancestor', branch, baseBranch]);
          isMerged = anc.code === 0;
        }
        // §7.10 — 삭제 시 강제 종료될 것들. 팝업이 확인 버튼 위에 그대로 적는다.
        res.json({ branch, baseBranch, isMerged, wtPath: info.wtAbs, parentPath: info.parentAbs, running: countWorktreeReapTargets(info.wtAbs) });
      } catch (err) {
        logger.error('GET /api/worktree/:id/status failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  /** DELETE /api/worktree/:nodeId?merge=1 — 폴더·브랜치·버블 일괄 정리. merge=1 이면 삭제 전 병합 시도. */
  app.delete('/api/worktree/:nodeId', (req, res) => {
    void (async () => {
      try {
        const nodeId = req.params.nodeId;
        const merge = req.query['merge'] === '1' || req.query['merge'] === 'true';
        const info = resolveWorktreeNode(nodeId);
        if (!info) { res.status(404).json({ error: 'worktree node not found' }); return; }
        const branch = await getWorktreeBranch(info.parentAbs, info.wtAbs);

        // 1) 선택 시 병합 먼저
        if (merge) {
          if (!branch) {
            res.status(400).json({ error: 'branch not resolved', stderr: 'Could not determine worktree branch via `git worktree list`.' });
            return;
          }
          const mergeRes = await runGit(info.parentAbs, ['merge', '--no-edit', branch]);
          if (mergeRes.code !== 0) {
            // 실패 — 삭제 진행하지 않고 stderr 반환
            res.status(409).json({ ok: false, step: 'merge', error: 'merge failed', stderr: mergeRes.stderr || mergeRes.stdout, branch });
            return;
          }
        }

        // 2) §7.10 — 여기서 강제 종료한다 — 안에서 도는 dev 서버·빌드가 파일을 잡으면 삭제가 반만 된다.
        // 합치기 실패는 위에서 이미 돌아가므로 아무것도 죽이지 않는다 — 이 순서를 지킬 것.
        const reaped = reapWorktreeBeforeDelete(info.wtAbs);
        // 트리째 죽인 직후에는 OS 가 아직 핸들을 놓지 않았을 수 있다(Windows). 한 박자 기다린 뒤
        //   지운다 — 이 대기 없이 바로 rmSync 하면 방금 죽인 프로세스 탓에 또 반만 지워진다.
        if (reaped.terminals > 0 || reaped.sessions > 0) {
          await new Promise((resolve) => setTimeout(resolve, WORKTREE_REAP_SETTLE_MS));
        }

        // 3) worktree 제거 (force — dirty tree 도 강제 삭제, "그냥 삭제" 경로 커버)
        const rm = await runGit(info.parentAbs, ['worktree', 'remove', '--force', info.wtAbs]);
        if (rm.code !== 0) {
          // 폴더가 이미 사라졌으면 prune 으로 정리 후 계속 진행
          const prune = await runGit(info.parentAbs, ['worktree', 'prune']);
          logger.warn(`worktree remove failed, pruned: rmStderr=${rm.stderr} pruneStderr=${prune.stderr}`);
        }

        // 4) 브랜치 강제 삭제 (best-effort)
        if (branch) {
          const br = await runGit(info.parentAbs, ['branch', '-D', branch]);
          if (br.code !== 0) logger.warn(`branch -D ${branch} failed: ${br.stderr}`);
        }

        // 5) 버블 제거 + 디스크 폴더가 남아 있으면 정리 (worktree remove 가 실패한 경우)
        graphManager.removeBubble(nodeId);
        let cleanupError = '';
        try {
          if (fs.existsSync(info.wtAbs)) fs.rmSync(info.wtAbs, { recursive: true, force: true });
        } catch (err) {
          cleanupError = err instanceof Error ? err.message : String(err);
          logger.warn(`worktree folder cleanup failed: ${cleanupError}`);
        }
        invalidateWorktreeLiveness(info.wtAbs);

        // Windows 는 잠긴 파일 하나로 폴더가 반만 지워진다 — 조용한 성공으로 넘기지 말고 남은 파일을 보고한다.
        const stillExists = ((): boolean => { try { return fs.existsSync(info.wtAbs); } catch { return false; } })();
        const remaining = stillExists ? listRemainingFiles(info.wtAbs, 30) : [];

        broadcastSnapshot();
        saveCheckpoint();
        res.json({
          ok: true,
          branch,
          // §7.10 — 무엇을 강제로 끝냈는지 그대로 보고한다. 조용히 죽이면 사용자는 자기 dev 서버가
          //   왜 꺼졌는지 영영 모른다(팝업이 이 숫자를 그대로 읽는다).
          reaped,
          partial: stillExists,
          remainingPath: stillExists ? info.wtAbs : undefined,
          remaining,
          cleanupError: cleanupError || undefined,
        });
      } catch (err) {
        logger.error('DELETE /api/worktree/:id failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  /** 반만 지워진 워크트리 폴더 재삭제 — 버블이 이미 없어 경로를 직접 받으므로 `.claude/worktrees/<name>` 패턴만 허용. */
  app.post('/api/worktree/cleanup-folder', (req, res) => {
    try {
      const raw = (req.body as { path?: unknown })?.path;
      if (typeof raw !== 'string' || !raw.trim()) { res.status(400).json({ error: 'path required' }); return; }
      const target = raw.trim();
      if (!/[\\/]\.claude[\\/]worktrees[\\/][^\\/]+[\\/]?$/i.test(target)) {
        res.status(400).json({ error: 'not a worktree folder path' });
        return;
      }
      // §7.10 — 재시도가 첫 삭제와 다른 점은 **여기서도 잠금을 먼저 끊는다**는 것이다.
      //   버블은 이미 사라진 뒤라 에이전트는 없지만, 그 폴더에서 띄운 터미널(dev 서버·빌드)은
      //   그대로 살아 있을 수 있고 그것이 바로 첫 삭제가 반만 성공한 이유다.
      let terminals = 0;
      try {
        terminals = getCmdTerminalController()?.killUnder(target) ?? 0;
      } catch (err) {
        logger.warn(`cleanup-folder: killUnder failed — ${err instanceof Error ? err.message : String(err)}`);
      }
      void (async () => {
        if (terminals > 0) await new Promise((resolve) => setTimeout(resolve, WORKTREE_REAP_SETTLE_MS));
        let cleanupError = '';
        try {
          if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
        } catch (err) {
          cleanupError = err instanceof Error ? err.message : String(err);
        }
        invalidateWorktreeLiveness(target);
        const stillExists = ((): boolean => { try { return fs.existsSync(target); } catch { return false; } })();
        res.json({
          ok: true,
          reaped: { agents: 0, sessions: 0, terminals, trashed: 0 },
          partial: stillExists,
          remainingPath: stillExists ? target : undefined,
          remaining: stillExists ? listRemainingFiles(target, 30) : [],
          cleanupError: cleanupError || undefined,
        });
      })().catch((err: unknown) => {
        // 바깥 try 는 이미 지나갔다 — 여기서 답하지 않으면 요청이 끝나지 않는다.
        logger.error('POST /api/worktree/cleanup-folder failed', err);
        if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      });
    } catch (err) {
      logger.error('POST /api/worktree/cleanup-folder failed', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  /** §7.6 Sync — base 를 머지(origin/master → origin/main → master → main). 충돌이면 `merge --abort` 후 409 + stderr. */
  app.post('/api/worktree/:nodeId/sync', (req, res) => {
    void (async () => {
      try {
        const info = resolveWorktreeNode(req.params.nodeId);
        if (!info) { res.status(404).json({ error: 'worktree node not found' }); return; }

        // 1) fetch origin — best-effort (offline / no remote 시 경고만 찍고 계속)
        const fetchR = await runGit(info.wtAbs, ['fetch', 'origin']);
        if (fetchR.code !== 0) {
          logger.warn(`worktree sync: fetch origin failed (continuing with local refs): ${fetchR.stderr.trim()}`);
        }

        // 2) base ref 결정 — 4단 폴백
        const candidates = ['origin/master', 'origin/main', 'master', 'main'];
        let base: string | null = null;
        for (const ref of candidates) {
          const verify = await runGit(info.wtAbs, ['rev-parse', '--verify', '--quiet', ref]);
          if (verify.code === 0) { base = ref; break; }
        }
        if (!base) {
          res.status(400).json({ error: 'no base ref found', tried: candidates });
          return;
        }

        // 3) merge
        const merge = await runGit(info.wtAbs, ['merge', '--no-edit', base]);
        if (merge.code !== 0) {
          // 충돌 → 자동 abort 로 worktree 상태 원복
          const abort = await runGit(info.wtAbs, ['merge', '--abort']);
          if (abort.code !== 0) logger.warn(`worktree sync: merge --abort failed: ${abort.stderr.trim()}`);
          res.status(409).json({
            ok: false,
            step: 'merge',
            base,
            stderr: merge.stderr || merge.stdout || 'merge failed',
          });
          return;
        }

        // 4) 캐시 무효화 — 부모 프로젝트의 git-status 에 반영 (worktree ahead/behind 변동)
        const parentInst = graphManager.getProjectByName(path.basename(info.parentAbs));
        const projectName = parentInst?.name;
        if (projectName) gitStatusService.invalidate(projectName);
        broadcastSnapshot();
        res.json({ ok: true, base });
      } catch (err) {
        logger.error('POST /api/worktree/:id/sync failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  /**
   * §7.6 — 워크트리 브랜치를 본선으로 합친다. merge 라우트와 §5.16 승인이 같이 쓴다 — 가르면 한쪽이 아래 규칙에서 벗어난다.
   * `--no-ff` 고정(갈래가 남아야 되돌린다) · 손대기 전 409 두 가지 `parent-dirty`/`nothing-to-merge` · 충돌이면 `merge --abort` 로 원복하고 파일 목록을 돌려준다.
   */
  async function performWorktreeMerge(nodeId: string): Promise<WorktreeMergeOutcome> {
    const info = resolveWorktreeNode(nodeId);
    if (!info) return { ok: false, httpStatus: 404, step: 'resolve', error: 'worktree node not found' };
    const branch = await getWorktreeBranch(info.parentAbs, info.wtAbs);
    if (!branch && !fs.existsSync(info.wtAbs)) {
      // 이미 합치고 지운 워크트리 — 합칠 것이 남아 있지 않다는 것을 카드가 그대로 말하게 한다.
      return { ok: false, httpStatus: 409, step: 'resolve', error: 'worktree-folder-missing' };
    }
    if (!branch) {
      return {
        ok: false,
        httpStatus: 400,
        step: 'resolve',
        error: 'branch not resolved',
        stderr: 'Could not determine worktree branch via `git worktree list`.',
      };
    }

    // 1) 부모가 dirty 면 거부 — 남의 미커밋 작업물 위에 머지를 얹지 않는다(§3.2.1 손실 방지와 같은 방향).
    const status = await runGit(info.parentAbs, ['status', '--porcelain']);
    const dirtyFiles = status.stdout.split(/\r?\n/).map((l) => l.slice(3).trim()).filter((l) => l !== '');
    if (status.code === 0 && dirtyFiles.length > 0) {
      return { ok: false, httpStatus: 409, step: 'precheck', error: 'parent-dirty', branch, files: dirtyFiles.slice(0, 50) };
    }

    // 2) 합칠 것이 있나 — 브랜치가 이미 부모 HEAD 의 조상이면 새로 들어올 커밋이 없다(= ahead 0).
    const ancestor = await runGit(info.parentAbs, ['merge-base', '--is-ancestor', branch, 'HEAD']);
    if (ancestor.code === 0) {
      return { ok: false, httpStatus: 409, step: 'precheck', error: 'nothing-to-merge', branch };
    }

    // 3) 합치기
    const merge = await runGit(info.parentAbs, ['merge', '--no-ff', '--no-edit', branch]);
    if (merge.code !== 0) {
      // 충돌 파일은 **abort 하기 전에** 뽑는다(abort 뒤엔 U 상태가 사라진다).
      const conflictRes = await runGit(info.parentAbs, ['diff', '--name-only', '--diff-filter=U']);
      const conflicts = conflictRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
      const abort = await runGit(info.parentAbs, ['merge', '--abort']);
      if (abort.code !== 0) logger.warn(`worktree merge: merge --abort failed: ${abort.stderr.trim()}`);
      const ownerAgentId = findWorktreeOwnerAgentId(info.wtAbs);
      return {
        ok: false,
        httpStatus: 409,
        step: 'merge',
        error: 'merge-conflict',
        branch,
        conflicts,
        // 충돌을 넘길 상대 — 그 워크트리에서 일하던 커스텀 에이전트(없으면 생략 → 화면이 버튼을 안 낸다).
        ...(ownerAgentId ? { ownerAgentId } : {}),
        stderr: merge.stderr || merge.stdout || 'merge failed',
      };
    }

    // 4) 캐시 무효화 — 부모의 ahead/behind·최근 커밋이 바뀌었다.
    const parentInst = graphManager.getProjectByName(path.basename(info.parentAbs));
    if (parentInst?.name) gitStatusService.invalidate(parentInst.name);
    broadcastSnapshot();
    return { ok: true, branch };
  }

  /** §7.6 — 위 본문의 HTTP 창구(sync 의 반대 방향). */
  app.post('/api/worktree/:nodeId/merge', (req, res) => {
    void (async () => {
      try {
        const outcome = await performWorktreeMerge(req.params.nodeId);
        if (outcome.ok) { res.json({ ok: true, branch: outcome.branch }); return; }
        const { httpStatus, ...rest } = outcome;
        res.status(httpStatus).json(rest);
      } catch (err) {
        logger.error('POST /api/worktree/:id/merge failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  return { createWorktreeUnder, runGit, getWorktreeBranch, performWorktreeMerge };
}
