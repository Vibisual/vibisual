/** 도구 하나를 허락할지 정하는 창구(§5.3 #12). */
import type { Express } from 'express';
import express from 'express';
import type { AgentConfig, PermissionDecision } from '@vibisual/shared';
import { permissionBroker } from '../services/permissionBroker.js';
import { permissionSessionGrants } from '../services/permissionSessionGrants.js';
import { isToolDisallowed, gatePermissionMode, PERMISSION_CHOICES, foldPermissionChoice, applyToolListAlways, permissionDecisionSource, codexToolGroup } from '@vibisual/shared';
import type { PermissionChoice, PermissionRequest } from '@vibisual/shared';
import { shouldEscalateRisk } from '@vibisual/shared';
import { classifyToolRiskOnHost } from '../services/auditLog.js';
import { CodexApprovalMemory, codexApprovalKey, planCodexPermission, type CodexPermissionHookEvent } from '../services/codexPermissionPolicy.js';
import { findToolLockHitsOnHost, lockDenyReason, lockHitsForCard, unmanagedLockAnswer } from '../services/pathLockGate.js';
import type { PathLockHit } from '@vibisual/shared';
import type { AuditDecisionSource } from '@vibisual/shared';
import { BUBBLE_COLORS, READ_TOOLS, shouldAskForTool, LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { specWriteGate } from '../services/pluginHost.js';
import { resolveAppAgentLink } from '../services/appHost.js';
import { AppLinkGate } from '../services/appLinkGate.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import { mountCodexProgressRoute } from '../services/codexProgress.js';
import { decideCodexTool } from '@vibisual/shared';
import type { RouteContext } from './routeContext.js';

interface PermissionRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'> {
  readonly agentConfigForTurn: (agentId: string, subAgentId: unknown) => AgentConfig | undefined;
}

