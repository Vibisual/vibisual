/** 메모 상자 · 화면 캡처 · 앱 버블. */
import type { Express } from 'express';
import { graphManager } from '../services/projectGraphManager.js';
import type { RouteContext } from './routeContext.js';

type CanvasItemRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerCanvasItemRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: CanvasItemRoutesDeps): void {
  // Comment Box — 언리얼 블프 스타일 주석 컨테이너

  /** GET /api/comment-boxes — 모든 Comment Box 조회(디버그용). 일반적으로 snapshot 으로 받음. */
  app.get('/api/comment-boxes', (_req, res) => {
    res.json({ ok: true, data: graphManager.getAllCommentBoxes() });
  });

  /** POST /api/comment-boxes — 새 Comment Box 생성. */
  app.post('/api/comment-boxes', (req, res) => {
    const body = req.body as {
      projectName?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      text?: string;
      color?: string;
      textColor?: string;
      fontSize?: number;
      opacity?: number;
      childNodeIds?: string[];
    };
    if (
      typeof body.projectName !== 'string' ||
      typeof body.x !== 'number' ||
      typeof body.y !== 'number' ||
      typeof body.width !== 'number' ||
      typeof body.height !== 'number'
    ) {
      res.status(400).json({ ok: false, error: 'projectName, x, y, width, height required' });
      return;
    }
    const box = graphManager.createCommentBox({
      projectName: body.projectName,
      x: body.x,
      y: body.y,
      width: body.width,
      height: body.height,
      ...(body.text !== undefined && { text: body.text }),
      ...(body.color !== undefined && { color: body.color }),
      ...(body.textColor !== undefined && { textColor: body.textColor }),
      ...(body.fontSize !== undefined && { fontSize: body.fontSize }),
      ...(body.opacity !== undefined && { opacity: body.opacity }),
      ...(body.childNodeIds !== undefined && { childNodeIds: body.childNodeIds }),
    });
    if (!box) {
      res.status(500).json({ ok: false, error: 'no project instance registered' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: box });
  });

  /** PATCH /api/comment-boxes/:id — 위치/크기/텍스트/색/자식목록 부분 업데이트. */
  app.patch('/api/comment-boxes/:id', (req, res) => {
    const id = req.params['id']!;
    const body = req.body as {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      text?: string;
      color?: string;
      textColor?: string;
      fontSize?: number;
      opacity?: number;
      childNodeIds?: string[];
    };
    const updated = graphManager.updateCommentBox(id, body);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: updated });
  });

  /** DELETE /api/comment-boxes/:id */
  app.delete('/api/comment-boxes/:id', (req, res) => {
    const deleted = graphManager.deleteCommentBox(req.params['id']!);
    if (!deleted) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  // ─── §5.9 화면/프로그램 캡처 버블 — 사용자 생성 독립 캔버스 요소 (CommentBox 패턴) ───

  /** GET /api/capture-bubbles — 모든 캡처 버블 조회(디버그용). 일반적으로 snapshot 으로 받음. */
  app.get('/api/capture-bubbles', (_req, res) => {
    res.json({ ok: true, data: graphManager.getAllCaptureBubbles() });
  });

  /** POST /api/capture-bubbles — 새 캡처 버블 생성. */
  // §5.13 내부 앱 버블(범용) — 앱마다 라우트를 새로 만들지 않는다. 앱이 늘어도 코어에 남는 자국은 이 네 개뿐이다.

  app.post('/api/app-bubbles', (req, res) => {
    const body = req.body as {
      id?: unknown;
      projectName?: unknown;
      appId?: unknown;
      x?: unknown;
      y?: unknown;
      width?: unknown;
      height?: unknown;
      title?: unknown;
      ref?: unknown;
      linkedAgentIds?: unknown;
    };
    if (
      typeof body.projectName !== 'string' ||
      typeof body.appId !== 'string' ||
      typeof body.x !== 'number' ||
      typeof body.y !== 'number'
    ) {
      res.status(400).json({ ok: false, error: 'projectName, appId, x, y required' });
      return;
    }
    const bubble = graphManager.createAppBubble({
      // §5.4 #36 (F) — 클라가 지어 먼저 그려 둔 id(낙관 생성). 형식이 맞고 비어 있을 때만 쓰고, 아니면 새로 짓는다.
      ...(body.id !== undefined ? { id: body.id } : {}),
      projectName: body.projectName,
      appId: body.appId,
      x: body.x,
      y: body.y,
      ...(typeof body.width === 'number' ? { width: body.width } : {}),
      ...(typeof body.height === 'number' ? { height: body.height } : {}),
      ...(typeof body.title === 'string' ? { title: body.title } : {}),
      ...(typeof body.ref === 'string' ? { ref: body.ref } : {}),
      // §5.4 #36 (B) — 말풍선의 궤도 위성으로 만들면 그 에이전트를 참조한 채 태어난다. 다듬기는 인스턴스가 한다.
      ...(body.linkedAgentIds !== undefined ? { linkedAgentIds: body.linkedAgentIds } : {}),
    });
    if (!bubble) {
      res.status(500).json({ ok: false, error: 'no project instance registered' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: bubble });
  });

  app.patch('/api/app-bubbles/:id', (req, res) => {
    const updated = graphManager.updateAppBubble(req.params.id, req.body as Record<string, never>);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'app bubble not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: updated });
  });

  /**
   * §5.4 #36 (C) — 결과 전달. 위성줄로 이어진 에이전트가 만든 파일을 그 앱 노드에 담는다.
   * 외부 `claude`/`codex` 가 부르는 자리라 loopback 화이트리스트에 열려 있다(토큰 필수). 프로젝트 안의 존재하는 파일만 받는다 — 노드를 열면 그 파일이 앱으로 열리므로 프로젝트 밖을 가리키면 안 된다.
   * 코어는 앱 이름을 모르므로 확장자는 보지 않는다(무엇을 여는지는 클라 레지스트리 몫).
   */
  app.post('/api/app-bubbles/:id/output', (req, res) => {
    const body = (req.body ?? {}) as { file?: unknown; ref?: unknown };
    const file = typeof body.file === 'string' && body.file.trim() !== '' ? body.file.trim() : null;
    // §5.13 (L) — 결과가 파일이 아니라 앱의 **작업 문서**일 수 있다(영상 앱이면 문서 id). 그 열쇠를 노드에 묶는다 —
    //   노드를 열면 그 문서가 열린다. 코어는 뜻을 모르고 모양(안전한 id)만 본다.
    const ref = typeof body.ref === 'string' && body.ref.trim() !== '' ? body.ref.trim() : null;
    if (!file && !ref) {
      res.status(400).json({ ok: false, error: 'file or ref required' });
      return;
    }
    if (ref && !graphManager.setAppBubbleRef(req.params.id, ref)) {
      const exists = graphManager.getAppBubble(req.params.id);
      res.status(exists ? 400 : 404).json({ ok: false, error: exists ? 'invalid-ref' : 'not-found' });
      return;
    }
    if (file) {
      const result = graphManager.setAppBubbleOutput(req.params.id, file);
      if (!result.ok) {
        res.status(result.error === 'not-found' ? 404 : 400).json({ ok: false, error: result.error });
        return;
      }
    }
    const bubble = graphManager.getAppBubble(req.params.id);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: { id: req.params.id, appId: bubble?.appId, file: bubble?.file, ref: bubble?.ref } });
  });

  app.delete('/api/app-bubbles/:id', (req, res) => {
    const removed = graphManager.deleteAppBubble(req.params.id);
    if (!removed) {
      // 핀이 걸려 있으면 삭제를 거절한다(§2.4 preserve-pin) — 없는 것과 구분해 409.
      const exists = graphManager.getAppBubble(req.params.id);
      res
        .status(exists ? 409 : 404)
        .json({ ok: false, error: exists ? 'app bubble preserved' : 'app bubble not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  app.post('/api/capture-bubbles', (req, res) => {
    const body = req.body as {
      projectName?: string;
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      sourceId?: string;
      sourceName?: string;
      sourceKind?: string;
    };
    if (
      typeof body.projectName !== 'string' ||
      typeof body.x !== 'number' ||
      typeof body.y !== 'number' ||
      typeof body.width !== 'number' ||
      typeof body.height !== 'number' ||
      typeof body.sourceId !== 'string' ||
      typeof body.sourceName !== 'string' ||
      (body.sourceKind !== 'screen' && body.sourceKind !== 'window')
    ) {
      res.status(400).json({ ok: false, error: 'projectName, x, y, width, height, sourceId, sourceName, sourceKind required' });
      return;
    }
    const bubble = graphManager.createCaptureBubble({
      projectName: body.projectName,
      x: body.x,
      y: body.y,
      width: body.width,
      height: body.height,
      sourceId: body.sourceId,
      sourceName: body.sourceName,
      sourceKind: body.sourceKind,
    });
    if (!bubble) {
      res.status(500).json({ ok: false, error: 'no project instance registered' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: bubble });
  });

  /** PATCH /api/capture-bubbles/:id — 위치/크기/소스 부분 업데이트. */
  app.patch('/api/capture-bubbles/:id', (req, res) => {
    const id = req.params['id']!;
    const body = req.body as {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
      sourceId?: string;
      sourceName?: string;
      sourceKind?: 'screen' | 'window';
    };
    const updated = graphManager.updateCaptureBubble(id, body);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: updated });
  });

  /** DELETE /api/capture-bubbles/:id */
  app.delete('/api/capture-bubbles/:id', (req, res) => {
    const deleted = graphManager.deleteCaptureBubble(req.params['id']!);
    if (!deleted) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });
}
