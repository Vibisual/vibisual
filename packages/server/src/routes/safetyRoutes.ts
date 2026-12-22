/** 경로 잠금 · 감사 기록 · 컨텍스트 보험 · 교대(§5.22 · §5.26). */
import type { Express } from 'express';
import type { SessionRolloverStatus } from '@vibisual/shared';
import { capSetSize, SESSION_KEYED_MAP_MAX } from '@vibisual/shared';
import { READ_ONLY_HOOK_AGENT_ERROR } from '@vibisual/shared';
import { normalizeAuditBoundary } from '@vibisual/shared';
import { normalizePathLockTarget, PATH_LOCK_MAX_PER_PROJECT } from '@vibisual/shared';
import type { PathLockTarget } from '@vibisual/shared';
import type { AuditBoundaryConfig } from '@vibisual/shared';
import { LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { canSendCompactTo, isCompactPending, scheduleUserCompact, type CompactTables } from '../services/compactRequest.js';
import { resolveSnapshotTarget } from '../services/insuranceSnapshotTarget.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface SafetyRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'isReadOnlyHookAgentId'> {
  readonly refreshHookPolicy: () => void;
  readonly sessionRolloverStatusFor: (subAgentId: string) => SessionRolloverStatus | null;
  readonly compactTables: CompactTables;
  readonly pendingPreCompact: Set<string>;
}

