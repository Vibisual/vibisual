/** 프로젝트의 git 상태 · 커밋 · 저장소 만들기. */
import type { Express } from 'express';
import path from 'node:path';
import { graphManager } from '../services/projectGraphManager.js';
import { pathKey } from '../services/pathKey.js';
import { gitStatusService, type WorktreeResolveInfo } from '../services/gitStatusService.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type GitRoutesDeps = Pick<RouteContext, 'runGit' | 'broadcastSnapshot'>;

export function registerGitRoutes(app: Express, { runGit, broadcastSnapshot }: GitRoutesDeps): void {
  /** 특정 프로젝트의 worktree 버블 → gitStatusService 로 넘길 resolve 정보 리스트 */
  function listWorktreeInfo(projectName: string): WorktreeResolveInfo[] {
    const info = graphManager.getProjectByName(projectName);
    if (!info) return [];
    const parentNorm = pathKey(info.path);
    const snap = graphManager.getSnapshot();
    const out: WorktreeResolveInfo[] = [];
    for (const node of snap.topFolders) {
      if (node.bubbleType !== 'worktree') continue;
      const p = pathKey(node.path ?? '');
      if (!p.startsWith(`${parentNorm}/.claude/worktrees/`)) continue;
      const absPath = (node.absolutePath ?? node.path).replace(/\//g, path.sep);
      out.push({ nodeId: node.id, name: node.label, absPath });
    }
    return out;
  }

  /** GET /api/git-status/:projectName?force=1 — §7.6 GitStatusCard 데이터 소스 */
  app.get('/api/git-status/:projectName', (req, res) => {
    void (async () => {
      try {
        const projectName = req.params.projectName;
        const project = graphManager.getProjectByName(projectName);
        if (!project) {
          res.status(404).json({ error: 'project not found' });
          return;
        }
        const cwd = project.path.replace(/\//g, path.sep);
        const worktrees = listWorktreeInfo(projectName);
        const force = req.query['force'] === '1' || req.query['force'] === 'true';
        const status = await gitStatusService.getStatus(projectName, cwd, worktrees, force);
        res.json(status);
      } catch (err) {
        logger.error('GET /api/git-status/:projectName failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  /** §7.6 Commit — body { projectName, message? }, `git add -A && git commit -m "wip: <ts>"`. 실패면 stderr 를 409 로(GitErrorModal). */
  app.post('/api/git-commit', (req, res) => {
    void (async () => {
      try {
        const { projectName, message } = req.body as { projectName?: string; message?: string };
        if (typeof projectName !== 'string' || projectName.length === 0) {
          res.status(400).json({ error: 'projectName required' });
          return;
        }
        const project = graphManager.getProjectByName(projectName);
        if (!project) {
          res.status(404).json({ error: 'project not found' });
          return;
        }
        const cwd = project.path.replace(/\//g, path.sep);

        // 기본 메시지: "wip: YYYY-MM-DD HH:mm" (서버 로컬 타임, work-in-progress 관용)
        const now = new Date();
        const pad = (n: number): string => n.toString().padStart(2, '0');
        const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        const commitMsg = typeof message === 'string' && message.trim() ? message.trim() : `wip: ${ts}`;

        // 1) add -A
        const add = await runGit(cwd, ['add', '-A']);
        if (add.code !== 0) {
          res.status(409).json({ ok: false, step: 'add', stderr: add.stderr || add.stdout || 'git add failed' });
          return;
        }
        // 2) commit — 빈 커밋은 에러로 튀는데, dirty 없으면 클라에서 버튼 비활성화 상태라 정상 경로에선 안 옴
        const commit = await runGit(cwd, ['commit', '-m', commitMsg]);
        if (commit.code !== 0) {
          res.status(409).json({
            ok: false,
            step: 'commit',
            message: commitMsg,
            stderr: commit.stderr || commit.stdout || 'git commit failed',
          });
          return;
        }

        gitStatusService.invalidate(projectName);
        broadcastSnapshot();
        res.json({ ok: true, message: commitMsg });
      } catch (err) {
        logger.error('POST /api/git-commit failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });

  /** POST /api/git-init — body { projectName }. git init 실행 후 캐시 무효화 + 재fetch + 브로드캐스트. */
  app.post('/api/git-init', (req, res) => {
    void (async () => {
      try {
        const { projectName } = req.body as { projectName?: string };
        if (typeof projectName !== 'string' || projectName.length === 0) {
          res.status(400).json({ error: 'projectName required' });
          return;
        }
        const project = graphManager.getProjectByName(projectName);
        if (!project) {
          res.status(404).json({ error: 'project not found' });
          return;
        }
        const cwd = project.path.replace(/\//g, path.sep);
        const init = await runGit(cwd, ['init']);
        if (init.code !== 0) {
          res.status(500).json({ error: 'git init failed', stderr: init.stderr });
          return;
        }
        gitStatusService.invalidate(projectName);
        const worktrees = listWorktreeInfo(projectName);
        const status = await gitStatusService.getStatus(projectName, cwd, worktrees, true);
        res.json({ ok: true, status });
      } catch (err) {
        logger.error('POST /api/git-init failed', err);
        res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
      }
    })();
  });
}