export function registerPermissionRoutes(app: Express, { agentConfigForTurn, broadcastSnapshot, saveCheckpoint }: PermissionRoutesDeps) {
  /**
   * §5.3 #12-1 — POST /api/permission-check
   * PreToolUse 훅이 동기 호출. 그 세션/subagent 가 우리 관할 + ask 모드면 broker 에 큐잉하고 사용자의 답을 기다려 `{decision:'allow'|'deny'}` 반환. 그 외는 즉시 allow.
   */
  /**
   * §5.3 #12-1-B — 카드를 기다리는 요청 연결이 **답을 받기 전에** 닫히면 울리는 신호.
   * `req` 의 `close` 는 본문을 다 읽은 순간에도 오므로 `res` 의 `close` 에서 `writableEnded` 로 가른다.
   */
  function callerGoneSignal(res: express.Response): AbortSignal {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    return controller.signal;
  }

  // Codex named-tool gate. Kept separate from sandbox/audit approval: allowing a
  // tool here never grants sandbox access or skips the other permission hooks.
  mountCodexProgressRoute(app, (notice) => subAgentManager.noteCodexProgress(notice));

  app.post('/api/codex-tool-check', async (req, res) => {
    try {
      const body = req.body ?? {};
      const agentId = typeof body.parentAgentId === 'string' ? body.parentAgentId : '';
      const node = graphManager.findSnapshotAgent(agentId);
      // §5.3 #10-4 — 지휘 턴이면 그 턴의 덮어쓴 설정(`codexTools.edit = 'deny'`)으로 판정한다.
      const config = agentConfigForTurn(agentId, body.subAgentId);
      if (!node?.customCreated || config?.provider?.kind !== 'codex-cli' || typeof body.toolName !== 'string') {
        res.json({ decision: 'deny', reason: 'not-managed' }); return;
      }
      const projectName = graphManager.getAgentProjectName(agentId) ?? '';
      const toolInput = body.toolInput && typeof body.toolInput === 'object' ? body.toolInput : {};
      const auditEntryId = graphManager.recordAuditCall({
        projectName, agentId, agentLabel: node.label ?? agentId,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
        subAgentId: typeof body.subAgentId === 'string' ? body.subAgentId : undefined,
        toolName: body.toolName, toolInput,
        roots: graphManager.getAuditRoots(projectName, typeof body.cwd === 'string' ? body.cwd : null),
        awaitHookEvent: true,
      });
      const note = (decision: 'allow' | 'deny', source: AuditDecisionSource, reason: string) => {
        if (auditEntryId) graphManager.recordAuditDecision(projectName, auditEntryId, decision, source, reason);
      };
      const decision = decideCodexTool(config.provider.codexTools, body.toolName);
      if (decision !== 'ask') {
        if (decision === 'deny') note('deny', 'policy', 'tool-policy');
        res.json({ decision, reason: 'tool-policy' }); return;
      }
      if (config.permissionMode === 'dontAsk') {
        note('deny', 'policy', 'dont-ask');
        res.json({ decision: 'deny', reason: 'dont-ask' }); return;
      }
      // §5.3 #12-1-B — 이 호출을 묻는 칸이 곧 "항상"이 적히는 칸이다(`provider.codexTools[묶음]`).
      const toolGroup = codexToolGroup(body.toolName);
      const signal = callerGoneSignal(res);
      graphManager.setPermissionWaiting(agentId, true);
      broadcastSnapshot();
      try {
        const result = await permissionBroker.request({
          agentId, agentLabel: node.label ?? agentId, agentColor: config.color ?? BUBBLE_COLORS.agent,
          projectName, toolName: body.toolName,
          toolInput,
          subAgentId: typeof body.subAgentId === 'string' ? body.subAgentId : undefined,
          askedByTool: true,
          ...(toolGroup ? { alwaysAllow: 'codex-tools', alwaysReject: 'codex-tools', codexToolGroup: toolGroup } : {}),
          ...(auditEntryId ? { auditEntryId } : {}),
        }, config.permissionTimeoutPolicy === 'allow' ? 'allow' : 'deny', { signal });
        note(result.decision, permissionDecisionSource(result), result.reason ?? 'user');
        if (!res.writableEnded) res.json({ decision: result.decision, reason: result.reason ?? 'user' });
      } finally {
        graphManager.setPermissionWaiting(agentId, false);
        broadcastSnapshot();
      }
    } catch (error) {
      logger.error('POST /api/codex-tool-check failed', error);
      res.status(500).json({ decision: 'deny', reason: 'internal-error' });
    }
  });

  // §5.25 (H) — 코덱스 재시도·승인 요청이 앞 카드의 답을 잇는 짧은 기억(2분). 서버 수명 동안 한 벌.
  const codexApprovalMemory = new CodexApprovalMemory();
  // §5.4 #36 (C) — 앱 노드에 이어진 세션을 그 앱 안에 묶는 판정기. 훅·코덱스·로컬 창구가 한 벌을 쓴다.
  const appLinkGate = new AppLinkGate({
    linkedNodes: (agentId) => graphManager.getLinkedAppBubbles(agentId),
    commandScope: (agentId, subAgentId) => graphManager.getExecutingAppScope(agentId, subAgentId),
    resolveLink: resolveAppAgentLink,
    bindRef: (nodeId, ref) => {
      const bound = graphManager.setAppBubbleRef(nodeId, ref);
      if (bound) { broadcastSnapshot(); saveCheckpoint(); }
      return bound;
    },
    warn: (message) => logger.warn(message),
  });
  app.post('/api/permission-check', async (req, res) => {
    try {
      interface Body {
        sessionId?: string;
        /** env VIBISUAL_SUBAGENT_ID */
        subAgentId?: string;
        /** env VIBISUAL_PARENT_AGENT_ID — 설정의 owner */
        parentAgentId?: string;
        toolName?: string;
        toolInput?: Record<string, unknown>;
        cwd?: string;
        /** §5.25 (H) — `codex-edges.mjs permission` 이 보낸 요청이면 'codex'. 없으면 클로드 훅(handler.mjs). */
        engine?: string;
        /** §5.25 (H) — 코덱스 훅 이벤트(`PreToolUse` | `PermissionRequest`). */
        hookEvent?: string;
        /** §5.25 (H) — 코덱스 PreToolUse 의 `tool_use_id`. 원장 줄을 훅 추적 이벤트와 잇는다. */
        toolUseId?: string;
        /**
         * §5.3 #12-3 — 훅 페이로드의 `turn_id`. **코덱스 훅에만 있는 필드**라, 전역 코덱스 훅(§5.25 (I))이
         * `handler.mjs` 로 보낸 문의를 가른다 — 코덱스는 `ask` 를 지원하지 않아 거부로 답해야 한다.
         */
        turnId?: string;
        /** §4 (2-a) ⑥ — 훅 입력 `permission_mode`(CLI 의 실제 모드). auto 를 못 쓰는 세션은 'default'. 옛 훅은 보내지 않는다. */
        cliPermissionMode?: string;

      }
      const body = (req.body ?? {}) as Body;

      const toolName = typeof body.toolName === 'string' ? body.toolName : '';
      const toolInput = (body.toolInput ?? {}) as Record<string, unknown>;
      /*
       * §5.3 #12-3 — 이 호출이 닿는 자물쇠. 열려 있는 **모든** 프로젝트의 자물쇠를 본다(경로는 프로젝트를
       * 가리지 않는다). 아래 갈래 중 필요한 곳에서 한 번만 잰다.
       */
      let lockHitsMemo: PathLockHit[] | null = null;
      const lockHits = (): PathLockHit[] => {
        if (lockHitsMemo === null) {
          lockHitsMemo = findToolLockHitsOnHost(toolName, toolInput, body.cwd ?? null, graphManager.getAllPathLocks());
        }
        return lockHitsMemo;
      };
      // §5.25 (H) — 코덱스 권한 훅의 이벤트. 샌드박스 밖 실행을 묻는 `PermissionRequest` 에 "관할 밖이니
      //   통과"를 답하면 사람 없이 샌드박스가 풀린다 — 그 이벤트의 관할 밖 답은 거부다(문구는 훅이 고른다).
      const codexEvent: CodexPermissionHookEvent | null = body.engine !== 'codex' ? null
        : body.hookEvent === 'PreToolUse' || body.hookEvent === 'PermissionRequest' ? body.hookEvent : null;
      if (body.engine === 'codex' && !codexEvent) {
        res.status(400).json({ ok: false, decision: 'deny', reason: 'invalid-hook-event' });
        return;
      }
      const passUnmanaged = (reason: string): void => {
        if (codexEvent === 'PermissionRequest') {
          res.json({ ok: true, decision: 'deny', reason: 'not-managed' });
          return;
        }

        /*
         * §5.3 #12-3 — 관할 밖 세션(사용자 에디터·터미널의 훅 세션, 우리 CMD 터미널)도 자물쇠는 지난다. 우리 팝업은 띄우지 않는다(#12-1 "훅 버블은 막지 않는다"의 예외는 자물쇠뿐).
         * 그 엔진 자신의 강제 허락 장치로 돌려준다: 클로드는 `ask`(CLI 승인 창 — bypass 에서도 뜬다), 코덱스는 `ask` 를 읽기만 하고 실행하므로 거부 + 사유.
         */
        const lockAnswer = unmanagedLockAnswer(lockHits(), { engine: body.engine, turnId: body.turnId });
        if (lockAnswer) {
          res.json(lockAnswer);
          return;
        }
        res.json({ ok: true, decision: 'allow', reason });
      };

      // 1) 관할 에이전트 resolve — parentAgentId 우선, 그 다음 sessionId 역방향.
      let agentId: string | null = body.parentAgentId ?? null;
      if (!agentId && typeof body.sessionId === 'string') {
        agentId = graphManager.findAgentIdBySession(body.sessionId);
      }
      if (!agentId) {
        // Vibisual 관할이 아님 — 즉시 통과
        passUnmanaged('not-managed');
        return;
      }

      // §5.3 #12-1 — 권한 승인 팝업은 커스텀 에이전트 전용. 훅으로 생긴 버블(사용자의 Claude Code 세션 시각화)은 view-only — 승인 모달을 띄우지 않는다(그 세션의 도구 호출을 막으면 안 된다).
      const agentNode = graphManager.findSnapshotAgent(agentId);
      if (!agentNode || !agentNode.customCreated) {
        passUnmanaged('view-only-agent');
        return;
      }

      // §5.3 #10-4 — 지휘 턴이면 그 턴의 덮어쓴 설정(도구·권한)으로 판정한다. 저장된 설정으로 재면
      //   지휘자의 curl 이 저장된 권한 모드의 승인 카드에 걸려 턴이 멈춘다.
      const config = agentConfigForTurn(agentId, body.subAgentId);
      if (!config) {
        // 설정 없음 — 막을 근거 없음, 통과
        passUnmanaged('no-config');
        return;
      }

      /*
       * §5.4 #36 (C) — 앱 노드에 이었으면 입력 경로·권한 모드와 무관하게 그 앱을 쓰게 한다. 코덱스 승인 요청은 앞 PreToolUse 가 이미 봤고,
       * 전역 코덱스 훅은 앱 훅이 따로 온다. 안내 한 줄은 허용 답에만 얹는다(반환 지점이 많아 응답 한 곳에서).
       */
      const appLinkSkipped = codexEvent === 'PermissionRequest' || (!codexEvent && config.provider?.kind === 'codex-cli');
      const appLink = appLinkSkipped ? {} : await appLinkGate.check({
        agentId,
        subAgentId: typeof body.subAgentId === 'string' && body.subAgentId ? body.subAgentId : undefined,
        toolName,
        toolInput,
        cwd: body.cwd ?? null,
      });
      if (appLink.additionalContext && !codexEvent) {
        const additionalContext = appLink.additionalContext;
        const sendJson = res.json.bind(res);
        res.json = ((payload: unknown) => sendJson(
          (payload as { decision?: unknown } | null)?.decision === 'allow' ? { ...(payload as object), additionalContext } : payload,
        )) as typeof res.json;
      }

      /*
       * §5.25 (H) — 코덱스 버블의 권한 모드·감사 경계.
       * 주인은 앱이 턴마다 싣는 권한 훅(`codex-edges.mjs permission`)이다. 전역 코덱스 훅(§5.25 (I), `handler.mjs`)도 여기 오므로 그쪽은 비켜 선다 — 안 비키면 승인 카드가 두 장 뜬다(`codex-app-hook` 은 handler.mjs 가 개입하지 않는 통과 사유).
       * 판정은 `planCodexPermission` 한 곳. 모드는 코덱스 샌드박스·승인 정책이 집행하고, 카드는 샌드박스 밖을 물을 때(PermissionRequest)만 뜬다.
       * 감사 경계는 모드와 따로 실행 전(PreToolUse) 위험 호출을 붙잡는다. 카드·60초 정책·원장은 클로드 경로와 같다.
       */
      if (!codexEvent && config.provider?.kind === 'codex-cli') {
        res.json({ ok: true, decision: 'allow', reason: 'codex-app-hook' });
        return;
      }
      if (codexEvent) {
        const codexSessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
        const codexSubAgentId = typeof body.subAgentId === 'string' && body.subAgentId ? body.subAgentId : undefined;
        /*
         * §5.25 (F) — 적용이 허락된 `apply_patch` 만 그 sub 의 장부에 적는다(거부된 패치는 남기지 않는다). 코덱스는 이 답을 받은 뒤 패치를 적용하므로 적기가 늘 `file_change` 완료보다 앞선다.
         * 패치 도구가 아니면 장부가 버린다.
         */
        const noteAllowedPatch = (): void => {
          if (codexEvent !== 'PreToolUse' || !codexSubAgentId) return;
          subAgentManager.noteCodexPatch(codexSubAgentId, {
            cwd: body.cwd ?? '',
            toolName,
            toolInput,
            ...(typeof body.toolUseId === 'string' && body.toolUseId ? { toolUseId: body.toolUseId } : {}),
          });
        };
        const codexProject = graphManager.getAgentProjectName(agentId) ?? '';
        const codexRoots = graphManager.getAuditRoots(codexProject, body.cwd ?? null);
        const codexRisk = classifyToolRiskOnHost(toolName, toolInput, codexRoots);
        const codexEscalate = codexRisk.length > 0
          && shouldEscalateRisk(graphManager.getAuditBoundary(codexProject), codexRisk);
        const approvalKey = codexApprovalKey(agentId, codexSessionId, toolName, toolInput);

        // §5.3 #12-3 — 실행 전(PreToolUse)에만 잰다. 승인 요청은 같은 호출의 뒷단이라 앞에서 이미 물었다.
        const codexLockHits = codexEvent === 'PreToolUse' ? lockHits() : [];
        const plan = planCodexPermission({
          event: codexEvent,
          permissionMode: config.permissionMode,
          escalate: codexEscalate,
          locked: codexLockHits.length > 0,
          consumeApproval: () => codexApprovalMemory.consume(approvalKey, codexEvent),
        });
        // 한 호출은 원장 한 줄 — 승인 요청(`tool_use_id` 없음)과 허용된 재시도는 앞 PreToolUse 가 적은 줄을 잇는다.
        const reusedEntry = codexEvent === 'PermissionRequest' || (plan.kind === 'allow' && plan.reason === 'approved')
          ? codexApprovalMemory.entryFor(approvalKey)
          : undefined;
        const codexEntryId = reusedEntry ?? graphManager.recordAuditCall({
          projectName: codexProject,
          sessionId: codexSessionId,
          agentId,
          ...(codexSubAgentId ? { subAgentId: codexSubAgentId } : {}),
          ...(agentNode.label ? { agentLabel: agentNode.label } : {}),
          ...(config.color ? { agentColor: config.color } : {}),
          toolName,
          toolInput,
          ...(typeof body.toolUseId === 'string' && body.toolUseId ? { toolUseId: body.toolUseId } : {}),
          roots: codexRoots,
        });
        if (codexEntryId && !reusedEntry) codexApprovalMemory.rememberEntry(approvalKey, codexEntryId);
        const noteCodexDecision = (decision: 'allow' | 'deny', source: AuditDecisionSource, reason?: string): void => {
          if (codexEntryId) graphManager.recordAuditDecision(codexProject, codexEntryId, decision, source, reason);
        };
        if (appLink.deny) {
          noteCodexDecision('deny', 'policy', 'app-link');
          res.json({ ok: true, decision: 'deny', reason: 'app-link', message: appLink.deny });
          return;
        }
        if (plan.kind === 'allow') {
          if ('policy' in plan && plan.policy) noteCodexDecision('allow', 'policy', plan.policy);
          noteAllowedPatch();
          res.json({ ok: true, decision: 'allow', reason: plan.reason });
          return;
        }
        if (plan.kind === 'deny') {
          noteCodexDecision('deny', 'policy', plan.reason);
          res.json({
            ok: true, decision: 'deny', reason: plan.reason, mode: config.permissionMode || 'default',
            // §5.3 #12-3 — 묻지 않는 모드의 자물쇠 거부는 문구를 서버가 짓는다(어느 경로가 잠겼는지 말해야 한다).
            ...(plan.reason === 'locked' ? { message: lockDenyReason(codexLockHits, 'dont-ask') } : {}),
          });
          return;
        }
        const codexSignal = callerGoneSignal(res);
        // §5.3 #12-3 — 자물쇠가 세운 카드: 무응답은 언제나 거부, "항상"은 잠금 풀기뿐이다.
        const codexLockCard = codexLockHits.length > 0;
        graphManager.setPermissionWaiting(agentId, true);
        if (codexEvent === 'PreToolUse' && codexEscalate && codexEntryId) graphManager.markAuditEscalated(codexProject, codexEntryId);
        broadcastSnapshot();
        let codexDecision;
        try {
          codexDecision = await permissionBroker.request({
            agentId,
            subAgentId: codexSubAgentId,
            agentLabel: agentNode.label ?? agentId,
            agentColor: config.color ?? BUBBLE_COLORS.agent,
            projectName: codexProject,
            toolName,
            toolInput,
            ...(codexRisk.length > 0 ? { risk: codexRisk } : {}),
            // PreToolUse 에서 경계가 붙잡은 호출이면 그렇다고 적는다. 승인 요청은 모드가 원래 묻는 자리다.
            ...(codexEvent === 'PreToolUse' && codexEscalate ? { escalated: true } : {}),
            ...(codexLockCard ? { lockHits: lockHitsForCard(codexLockHits), alwaysAllow: 'unlock' as const } : {}),
            ...(codexEntryId ? { auditEntryId: codexEntryId } : {}),
          }, codexLockCard || config.permissionTimeoutPolicy === 'deny' ? 'deny' : 'allow', { signal: codexSignal });
        } finally {
          graphManager.setPermissionWaiting(agentId, false);
          broadcastSnapshot();
        }
        noteCodexDecision(codexDecision.decision, permissionDecisionSource(codexDecision), codexDecision.reason);
        if (codexEvent === 'PreToolUse' && codexDecision.decision === 'allow') codexApprovalMemory.grant(approvalKey);
        if (codexDecision.decision === 'allow') noteAllowedPatch();
        if (!res.writableEnded) res.json({ ok: true, decision: codexDecision.decision, reason: codexDecision.reason });
        return;
      }

      /*
       * §5.22 — 권한·감사 경계.
       * 원장 줄은 모드 단축보다 먼저 적는다 — 통과시킨 호출까지 남아야 하고, 묻지 않은 것과 허용한 것이 다른 상태로 구분된다.
       * (훅으로만 붙은 세션은 여기 오지 않지만 `processHookEvent` 가 같은 원장에 적는다.)
       */
      const auditProject = graphManager.getAgentProjectName(agentId) ?? '';
      // §5.22 `outside` — 이 호출이 머물러야 할 경계(프로젝트 루트 + 이 세션의 cwd).
      //   훅 경로와 **같은 헬퍼**를 써야 한 호출이 카드와 타임라인에서 다르게 판정되지 않는다.
      const auditRoots = graphManager.getAuditRoots(auditProject, body.cwd ?? null);
      const riskKinds = classifyToolRiskOnHost(toolName, toolInput, auditRoots);
      const escalate = riskKinds.length > 0
        && shouldEscalateRisk(graphManager.getAuditBoundary(auditProject), riskKinds);
      const auditEntryId = graphManager.recordAuditCall({
        projectName: auditProject,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : '',
        agentId,
        ...(typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
        ...(agentNode.label ? { agentLabel: agentNode.label } : {}),
        ...(config.color ? { agentColor: config.color } : {}),
        toolName,
        toolInput,
        roots: auditRoots,
        awaitHookEvent: true,
      });
      const noteAuditDecision = (
        decision: 'allow' | 'deny',
        source: AuditDecisionSource,
        reason?: string,
      ): void => {
        if (auditEntryId) graphManager.recordAuditDecision(auditProject, auditEntryId, decision, source, reason);
      };

      // §5.3 #12-1 — 권한 축은 permissionMode 하나. CC 권한 모델에 팝업 발동을 매핑:
      //   bypassPermissions → 무확인 / plan → 실행 차단은 CC 자체 / 읽기 전용 → 자동 allow
      //   acceptEdits → 편집 계열 자동 allow / default·acceptEdits(비편집 가변) → 사용자 확인 팝업
      // §4 (2-a) ⑥ — 설정이 auto 여도 CLI 가 auto 를 못 써 Manual 로 시작했으면(훅이 실어 온 실제 모드) Manual 로 잰다.
      const mode = gatePermissionMode(config.permissionMode, typeof body.cliPermissionMode === 'string' ? body.cliPermissionMode : null);
      const EDIT_TOOLS = new Set(['Write', 'Edit', 'NotebookEdit', 'MultiEdit']);

      /*
       * §5.3 #12-1-A — 도구별 확인 목록. 이 버블 설정창에서 지목한 도구는 모드와 무관하게 아래 단축을 타지 않고 사람에게 간다.
       * 자리가 핵심이다 — `bypassPermissions`·`auto`·`acceptEdits` 의 편집 통과 **앞**이어야 그 셋에서 붙잡힌다(뒤면 영영 안 탄다). 관할·커스텀 가드(`not-managed`·`view-only-agent`)보다는 뒤라 훅 버블은 해당 없다(§12-1).
       * `plan`·`dontAsk` 는 제외 — plan 은 실행이 없고, dontAsk 는 이미 사람 없이 답을 낸다(되물으면 무인 실행에 60초 팝업이 쌓인다).
       * 읽기 전용 통과보다는 앞이다 — `Read` 를 골랐다면 읽기도 묻는다.
       */
      const askedByTool = shouldAskForTool(config.askTools, toolName)
        && mode !== 'plan' && mode !== 'dontAsk';

      /*
       * §5.11 정독 게이트 — 강도 `차단`의 집행 자리. 안 연 필수 절을 남긴 채 코드를 고치려 하면 그 편집을 거부한다.
       * `bypassPermissions`·`acceptEdits` 의 편집 통과보다 앞이어야 그 모드에서 붙잡힌다(도구별 확인 목록과 같은 이유).
       * 커스텀 에이전트 전용(`view-only-agent` 가 위에서 막는다) — 사용자 에디터의 편집은 거부하지 않고 알림과 `Stop` 되돌림(강도 2)까지만 간다.
       */
      if (EDIT_TOOLS.has(toolName) && typeof body.subAgentId === 'string' && body.subAgentId) {
        const target = toolInput?.['file_path'] ?? toolInput?.['notebook_path'];
        const specGate = specWriteGate(body.subAgentId, typeof target === 'string' ? target : '', {
          customCreated: true,
        });
        if (specGate.deny && specGate.reason) {
          noteAuditDecision('deny', 'policy', 'spec-reading');
          broadcastSnapshot();
          res.json({ ok: true, decision: 'deny', reason: specGate.reason });
          return;
        }
      }

      /*
       * §5.3 #12-1-B — 금지 목록은 모드 단축보다 먼저. `--disallowedTools` 는 스폰 때 실리므로 [항상 거절] 뒤에도 오래 사는 자식은 그 도구를 계속 가진다 — 여기서 다시 봐야 누른 순간부터 먹는다.
       * `reason` 은 훅이 문구를 고르는 약속된 마커다(사람이 누른 척 ❌).
       */
      if (isToolDisallowed(config.disallowedTools, toolName)) {
        noteAuditDecision('deny', 'policy', 'disallowed');
        res.json({ ok: true, decision: 'deny', reason: 'disallowed' });
        return;
      }
      if (appLink.deny) {
        noteAuditDecision('deny', 'policy', 'app-link');
        res.json({ ok: true, decision: 'deny', reason: 'app-link', message: appLink.deny });
        return;
      }


      /*
       * §5.3 #12-3 — 자물쇠는 모든 모드 단축보다 먼저(`bypassPermissions`·`auto`·`plan`·`acceptEdits`·읽기 전용 통과·세션 기억). 금지 목록 뒤인 것은 그쪽이 이미 거부를 냈기 때문이다.
       * `plan` 도 묻는다(계획 모드의 읽기도 실제 접근). `dontAsk` 는 거부한다. 위험·확인 목록과 겹쳐도 카드는 한 장이고 자물쇠 규칙이 이긴다(무응답 거부 · "항상"은 잠금 풀기뿐).
       */
      const managedLockHits = lockHits();
      if (managedLockHits.length > 0) {
        if (mode === 'dontAsk') {
          noteAuditDecision('deny', 'policy', 'locked');
          res.json({ ok: true, decision: 'deny', reason: 'locked', message: lockDenyReason(managedLockHits, 'dont-ask') });
          return;
        }
        const lockSubAgentId = typeof body.subAgentId === 'string' && body.subAgentId ? body.subAgentId : undefined;
        const lockSignal = callerGoneSignal(res);
        graphManager.setPermissionWaiting(agentId, true);
        broadcastSnapshot();
        let lockDecision;
        try {
          lockDecision = await permissionBroker.request({
            agentId,
            subAgentId: lockSubAgentId,
            agentLabel: agentNode.label ?? agentId,
            agentColor: config.color ?? BUBBLE_COLORS.agent,
            projectName: auditProject,
            toolName,
            toolInput,
            ...(riskKinds.length > 0 ? { risk: riskKinds } : {}),
            lockHits: lockHitsForCard(managedLockHits),
            // [잠금 풀고 허용] — 카드를 세운 자물쇠를 그 주인 프로젝트에서 푼다. "항상 거절"·세션 기억은 없다.
            alwaysAllow: 'unlock',
            ...(auditEntryId ? { auditEntryId } : {}),
          }, 'deny', { signal: lockSignal });
        } finally {
          graphManager.setPermissionWaiting(agentId, false);
          broadcastSnapshot();
        }
        noteAuditDecision(lockDecision.decision, permissionDecisionSource(lockDecision), lockDecision.reason);
        if (!res.writableEnded) res.json({ ok: true, decision: lockDecision.decision, reason: lockDecision.reason });
        return;
      }

      // §5.22 — `!escalate` 가 붙은 단축은 **위험 3종이 아닐 때만** 탄다. 경계를 끄면
      //   `escalate` 가 늘 false 라 아래는 종전 그대로 동작한다.
      if (!escalate && !askedByTool && mode === 'bypassPermissions') {
        noteAuditDecision('allow', 'policy', 'bypass');
        res.json({ ok: true, decision: 'allow', reason: 'bypass' });
        return;
      }
      // §5.22 — `plan` 은 경계가 건드리지 않는다. 실행 자체를 CLI 가 막는 자리라
      //   여기서 또 물으면 **일어나지도 않을 호출**에 사람을 세우는 셈이다.
      if (mode === 'plan') {
        noteAuditDecision('allow', 'policy', 'plan');
        res.json({ ok: true, decision: 'allow', reason: 'plan' });
        return;
      }
      // §4 (CLI 사양 추종) — `auto` 는 **판정을 CLI 모델 분류기에 맡긴 모드**다. 여기서 또 팝업을 띄우면
      //   같은 호출을 두 번 묻는 셈이고 사용자가 auto 를 고른 의미가 사라진다 — 우리는 비관여로 통과시키고
      //   차단은 CLI 가 한다(거부 시 transcript 에 분류기 사유가 남는다). 이 reason 이면 훅은 명시 allow 를 내지 않는다
      //   — 명시 allow 는 분류기를 건너뛴다(§4 (2-a) ⑤).
      if (!escalate && !askedByTool && mode === 'auto') {
        res.json({ ok: true, decision: 'allow', reason: 'cli-auto-classifier' });
        return;
      }
      // §5.22 — 읽기 전용 도구의 통과도 종전 그대로다(위험 3종 어디에도 걸리지 않는다).
      if (!askedByTool && READ_TOOLS.has(toolName)) {
        res.json({ ok: true, decision: 'allow', reason: 'read-only' });
        return;
      }
      if (!escalate && !askedByTool && mode === 'acceptEdits' && EDIT_TOOLS.has(toolName)) {
        noteAuditDecision('allow', 'policy', 'accept-edits');
        res.json({ ok: true, decision: 'allow', reason: 'accept-edits' });
        return;
      }
      // §4 (CLI 사양 추종) — `dontAsk` = "묻지 않는다, 사전 승인이 없으면 거부"(CLI 의미 그대로).
      //   읽기전용은 위에서 이미 통과했으므로 여기 오는 것은 가변 도구뿐 — 팝업 없이 즉시 거부한다.
      //   사람이 자리를 비운 채 돌리는 무인 실행에서 60초 팝업이 쌓이지 않게 하는 안전 모드.
      if (mode === 'dontAsk') {
        //   reason 은 훅이 분기하는 **약속된 마커**('timeout' 과 같은 자리) — 문구는 훅이 만든다.
        //   여기서 자유 문장을 보내면 훅의 "사용자가 Deny 를 눌렀다" 문구에 섞여 거짓말이 된다.
        //   §5.22 — 이 즉시 거부는 경계가 건드리지 않는다(사람 없이 이미 안전한 답을 낸다).
        noteAuditDecision('deny', 'policy', 'dont-ask');
        res.json({ ok: true, decision: 'deny', reason: 'dont-ask' });
        return;
      }

      // 가변 도구 + (default | acceptEdits 비편집) → broker 큐잉, 클라 응답 대기
      const agentLabel = agentNode.label ?? agentId;
      const agentColor = config.color ?? BUBBLE_COLORS.agent;
      const projectName = graphManager.getAgentProjectName(agentId) ?? '';
      const permissionSubAgentId = typeof body.subAgentId === 'string' && body.subAgentId ? body.subAgentId : undefined;

      /*
       * §5.3 #12-1-B — **이 세션에선 허용** 기억. 위험·확인 목록 판정 뒤, 브로커 직전이다 — 경계가
       * 붙잡은 호출과 사용자가 지목한 도구는 기억이 있어도 여전히 사람에게 간다.
       */
      if (!escalate && !askedByTool && permissionSessionGrants.has(agentId, permissionSubAgentId, toolName)) {
        noteAuditDecision('allow', 'policy', 'session-grant');
        res.json({ ok: true, decision: 'allow', reason: 'session-grant' });
        return;
      }
      // §5.3 #12-1-B — "항상"이 적히는 칸은 카드가 뜬 이유가 정한다(카드는 받은 대로 버튼을 그린다).
      const alwaysAllow: PermissionRequest['alwaysAllow'] = escalate ? undefined
        : askedByTool ? 'ask-tools'
        : permissionSubAgentId ? 'session'
        : undefined;

      // §5.3 #12-1 — 60초 무응답 fallback 정책(기본 allow).
      const timeoutPolicy = config.permissionTimeoutPolicy === 'deny' ? 'deny' : 'allow';
      const signal = callerGoneSignal(res);
      // §5.3 #12-1 — 팝업 대기 동안 에이전트를 "블록된 활성"으로 고정(completed 강등 방지).
      graphManager.setPermissionWaiting(agentId, true);
      // §5.22 — 모드가 통과시켰을 호출을 경계가 되돌려 물었다는 표식(타임라인에서 구분된다).
      if (escalate && auditEntryId) graphManager.markAuditEscalated(auditProject, auditEntryId);
      broadcastSnapshot();
      let decision;
      try {
        decision = await permissionBroker.request({
          agentId,
          // §5.3 #12-1 — sub 인스턴스 ID 를 찍어 두어 broker resolve 뒤 Allow/Deny 결정을 그 sub 의 stream 라인으로 합성할 수 있게 한다.
          subAgentId: permissionSubAgentId,
          agentLabel,
          agentColor,
          projectName,
          toolName,
          toolInput,
          // §5.22 — 카드가 "왜 지금 묻는지"를 말할 수 있게 위험 판정을 함께 싣는다.
          ...(riskKinds.length > 0 ? { risk: riskKinds } : {}),
          ...(escalate ? { escalated: true } : {}),
          // §5.3 #12-1-A — 카드가 "왜 지금 묻는지"를 말할 수 있게. 모드가 원래 묻는 호출에는 안 붙는다.
          ...(askedByTool ? { askedByTool: true } : {}),
          ...(alwaysAllow ? { alwaysAllow } : {}),
          alwaysReject: 'disallowed-tools',
          ...(auditEntryId ? { auditEntryId } : {}),
        }, timeoutPolicy, { signal });
      } finally {
        graphManager.setPermissionWaiting(agentId, false);
        broadcastSnapshot();
      }
      // §5.22 — 사람(또는 60초 무응답 정책 · 취소)의 답을 원장의 그 줄에 적는다.
      noteAuditDecision(
        decision.decision,
        permissionDecisionSource(decision),
        decision.reason,
      );
      if (!res.writableEnded) res.json({ ok: true, decision: decision.decision, reason: decision.reason });
    } catch (err) {
      logger.error('POST /api/permission-check failed', err);
      // safe-deny on error
      res.status(500).json({ ok: false, decision: 'deny', reason: 'internal-error' });
    }
  });

  /**
   * §5.3 #12-1-B — [항상 허용]/[항상 거절]을 카드가 뜬 이유가 정한 칸에 적는다.
   * 칸은 대기 요청의 `alwaysAllow`·`alwaysReject`(카드를 띄울 때 서버가 찍었다)에서 읽는다 — 결정 본문의 도구·칸 이름은 받지 않는다(이름을 바꿔 보내 다른 도구를 풀 수 없게).
   * 설정은 지금 값 한 벌을 통째로 새로 지어 저장한다(부분 객체로 갈아치우면 칸이 사라진다).
   */
  function applyPermissionAlways(
    request: PermissionRequest,
    choice: 'allow_always' | 'reject_always',
  ): { ok: true } | { ok: false; error: string } {
    const scope = choice === 'allow_always' ? request.alwaysAllow : request.alwaysReject;
    if (!scope) return { ok: false, error: 'always-not-offered' };
    if (scope === 'unlock') {
      // §5.3 #12-3 — [잠금 풀고 허용]: 카드를 세운 자물쇠를 **그 주인 프로젝트**에서 푼다(다른 탭이 건 것일 수 있다).
      //   자물쇠 id 는 카드에 서버가 실어 둔 것만 쓴다 — 결정 본문으로 다른 자물쇠를 풀 수 없다.
      const hits = request.lockHits ?? [];
      if (hits.length === 0) return { ok: false, error: 'always-not-offered' };
      const byProject = new Map<string, string[]>();
      for (const hit of hits) byProject.set(hit.projectName, [...(byProject.get(hit.projectName) ?? []), hit.lockId]);
      let changed = false;
      for (const [projectName, ids] of byProject) {
        if (graphManager.updatePathLocks(projectName, [], ids)?.changed) changed = true;
      }
      if (changed) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      logger.info(`[permission] allow_always → unlock (${request.agentId} · ${hits.map((h) => h.target).join(', ')})`);
      return { ok: true };
    }
    if (scope === 'session') {
      if (!request.subAgentId) return { ok: false, error: 'always-not-offered' };
      permissionSessionGrants.grant(request.agentId, request.subAgentId, request.toolName);
      return { ok: true };
    }
    const config = graphManager.getAgentConfig(request.agentId);
    if (!config) return { ok: false, error: 'agent-config-missing' };
    let next: AgentConfig;
    if (scope === 'codex-tools') {
      const group = codexToolGroup(request.toolName);
      if (!group || config.provider?.kind !== 'codex-cli') return { ok: false, error: 'always-not-offered' };
      next = {
        ...config,
        provider: {
          ...config.provider,
          codexTools: { ...config.provider.codexTools, [group]: choice === 'allow_always' ? 'allow' : 'deny' },
        },
      };
    } else {
      const lists = applyToolListAlways(
        { askTools: config.askTools, disallowedTools: config.disallowedTools },
        request.toolName,
        choice,
      );
      next = { ...config, askTools: lists.askTools, disallowedTools: lists.disallowedTools };
      // 확인 목록에서 빼기만 하면 Manual 의 가변 도구는 곧바로 모드 카드가 다시 뜬다 — 세션 기억을 함께 남긴다.
      if (scope === 'ask-tools' && request.subAgentId) {
        permissionSessionGrants.grant(request.agentId, request.subAgentId, request.toolName);
      }
    }
    graphManager.setAgentConfig(request.agentId, next);
    broadcastSnapshot();
    saveCheckpoint();
    logger.info(`[permission] ${choice} → ${scope} (${request.agentId} · ${request.toolName})`);
    return { ok: true };
  }

  /**
   * §5.3 #12-1 — POST /api/permission-decide — 클라 모달 버튼. broker 의 pending 요청을 푼다.
   * §5.3 #12-1-B — 본문은 답 넷(`choice`)이고 `decision` 은 서버가 접는다. `decision` 만 보내는 옛 클라는 한 번짜리다.
   */
  app.post('/api/permission-decide', (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<PermissionDecision>;
      const choice: PermissionChoice | undefined = body.choice !== undefined
        ? (PERMISSION_CHOICES.includes(body.choice) ? body.choice : undefined)
        : body.decision === 'allow' ? 'allow_once'
        : body.decision === 'deny' ? 'reject_once'
        : undefined;
      if (typeof body.requestId !== 'string' || !choice) {
        res.status(400).json({ ok: false, error: 'invalid payload' });
        return;
      }
      const pending = permissionBroker.get(body.requestId);
      if (!pending) {
        res.status(404).json({ ok: false, error: 'request not found (possibly timed out)' });
        return;
      }
      if (choice === 'allow_always' || choice === 'reject_always') {
        // 쓰는 칸이 #12-1 의 동결 칸이라 loopback 유입은 "항상"을 못 누른다(권한 축은 사용자만 올린다).
        if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
          res.status(400).json({ ok: false, error: 'always-not-allowed-from-loopback' });
          return;
        }
        // 제공되지 않은 "항상"을 한 번짜리로 낮춰 받지 않는다 — "항상 눌렀는데 또 묻는다"가 된다.
        const applied = applyPermissionAlways(pending, choice);
        if (!applied.ok) {
          res.status(400).json({ ok: false, error: applied.error });
          return;
        }
      }
      const resolved = permissionBroker.resolve({
        requestId: body.requestId,
        decision: foldPermissionChoice(choice),
        choice,
        reason: typeof body.reason === 'string' ? body.reason : undefined,
      });
      if (!resolved) {
        res.status(404).json({ ok: false, error: 'request not found (possibly timed out)' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/permission-decide failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  return { appLinkGate };
}
