/** 플레이 버블 — 서버 띄우기와 멈추기(§5.17). */
import type { Express } from 'express';
import { graphManager } from '../services/projectGraphManager.js';
import type { PlayBubble, PlayRecipe } from '@vibisual/shared';
import {
  PLAY_BUBBLE_DEFAULT_HEIGHT,
  PLAY_BUBBLE_DEFAULT_WIDTH,
  PLAY_PREVIEW_DEFAULT_HEIGHT,
  PLAY_PREVIEW_DEFAULT_WIDTH,
  PLAY_PREVIEW_GAP,
  buildPlayRecipeAskPrompt,
} from '@vibisual/shared';
import { detectPlayRecipes } from '../services/playRecipeDetector.js';
import { startPlay, stopPlay } from '../services/playRunner.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { validatePathWithinRoot } from '../services/pathValidator.js';
import { hookListenerPort, hookListenerToken, hookListenerIdentityFile } from '../services/hookListenerState.js';
import type { RouteContext } from './routeContext.js';

interface PlayRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'commandQueues' | 'processNextCommand'> {
  readonly port: number;
}

export function registerPlayRoutes(app: Express, { broadcastSnapshot, saveCheckpoint, port, commandQueues, processNextCommand }: PlayRoutesDeps) {
  // §5.14 — 플레이 버블(이 프로젝트를 켜는 버튼).
  // 경계: `start` 는 loopback 화이트리스트에 없다 — 외부 프로세스(에이전트)는 레시피를 등록만 하고(`/api/play-recipe`) 켜는 것은 렌더러(사용자 클릭)뿐이다. 시키지 않은 서버가 켜지는 사고를 구조로 막는다.

  /** 이 프로젝트의 절대 경로. 탐지·실행의 기준점이라 없으면 아무것도 못 한다. */
  function playProjectPath(projectName: string): string | null {
    return graphManager.getProjectByName(projectName)?.path ?? null;
  }

  /** 레시피의 cwd·root 가 그 프로젝트 안인지 — 밖이면 통째로 거절한다(§5.14 안전). */
  function playRecipeWithinProject(recipe: PlayRecipe, projectPath: string): boolean {
    for (const candidate of [recipe.cwd, recipe.root]) {
      if (candidate === undefined) continue;
      if (validatePathWithinRoot(candidate, projectPath) === null) return false;
    }
    return true;
  }

  /** POST /api/play-bubbles — 버튼을 놓는다. 놓는 즉시 실행법을 탐지해 붙여 준다. */
  app.post('/api/play-bubbles', (req, res) => {
    const body = req.body as {
      projectName?: unknown;
      x?: unknown;
      y?: unknown;
      width?: unknown;
      height?: unknown;
      title?: unknown;
    };
    if (typeof body.projectName !== 'string' || typeof body.x !== 'number' || typeof body.y !== 'number') {
      res.status(400).json({ ok: false, error: 'projectName, x, y required' });
      return;
    }
    const projectPath = playProjectPath(body.projectName);
    // 4단 계단 1~3단을 여기서 한 번에 태운다. 후보가 없으면 recipe 없이 만들어지고,
    // 버튼이 [실행법 알아내기](=4단, 에이전트 위임)를 띄운다.
    const candidates = projectPath
      ? detectPlayRecipes(projectPath, graphManager.getObservedServerCommands(body.projectName))
      : [];
    const best = candidates[0];
    const recipe: PlayRecipe | undefined = best
      ? {
          kind: best.kind,
          ...(best.command !== undefined ? { command: best.command } : {}),
          ...(best.cwd !== undefined ? { cwd: best.cwd } : {}),
          ...(best.root !== undefined ? { root: best.root } : {}),
          ...(best.port !== undefined ? { port: best.port } : {}),
          ...(best.openPath !== undefined ? { openPath: best.openPath } : {}),
          ...(best.label !== undefined ? { label: best.label } : {}),
          source: best.source,
        }
      : undefined;
    const bubble = graphManager.createPlayBubble({
      projectName: body.projectName,
      x: body.x,
      y: body.y,
      width: typeof body.width === 'number' ? body.width : PLAY_BUBBLE_DEFAULT_WIDTH,
      height: typeof body.height === 'number' ? body.height : PLAY_BUBBLE_DEFAULT_HEIGHT,
      ...(typeof body.title === 'string' ? { title: body.title } : {}),
      ...(recipe ? { recipe } : {}),
    });
    if (!bubble) {
      res.status(500).json({ ok: false, error: 'no project instance registered' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: bubble, candidates });
  });

  /** PATCH /api/play-bubbles/:id — 좌표·크기·제목·레시피·프리뷰 상태. */
  app.patch('/api/play-bubbles/:id', (req, res) => {
    const id = req.params['id']!;
    const existing = graphManager.getPlayBubble(id);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    const body = (req.body ?? {}) as Partial<PlayBubble>;
    if (body.recipe) {
      const projectPath = playProjectPath(existing.projectName);
      if (!projectPath || !playRecipeWithinProject(body.recipe, projectPath)) {
        res.status(400).json({ ok: false, error: 'recipe path outside project' });
        return;
      }
    }
    const updated = graphManager.updatePlayBubble(id, body);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: updated });
  });

  /** DELETE /api/play-bubbles/:id — 우리가 띄운 것이 있으면 끄고 지운다(고아 서버 방지). */
  app.delete('/api/play-bubbles/:id', (req, res) => {
    const id = req.params['id']!;
    const bubble = graphManager.getPlayBubble(id);
    if (!bubble) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    if (bubble.preservePinned === true) {
      res.status(409).json({ ok: false, error: 'play bubble preserved' });
      return;
    }
    // 상태로 거르지 않는다 — 기동을 기다리는 중에도 띄운 프로세스가 있다.
    void stopPlay(bubble);
    graphManager.deletePlayBubble(id);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /**
   * POST /api/play-bubbles/:id/detect — 실행법 다시 찾기(4단 계단 1~3단).
   * `apply` 가 참이면 1등 후보를 그대로 레시피로 확정한다.
   */
  app.post('/api/play-bubbles/:id/detect', (req, res) => {
    const id = req.params['id']!;
    const bubble = graphManager.getPlayBubble(id);
    if (!bubble) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    const projectPath = playProjectPath(bubble.projectName);
    if (!projectPath) {
      res.status(409).json({ ok: false, error: 'project path unknown' });
      return;
    }
    const candidates = detectPlayRecipes(projectPath, graphManager.getObservedServerCommands(bubble.projectName));
    const apply = (req.body as { apply?: unknown } | undefined)?.apply === true;
    const best = candidates[0];
    if (apply && best) {
      graphManager.updatePlayBubble(id, {
        recipe: {
          kind: best.kind,
          ...(best.command !== undefined ? { command: best.command } : {}),
          ...(best.cwd !== undefined ? { cwd: best.cwd } : {}),
          ...(best.root !== undefined ? { root: best.root } : {}),
          ...(best.port !== undefined ? { port: best.port } : {}),
          ...(best.openPath !== undefined ? { openPath: best.openPath } : {}),
          ...(best.label !== undefined ? { label: best.label } : {}),
          source: best.source,
        },
        status: 'idle',
        error: undefined,
      });
      broadcastSnapshot();
      saveCheckpoint();
    }
    res.json({ ok: true, candidates, data: graphManager.getPlayBubble(id) });
  });

  /** POST /api/play-bubbles/:id/start — 사용자가 버튼을 눌렀다. */
  app.post('/api/play-bubbles/:id/start', (req, res) => {
    const id = req.params['id']!;
    const bubble = graphManager.getPlayBubble(id);
    if (!bubble) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    if (!bubble.recipe) {
      res.status(409).json({ ok: false, error: 'no recipe' });
      return;
    }
    const projectPath = playProjectPath(bubble.projectName);
    if (!projectPath || !playRecipeWithinProject(bubble.recipe, projectPath)) {
      res.status(400).json({ ok: false, error: 'recipe path outside project' });
      return;
    }
    if (bubble.status === 'starting') {
      res.status(409).json({ ok: false, error: 'already starting' });
      return;
    }

    // 기동은 길다(최대 PLAY_START_TIMEOUT_MS). 응답을 붙잡지 않고 상태만 먼저 알린다 —
    // 진행은 스냅샷 broadcast 로 흐르고, 버튼은 그 상태를 그대로 그린다.
    graphManager.updatePlayBubble(id, { status: 'starting', error: undefined, lastStartedAt: Date.now() });
    broadcastSnapshot();

    void startPlay(bubble).then((outcome) => {
      if (outcome.cancelled) return;
      // 기다리는 동안 사용자가 지웠을 수 있다 — 사라진 버블에 상태를 쓰지 않는다.
      if (!graphManager.getPlayBubble(id)) return;
      if (outcome.ok) {
        const anchor = graphManager.getPlayBubble(id);
        graphManager.updatePlayBubble(id, {
          status: 'running',
          ...(outcome.url !== undefined ? { url: outcome.url } : {}),
          ...(outcome.port !== undefined ? { port: outcome.port } : {}),
          attached: outcome.attached === true ? true : undefined,
          error: undefined,
          previewOpen: true,
          // 프리뷰가 처음 뜨는 자리 = 버튼 오른쪽. 이후엔 사용자가 옮긴 자리를 존중한다.
          ...(anchor && anchor.previewX === undefined
            ? {
                previewX: anchor.x + anchor.width + PLAY_PREVIEW_GAP,
                previewY: anchor.y,
                previewWidth: PLAY_PREVIEW_DEFAULT_WIDTH,
                previewHeight: PLAY_PREVIEW_DEFAULT_HEIGHT,
              }
            : {}),
        });
      } else {
        graphManager.updatePlayBubble(id, {
          status: 'failed',
          error: outcome.error ?? 'failed to start',
          url: undefined,
          port: undefined,
          attached: undefined,
        });
      }
      broadcastSnapshot();
      saveCheckpoint();
    });

    res.json({ ok: true, data: graphManager.getPlayBubble(id) });
  });

  /** POST /api/play-bubbles/:id/stop — 우리가 띄운 것만 끈다. 연결만 한 서버는 프리뷰만 닫힌다. */
  app.post('/api/play-bubbles/:id/stop', (req, res) => {
    const id = req.params['id']!;
    const bubble = graphManager.getPlayBubble(id);
    if (!bubble) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    void stopPlay(bubble);
    // 끝나길 기다렸다 쓰지 않는다 — 그 사이 다시 누른 기동의 `starting` 을 덮는다.
    graphManager.updatePlayBubble(id, { status: 'idle', url: undefined, port: undefined, attached: undefined, previewOpen: false });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /**
   * POST /api/play-bubbles/:id/ask-agent — 4단 계단 ④. 탐지가 빈손일 때만 쓰는 마지막 계단.
   * 새 위임 레이어 ❌ — 기존 명령 큐로 프롬프트를 넣고 답은 `/api/play-recipe` 로 받는다(에이전트가 직접 서버를 띄우는 것 ❌).
   */
  app.post('/api/play-bubbles/:id/ask-agent', (req, res) => {
    const id = req.params['id']!;
    const bubble = graphManager.getPlayBubble(id);
    if (!bubble) {
      res.status(404).json({ ok: false, error: 'play bubble not found' });
      return;
    }
    const agentId = (req.body as { agentId?: unknown } | undefined)?.agentId;
    if (typeof agentId !== 'string' || !agentId) {
      res.status(400).json({ ok: false, error: 'agentId required' });
      return;
    }
    const sessionId = graphManager.findSessionByAgentId(agentId);
    if (!sessionId) {
      res.status(404).json({ ok: false, error: 'agent session not found' });
      return;
    }
    const projectPath = playProjectPath(bubble.projectName) ?? graphManager.getAgentCwd(sessionId) ?? '';
    const text = buildPlayRecipeAskPrompt({
      serverBase: `http://127.0.0.1:${hookListenerPort ?? port}`,
      serverToken: hookListenerToken ?? '',
      bubbleId: bubble.id,
      projectPath,
      ...(hookListenerIdentityFile ? { identityFile: hookListenerIdentityFile } : {}),
    });
    const subAgentId = (subAgentManager.getPrimarySub(agentId) ?? subAgentManager.create(agentId)).id;
    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    queue.push({
      id: `cmd-${Date.now()}-${queue.length}`,
      text,
      timestamp: Date.now(),
      subAgentId,
      status: 'queued' as const,
    });
    processNextCommand(sessionId);
    // §5.17 (C) — 실행법을 물은 그 시각이 "이 화면을 누가 만들었나" 가 정해지는 자리다.
    //   이후 프리뷰가 열리면 캔버스가 이 에이전트로 점선을 긋는다(끝점이 화면에 없으면 안 그린다).
    graphManager.updatePlayBubble(bubble.id, { ownerAgentId: agentId });
    broadcastSnapshot();
    res.json({ ok: true });
  });

  return { playProjectPath, playRecipeWithinProject };
}