export function registerSafetyRoutes(app: Express, {
  refreshHookPolicy, broadcastSnapshot, saveCheckpoint, isReadOnlyHookAgentId, sessionRolloverStatusFor, compactTables,
  pendingPreCompact,
}: SafetyRoutesDeps): void {
  /**
   * §5.3 #12-3 — POST /api/path-locks `{ projectName, lock?: PathLockTarget[], unlock?: string[] }` — 버블 우클릭 [잠그기]/[잠금 풀기].
   * 걸고 푸는 손은 사람뿐 — loopback 유입은 403(화이트리스트에도 없지만 두 겹으로 막는다, #12-1-B "항상"과 같은 규율).
   * `projectName` 은 표시명·원래 이름·경로 무엇이든 된다(클라는 표시명을 보낸다).
   */
  app.post('/api/path-locks', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'path-locks-not-allowed-from-loopback' });
        return;
      }
      const body = (req.body ?? {}) as { projectName?: unknown; lock?: unknown; unlock?: unknown };
      const projectName = typeof body.projectName === 'string' ? body.projectName.trim() : '';
      const rawLock = Array.isArray(body.lock) ? body.lock.slice(0, PATH_LOCK_MAX_PER_PROJECT) : [];
      const unlock = Array.isArray(body.unlock)
        ? body.unlock.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, PATH_LOCK_MAX_PER_PROJECT)
        : [];
      const lock: PathLockTarget[] = [];
      let invalid = 0;
      for (const raw of rawLock) {
        const target = normalizePathLockTarget(raw);
        if (target) lock.push(target);
        else invalid++;
      }
      if (!projectName || (lock.length === 0 && unlock.length === 0)) {
        res.status(400).json({ ok: false, error: 'invalid payload' });
        return;
      }
      const result = graphManager.updatePathLocks(projectName, lock, unlock);
      if (!result) {
        res.status(404).json({ ok: false, error: 'project not found' });
        return;
      }
      if (result.changed) {
        // §3.7 — 방송을 기다리지 않고 바로 알린다. 그 사이 빠른 길이 새 자물쇠를 비켜 가지 않게.
        refreshHookPolicy();
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, projectName: result.projectName, locks: result.locks, rejected: result.rejected + invalid });
    } catch (err) {
      logger.error('POST /api/path-locks failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.22 — GET /api/audit-log/:projectName
   * 그 프로젝트의 감사 원장 한 장(전선 스냅샷과 같은 모양). 스냅샷이 늦거나 끊긴 상황에서
   * 타임라인이 "없다"와 "못 물었다"를 구분할 수 있게 하는 조회 창구.
   */
  app.get('/api/audit-log/:projectName', (req, res) => {
    try {
      const projectName = decodeURIComponent(req.params['projectName'] ?? '');
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'projectName required' });
        return;
      }
      const log = graphManager.getAuditLog(projectName);
      res.json({ ok: true, log: log ?? null, boundary: graphManager.getAuditBoundary(projectName) });
    } catch (err) {
      logger.error('GET /api/audit-log failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  // §5.26 / §7.23 — 컨텍스트 보험 창구. 전부 사용자가 눌렀을 때만 돈다 — 자동 동작은 사본 뜨기·대조까지이고, 되돌리기·부활·압축 보내기는 이 여섯 라우트로만 일어난다(§5.26 (J)).

  /**
   * GET /api/insurance/:projectName — 그 프로젝트의 원장 전문 + 파생 두 축(감시·부활 후보).
   * 팝업(§7.23)이 열릴 때 한 번 부른다. 방송 스냅샷은 최근분만 싣고, 전문은 여기로 온다.
   */
  app.get('/api/insurance/:projectName', (req, res) => {
    try {
      const projectName = decodeURIComponent(req.params['projectName'] ?? '');
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'projectName required' });
        return;
      }
      const ledger = graphManager.getInsuranceLedger(projectName);
      res.json({ ok: true, ledger: ledger ?? null });
    } catch (err) {
      logger.error('GET /api/insurance failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * GET /api/insurance/:projectName/preimage/:id — 사본 한 건의 내용(§7.23 `[미리보기]`).
   * `text: null` 은 이진이거나 예산에 밀려 사라진 것 — 화면은 "미리볼 수 없다"고 적어야 한다(빈 문서는 사본이 비었다는 뜻으로 읽힌다).
   */
  app.get('/api/insurance/:projectName/preimage/:id', (req, res) => {
    try {
      const projectName = decodeURIComponent(req.params['projectName'] ?? '');
      const id = req.params['id'] ?? '';
      if (!projectName || !id) {
        res.status(400).json({ ok: false, error: 'projectName and id required' });
        return;
      }
      const found = graphManager.readInsuranceBlob(projectName, id);
      if (!found) {
        res.status(404).json({ ok: false, error: 'preimage not found' });
        return;
      }
      res.json({ ok: true, preimage: found.preimage, text: found.text });
    } catch (err) {
      logger.error('GET /api/insurance preimage failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * POST /api/insurance/restore-file — 사본으로 되돌린다(§7.23 `[다시 읽히기]`).
   * 되돌리기 직전 내용도 사본으로 뜬다(`undoId`) — 잘못 눌러도 한 번 더 되돌아갈 자리가 있어야 한다.
   */
  app.post('/api/insurance/restore-file', (req, res) => {
    try {
      const body = (req.body ?? {}) as { projectName?: unknown; id?: unknown };
      const projectName = typeof body.projectName === 'string' ? body.projectName.trim() : '';
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!projectName || !id) {
        res.status(400).json({ ok: false, error: 'projectName and id required' });
        return;
      }
      const out = graphManager.restoreInsuranceFile(projectName, id);
      if (!out.ok) {
        res.status(409).json({ ok: false, error: 'restore failed (blob gone or unwritable)' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, ...(out.undoId ? { undoId: out.undoId } : {}) });
    } catch (err) {
      logger.error('POST /api/insurance/restore-file failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * POST /api/insurance/resurrect — 죽은 세션 하나를 탭에 입힌다(§5.26 (G) 5단계).
   * `mode: 'resume'` 은 대화를 이어받고(다음 명령이 `--resume`), `'fresh'` 는 새 대화로 열고 첫 턴에 금고 브리핑 전량을 싣는다(`SubAgent.freshBriefFrom`)
   * — 큰 기록(`resumeRisky`)·사본만 남은 것(`mirroredOnly`)엔 이쪽이 맞다.
   */
  app.post('/api/insurance/resurrect', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; sessionId?: unknown; mode?: unknown; label?: unknown };
      const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
      const mode = body.mode === 'fresh' ? 'fresh' : 'resume';
      if (!agentId || !sessionId) {
        res.status(400).json({ ok: false, error: 'agentId and sessionId required' });
        return;
      }
      if (isReadOnlyHookAgentId(agentId)) {
        res.status(403).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
        return;
      }
      // 살아 있는 세션을 되살리면 한 대화를 두 탭이 민다 — 여기서 막는다(§5.26 (G)).
      if (graphManager.getAgentBySession(sessionId)) {
        res.status(409).json({ ok: false, error: 'session is alive' });
        return;
      }
      // 계보는 새 탭을 만들기 **전에** 푼다 — 이어받은 뒤엔 그 세션을 든 탭이 새 탭 자신이 된다.
      const ledgerProject = graphManager.getAgentProjectName(agentId);
      const priorLineage = ledgerProject ? graphManager.ledgerLineageForSession(ledgerProject, sessionId) : '';
      const sub = subAgentManager.create(agentId);
      const label = typeof body.label === 'string' ? body.label : '';
      const adopted = mode === 'resume'
        ? subAgentManager.adoptSession(sub.id, sessionId, label)
        : false;
      const freshBrief = mode === 'fresh'
        ? subAgentManager.markFreshResurrect(sub.id, sessionId, label)
        : false;
      /* §5.26 (G) — 이어받은 경우에만 확인을 건다. `fresh` 는 새 대화라 비교할 것이 없고(비어 있는 게 정상), `resume` 만 "성공한 얼굴로 빈 문맥"이 가능하다(#43696). */
      if (adopted) graphManager.armResumeCheck(sessionId);
      // §5.26 (K) ① — 되살린 탭은 끊긴 세션의 장부를 이어 쓴다(새 탭 id 로 새 장부를 열면 지시 원문이 끊긴다). 장부가 없던 세션이면 손대지 않는다.
      if ((adopted || freshBrief) && ledgerProject && priorLineage && graphManager.getSessionLedger(ledgerProject, priorLineage)) {
        subAgentManager.setLedgerLineage(sub.id, priorLineage);
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, subAgent: sub, mode, adopted, freshBrief });
    } catch (err) {
      logger.error('POST /api/insurance/resurrect failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * GET /api/insurance/:projectName/ledger/:lineageId — 세션 장부 한 계보(§5.26 (K)). 색인 + 접은 줄 전부(지운 줄 포함 — 화면이 되살리기를 그린다).
   * `lineageId` 자리에 CLI 세션 UUID 를 줘도 그 세션의 계보로 푼다(`lineage` 로 돌려준다).
   */
  app.get('/api/insurance/:projectName/ledger/:lineageId', (req, res) => {
    try {
      const projectName = req.params.projectName;
      const asked = req.params.lineageId;
      const direct = graphManager.getSessionLedger(projectName, asked);
      const lineage = direct ? asked : graphManager.ledgerLineageForSession(projectName, asked);
      const led = direct ?? graphManager.getSessionLedger(projectName, lineage);
      if (!led) {
        res.status(404).json({ ok: false, error: 'ledger not found', lineage });
        return;
      }
      // §7.23 ⑤ 숫자 줄의 "다음 압축 뒤 첫 턴에 실릴 몫" — 재주입과 같은 함수로 지어 길이만 준다(되찾기 안내 줄은 세지 않는다).
      const briefChars = graphManager.buildSessionLedgerBlock(projectName, lineage, {
        ...(led.index.agentId ? { agentId: led.index.agentId } : {}),
        ...(led.index.subAgentId ? { subAgentId: led.index.subAgentId } : {}),
        mode: 'compact',
      }).length;
      res.json({ ok: true, index: led.index, entries: led.entries, lineage, briefChars });
    } catch (err) {
      logger.error('GET /api/insurance/:projectName/ledger/:lineageId failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/insurance/ledger/edit — 사람이 장부를 고친다(추가·고침·지움·되살림·고정·풀기, §5.26 (K-a) ⓒ). */
  app.post('/api/insurance/ledger/edit', (req, res) => {
    try {
      const body = (req.body ?? {}) as { projectName?: unknown; lineageId?: unknown; op?: unknown; id?: unknown; kind?: unknown; text?: unknown; agentId?: unknown; subAgentId?: unknown };
      const projectName = typeof body.projectName === 'string' ? body.projectName.trim() : '';
      const lineageId = typeof body.lineageId === 'string' ? body.lineageId.trim() : '';
      const ops = ['add', 'edit', 'delete', 'restore', 'pin', 'unpin'] as const;
      const op = ops.find((o) => o === body.op);
      const kinds = ['directive', 'decision', 'prohibition'] as const;
      const kind = kinds.find((k) => k === body.kind);
      if (!projectName || !lineageId || !op) {
        res.status(400).json({ ok: false, error: 'projectName, lineageId and op required' });
        return;
      }
      const out = graphManager.editSessionLedger({
        projectName, lineageId, op, by: 'user',
        ...(typeof body.id === 'string' && body.id ? { id: body.id } : {}),
        ...(kind ? { kind } : {}),
        ...(typeof body.text === 'string' ? { text: body.text } : {}),
        // 첫 줄을 사람이 직접 적어 계보가 새로 서면 색인에 탭 좌표가 있어야 `이 에이전트` 눈금에 든다.
        ...(op === 'add' && typeof body.agentId === 'string' && body.agentId ? { agentId: body.agentId } : {}),
        ...(op === 'add' && typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
      });
      if (!out.ok) {
        const status = out.error === 'not-found' ? 404 : out.error === 'empty' ? 400 : out.error === 'forbidden' ? 403 : 503;
        res.status(status).json({ ok: false, error: out.error ?? 'unrecorded' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, id: out.id, ...(out.truncated ? { truncated: true } : {}) });
    } catch (err) {
      logger.error('POST /api/insurance/ledger/edit failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** GET /api/session-rollover/:subAgentId — 교대 상태 한 줄(§7.23 ⑤, 읽기 전용 · 화면 전용). */
  app.get('/api/session-rollover/:subAgentId', (req, res) => {
    try {
      const status = sessionRolloverStatusFor(req.params.subAgentId);
      if (!status) {
        res.status(404).json({ ok: false, error: 'sub-agent not found' });
        return;
      }
      res.json({ ok: true, status });
    } catch (err) {
      logger.error('GET /api/session-rollover/:subAgentId failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * POST /api/insurance/snapshot — 지금 이 세션의 사본을 손으로 뜬다(§7.23 `[지금 사본 뜨기]`).
   * `PreCompact` 를 기다리지 않고 마커를 만든다. `snapshot: true` 라 압축으로 세지 않는다(`CompactMarker.snapshot`).
   * `projectName` 은 끝난 세션용 힌트 — 그래프가 그 세션을 잊었어도 그 프로젝트 폴더에서 기록을 찾는다(경로는 서버가 짓는다).
   */
  app.post('/api/insurance/snapshot', (req, res) => {
    try {
      const body = (req.body ?? {}) as { sessionId?: unknown; subAgentId?: unknown; projectName?: unknown };
      const target = resolveSnapshotTarget({
        ...(typeof body.sessionId === 'string' ? { sessionId: body.sessionId } : {}),
        ...(typeof body.subAgentId === 'string' ? { subAgentId: body.subAgentId } : {}),
      }, {
        getSub: (id) => subAgentManager.getSub(id),
        findSubBySessionId: (sid) => subAgentManager.findSubBySessionId(sid),
        findSessionByAgentId: (agentId) => graphManager.findSessionByAgentId(agentId),
      });
      if (!target) {
        res.status(400).json({ ok: false, error: 'sessionId (or a subAgentId with one) required' });
        return;
      }
      const snapInput = {
        sessionId: target.graphSessionId,
        claudeSessionId: target.claudeSessionId,
        trigger: 'manual',
        snapshot: true,
        ...(target.subAgentId ? { subAgentId: target.subAgentId } : {}),
      };
      // 힌트는 그래프가 못 찾을 때만 — 살아 있는 세션은 자기 cwd 로 기록 경로가 정해진다(프로젝트 루트와 다를 수 있다).
      const hintCwd = typeof body.projectName === 'string' && body.projectName.trim()
        ? graphManager.getProjectByName(body.projectName.trim())?.path
        : undefined;
      const marker = graphManager.recordCompactMarker(snapInput)
        ?? (hintCwd ? graphManager.recordCompactMarker({ ...snapInput, cwd: hintCwd }) : null);
      if (!marker) {
        res.status(409).json({ ok: false, error: 'no transcript for this session' });
        return;
      }
      // 미러는 응답 뒤에 — 훅 경로와 같은 규율이다(사용자를 기다리게 하지 않는다).
      setImmediate(() => graphManager.mirrorCompactMarker(marker));
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, marker });
    } catch (err) {
      logger.error('POST /api/insurance/snapshot failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * POST /api/insurance/compact — 사용자가 직접 압축을 보낸다(§7.23 `[압축 보내기]`).
   * `/api/agent-compact` 와 같은 대기표를 쓴다(다음 명령 바로 앞에서 접어 일하던 것이 잘리지 않는다). `agentCanCompact` 관문은 없다 — 그건 에이전트가 스스로 부를 수 있는가의 스위치다.
   */
  app.post('/api/insurance/compact', (req, res) => {
    try {
      const body = (req.body ?? {}) as { subAgentId?: unknown };
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId.trim() : '';
      if (!subAgentId) {
        res.status(400).json({ ok: false, error: 'subAgentId required' });
        return;
      }
      const sub = subAgentManager.getSub(subAgentId);
      if (!sub) {
        res.status(404).json({ ok: false, error: 'unknown subAgentId' });
        return;
      }
      if (!canSendCompactTo(graphManager.findSnapshotAgent(sub.parentAgentId), graphManager.getAgentConfig(sub.parentAgentId))) {
        res.status(403).json({ ok: false, error: 'session cannot receive /compact' });
        return;
      }
      const scheduled = scheduleUserCompact(subAgentId, subAgentManager.isSubProcessingCommand(subAgentId), compactTables);
      capSetSize(pendingPreCompact, SESSION_KEYED_MAP_MAX);
      logger.info(`[turn-compact] requested by user sub=${subAgentId} ${scheduled} (§5.26 F)`);
      graphManager.refreshCompactWatch(Date.now(), (id) => isCompactPending(id, compactTables));
      broadcastSnapshot();
      res.json({ ok: true, scheduled });
    } catch (err) {
      logger.error('POST /api/insurance/compact failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.22 — POST /api/audit-boundary/:projectName
   * 경계 스위치(전체 + 위험 종류별) 갱신. **기록을 끄는 스위치는 없다** — 이 창구는
   * "실행 전에 물을지"만 정한다.
   */
  app.post('/api/audit-boundary/:projectName', (req, res) => {
    try {
      const projectName = decodeURIComponent(req.params['projectName'] ?? '');
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'projectName required' });
        return;
      }
      const body = (req.body ?? {}) as Partial<AuditBoundaryConfig>;
      const patch: Partial<AuditBoundaryConfig> = {};
      if (typeof body.escalateRisky === 'boolean') patch.escalateRisky = body.escalateRisky;
      if (body.kinds && typeof body.kinds === 'object') {
        // 외부에서 온 값이므로 종류·불리언을 한 번 걸러 넣는다.
        // 여기서 쓰는 것은 `.kinds` 뿐이다 — 전체 스위치는 위에서 따로 받으므로 넣지 않는다
        // (기본값을 이 자리에 적어 두면 §5.22 기본이 바뀔 때 조용히 어긋난다).
        patch.kinds = normalizeAuditBoundary({ kinds: body.kinds }).kinds;
        for (const [k, v] of Object.entries(body.kinds)) {
          if (typeof v !== 'boolean') delete (patch.kinds as Record<string, unknown>)[k];
        }
      }
      const boundary = graphManager.setAuditBoundary(projectName, patch);
      if (!boundary) {
        res.status(404).json({ ok: false, error: 'project not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, boundary });
    } catch (err) {
      logger.error('POST /api/audit-boundary failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });
}
