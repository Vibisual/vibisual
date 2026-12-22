/** 명령줄 터미널 상태와 세션 메모 · 스케치 · 색(§5.3 #28 · §5.5 #17-36). */
import type { Express } from 'express';
import { registerCanvasMemoRoutes } from '../services/canvasMemoRoutes.js';
import { sanitizeCmdPaneTree, sanitizeSessionMemos, repairMemoGroups, sanitizeSessionSketches, sanitizeSessionTints } from '@vibisual/shared';
import { readCmdTerminal, sendCmdTerminal, waitCmdTerminal } from '../services/cmdTerminalController.js';
import { graphManager } from '../services/projectGraphManager.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { parseCmdTerminalSignal, type CmdSignalOutcome } from '../services/cmdTerminalArbitration.js';
import { logger } from '../logger.js';
import { isCmdTermId } from '../services/cmdTermId.js';
import type { RouteContext } from './routeContext.js';

interface CmdTerminalRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'> {
  readonly notifyCmdSignal: (termId: string, options: CmdSignalOutcome) => void;
}

export function registerCmdTerminalRoutes(app: Express, { broadcastSnapshot, notifyCmdSignal, saveCheckpoint }: CmdTerminalRoutesDeps): void {
  /**
   * §4 (CMD 터미널 업그레이드 ①) — POST /api/cmd-terminal-state — 임베디드 터미널 뷰가 감지한 상태(`working|idle|blocked`)를 올린다.
   * 판정·쓰기·전파는 서버가 한다(§3.1) — 클라는 바이트 흐름만 보고 신호를 보낸다. 훅이 없는 CLI(codex·gemini 등)도 이 경로로 상태가 보인다(⑧ 과 맞물린다).
   */
  app.post('/api/cmd-terminal-state', (req, res) => {
    try {
      const signal = parseCmdTerminalSignal(req.body);
      if ('error' in signal) {
        res.status(400).json({ ok: false, error: signal.error });
        return;
      }
      const outcome = subAgentManager.applyCmdTerminalSignalDetailed(signal);
      const sub = outcome.changed ? subAgentManager.findSubByTermId(signal.termId) : undefined;
      if (sub) {
        // §4 (CMD 2차 ⑪(B)) — 훅 없는 CLI 는 세션 상태가 곧 버블 상태고, 끊긴 턴은 훅이 말해 주지 않는다. 다음 스윕(10초)까지 미루지 않는다.
        graphManager.recomputeCustomAgentStatus(sub.parentAgentId);
        broadcastSnapshot();
        notifyCmdSignal(signal.termId, outcome);
      }
      res.json({ ok: true, changed: outcome.changed });
    } catch (err) {
      logger.error('POST /api/cmd-terminal-state failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** §4 (CMD 2차 ⑪(C)) — POST /api/cmd-attention-seen — 사용자가 그 세션 탭을 봤다. 읽지 않은 주의는 서버가 지운다(§3.1). */
  app.post('/api/cmd-attention-seen', (req, res) => {
    try {
      const termId = (req.body as { termId?: unknown } | undefined)?.termId;
      if (typeof termId !== 'string' || !termId) {
        res.status(400).json({ ok: false, error: 'termId required' });
        return;
      }
      const cleared = subAgentManager.clearCmdAttention(termId);
      if (cleared) broadcastSnapshot();
      res.json({ ok: true, cleared });
    } catch (err) {
      logger.error('POST /api/cmd-attention-seen failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §4 (CMD 터미널 업그레이드 ⑤) — PUT /api/cmd-pane-tree
   * 세션 탭의 pane 분할 트리를 저장한다. 그 탭의 표시 상태라 체크포인트에 그대로 실린다.
   * 신뢰할 수 없는 입력이므로 `sanitizeCmdPaneTree` 로 걸러 넣는다(개수·비율·중복 id 상한).
   */
  app.put('/api/cmd-pane-tree', (req, res) => {
    try {
      const body = (req.body ?? {}) as { subAgentId?: unknown; tree?: unknown };
      if (typeof body.subAgentId !== 'string' || !body.subAgentId) {
        res.status(400).json({ ok: false, error: 'subAgentId required' });
        return;
      }
      const tree = body.tree == null ? null : sanitizeCmdPaneTree(body.tree);
      const changed = subAgentManager.setCmdPaneTree(body.subAgentId, tree);
      if (changed) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, changed, tree });
    } catch (err) {
      logger.error('PUT /api/cmd-pane-tree failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.5 #17-36 — PUT /api/session-memos — 그 화면(세션 탭 또는 메인 탭)의 스티키 메모 목록 전량을 저장한다(부분 갱신 ❌ — 한 필드만 보내면 나머지가 빈 값으로 강등된다).
   * `subAgentId` 가 오면 그 세션의 소지품(`SubAgent.memos`, 세션과 함께 사라짐), 없으면 메인 탭 → `ProjectGraph.agentMemos`.
   * 신뢰할 수 없는 입력이라 `sanitizeSessionMemos` 로 거른다(장수·크기·색·좌표 상한).
   */
  registerCanvasMemoRoutes(app, () => { broadcastSnapshot(); saveCheckpoint(); });

  app.put('/api/session-memos', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; subAgentId?: unknown; memos?: unknown };
      const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
      const subAgentId = typeof body.subAgentId === 'string' && body.subAgentId.trim()
        ? body.subAgentId.trim()
        : null;
      if (!agentId && !subAgentId) {
        res.status(400).json({ ok: false, error: 'agentId or subAgentId required' });
        return;
      }
      const project = graphManager.getAgentProjectName(agentId);
      const canvasIds = new Set([...(project ? graphManager.getCanvasMemos(project) : []).map((m) => m.id),
        ...(project ? graphManager.getDeletedCanvasMemoIds(project) : [])]);
      const memos = repairMemoGroups(sanitizeSessionMemos(body.memos).filter((m) => !m.canvas && !canvasIds.has(m.id)));
      let changed = false;
      if (subAgentId) {
        if (!subAgentManager.getSub(subAgentId) || subAgentManager.getSub(subAgentId)?.parentAgentId !== agentId) {
          res.status(404).json({ ok: false, error: 'session not found' });
          return;
        }
        changed = subAgentManager.setSessionMemos(subAgentId, memos);
      } else {
        if (!graphManager.setAgentMemos(agentId, memos)) {
          // false 는 "안 바뀜"이거나 "그런 에이전트 없음" 둘 다 — 화면은 어느 쪽이든 낙관 표시를
          //   들고 있으므로 200 으로 돌려주고 changed=false 만 알린다(사용자 글을 잃지 않는다).
          res.json({ ok: true, changed: false, memos });
          return;
        }
        changed = true;
      }
      if (changed) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, changed, memos });
    } catch (err) {
      logger.error('PUT /api/session-memos failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.5 #17-53 — PUT /api/session-sketches — 그 세션 탭의 그림 목록 전량을 저장한다(부분 갱신 ❌ — 메모와 같은 규약).
   * 그림은 세션의 소지품이라 `subAgentId` 가 반드시 있어야 한다. 정화본(`sanitizeSessionSketches`)을 돌려준다 — 화면은 그 값과 같아질 때 낙관 표시를 놓는다.
   */
  app.put('/api/session-sketches', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; subAgentId?: unknown; strokes?: unknown };
      const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId.trim() : '';
      if (!agentId || !subAgentId) {
        res.status(400).json({ ok: false, error: 'agentId and subAgentId required' });
        return;
      }
      if (subAgentManager.getSub(subAgentId)?.parentAgentId !== agentId) {
        res.status(404).json({ ok: false, error: 'session not found' });
        return;
      }
      const strokes = sanitizeSessionSketches(body.strokes);
      const changed = subAgentManager.setSessionSketches(subAgentId, strokes);
      if (changed) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, changed, strokes });
    } catch (err) {
      logger.error('PUT /api/session-sketches failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.5 #17-54 — PUT /api/session-tints — 그 세션 탭의 글자 칠 목록 전량을 저장한다(그림과 같은 규약). 정화본을 돌려준다.
   */
  app.put('/api/session-tints', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; subAgentId?: unknown; tints?: unknown };
      const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId.trim() : '';
      if (!agentId || !subAgentId) {
        res.status(400).json({ ok: false, error: 'agentId and subAgentId required' });
        return;
      }
      if (subAgentManager.getSub(subAgentId)?.parentAgentId !== agentId) {
        res.status(404).json({ ok: false, error: 'session not found' });
        return;
      }
      const tints = sanitizeSessionTints(body.tints);
      const changed = subAgentManager.setSessionTints(subAgentId, tints);
      if (changed) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, changed, tints });
    } catch (err) {
      logger.error('PUT /api/session-tints failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §4 (CMD 터미널 업그레이드 ⑥) — POST /api/cmd/send — 에이전트가 CMD 터미널에 prefill 한다.
   * **개행·Enter 는 절대 넣지 않는다**(`sendCmdTerminal` 이 걷어 낸다) — 사람이 Enter 를 치는 것이 §4 의 Anthropic ToS 합법선이다(herdr 의 `agent prompt --wait` 는 따라가지 않는다).
   */
  app.post('/api/cmd/send', (req, res) => {
    try {
      const body = (req.body ?? {}) as { termId?: unknown; text?: unknown };
      if (typeof body.termId !== 'string' || !isCmdTermId(body.termId)) {
        res.status(400).json({ ok: false, error: 'valid termId required' });
        return;
      }
      if (typeof body.text !== 'string' || !body.text) {
        res.status(400).json({ ok: false, error: 'text required' });
        return;
      }
      const out = sendCmdTerminal(body.termId, body.text);
      if (!out.ok) {
        res.status(404).json({ ok: false, error: out.error });
        return;
      }
      res.json({ ok: true, note: 'prefilled (no newline sent — the human presses Enter)' });
    } catch (err) {
      logger.error('POST /api/cmd/send failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** §4 (⑥) — GET /api/cmd/read?termId=…&lines=N — 그 터미널 최근 출력(ANSI 제거 평문). */
  app.get('/api/cmd/read', (req, res) => {
    try {
      const termId = typeof req.query['termId'] === 'string' ? req.query['termId'] : '';
      if (!isCmdTermId(termId)) {
        res.status(400).json({ ok: false, error: 'valid termId required' });
        return;
      }
      const lines = Number(req.query['lines'] ?? 200);
      const text = readCmdTerminal(termId, Number.isFinite(lines) ? lines : 200);
      if (text == null) {
        res.status(404).json({ ok: false, error: `no such terminal: ${termId}` });
        return;
      }
      res.json({ ok: true, termId, text });
    } catch (err) {
      logger.error('GET /api/cmd/read failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** §4 (⑥) — POST /api/cmd/wait — 출력에 문자열/정규식이 뜰 때까지 대기(상한 `CMD_WAIT_MAX_MS`). */
  app.post('/api/cmd/wait', (req, res) => {
    void (async () => {
      try {
        const body = (req.body ?? {}) as { termId?: unknown; match?: unknown; regex?: unknown; timeoutMs?: unknown };
        if (typeof body.termId !== 'string' || !isCmdTermId(body.termId)) {
          res.status(400).json({ ok: false, error: 'valid termId required' });
          return;
        }
        const out = await waitCmdTerminal(body.termId, {
          ...(typeof body.match === 'string' ? { match: body.match } : {}),
          ...(typeof body.regex === 'string' ? { regex: body.regex } : {}),
          ...(typeof body.timeoutMs === 'number' ? { timeoutMs: body.timeoutMs } : {}),
        });
        if (!out.ok) {
          res.status(400).json({ ok: false, error: out.error });
          return;
        }
        res.json(out);
      } catch (err) {
        logger.error('POST /api/cmd/wait failed', err);
        res.status(500).json({ ok: false, error: 'internal error' });
      }
    })();
  });

  /**
   * §7.11 — POST /api/agent-iframe — 커스텀/스폰 에이전트가 띄운 로컬 서버 URL 신고(loopback curl, 토큰 인증). 서버가 그 세션에 iframe 위성을 직접 만든다(정규식 추측 없이 결정론적).
   * isPortAlive 로 확인된 뒤에만 만든다(reportIframeFromAgent 가 boot race 재시도). 위성 키가 (세션,포트)라 같은 포트 재신고·감지 폴백과 하나로 합쳐진다.
   */
  app.post('/api/agent-iframe', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; url?: unknown };
      if (typeof body.agentId !== 'string' || !body.agentId) {
        res.status(400).json({ ok: false, error: 'agentId required' });
        return;
      }
      if (typeof body.url !== 'string' || !body.url.trim()) {
        res.status(400).json({ ok: false, error: 'url required' });
        return;
      }
      const ok = graphManager.reportAgentIframe(body.agentId, body.url.trim());
      if (!ok) {
        res.status(404).json({ ok: false, error: 'agent not found or invalid url' });
        return;
      }
      // 위성은 isPortAlive 확인 후 async 로 생기며, 그 시점 onSnapshotChange 가 broadcast 를 다시 친다.
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/agent-iframe failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });
}
