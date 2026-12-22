/** 컨텍스트에 무엇이 얼마나 실렸나, 그리고 그 출처 끄기(§5.5 #17-28). */
import type { Express } from 'express';
import { CONTEXT_SOURCE_IDS, CONTEXT_PREVIEW_MAX_CHARS, CONTEXT_SCOPE_LEVELS, estimateTokens } from '@vibisual/shared';
import type { AgentConfig } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { resolveAgentMemoryDirOverride } from '../services/agentMemoryService.js';
import { type AutoGoalTurnParts } from '../services/autoGoalTurnContext.js';
import type { ContextInventory, ContextScopeLevel } from '@vibisual/shared';
import { buildContextInventory, collectInventoryFilePaths, readContextSourceFile, CONTEXT_UNREADABLE_SOURCE_IDS, type MeasuredPart } from '../services/contextInventory.js';
import { readCodexDeveloperInstructions } from '../services/codexContextSources.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface ContextInventoryRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'> {
  readonly assembleContextParts: (input: {
    agent: { id: string; label: string; customCreated?: boolean };
    cwd: string;
    agentConfig?: AgentConfig;
    subAgentId?: string;
    commandText: string;

  }) => {
    parts: MeasuredPart[];
    projectRoot: string;
    /**
     * §5.5 #17-28 ⑧(c) — 목표 블록의 두 절반. 표(인벤토리)는 둘을 합쳐 한 줄로 재지만, 실제 발송은
     * 갈라진다 — 상태는 매 턴 프롬프트로, 규약은 스폰의 `--append-system-prompt` 로.
     */
    goalParts: { state: string; protocol: string };
    /**
     * §5.11 정독 게이트 — 안 변하는 규칙 한 벌. 목표 규약과 같은 자리(`--append-system-prompt`)로 나간다.
     * 정독 블록이 이 턴에 실릴 때만 비어 있지 않고, 주입원 창의 `plugin:spec-driven` 스위치를 따른다.
     */
    specSystemRules: string;
    /**
     * §5.5 #17-28 ⑧(c) — 안 변하는 규칙을 시스템 프롬프트로 가를 수 있는 세션인가(우리가 띄운 Claude 세션뿐).
     * 훅으로 붙은 세션은 그 통로가 없고, 코덱스·로컬 러너는 매 턴 컨텍스트를 새로 조립해 이력에 쌓이지 않는다.
     */
    rulesInSystem: boolean;
    /** §5.10 — 절차 주입의 두 절반(턴 메시지 · 시스템 프롬프트). 표는 합쳐 한 줄로 잰다. */
    autoGoalParts: AutoGoalTurnParts;

    /**
     * §5.26 (E) — 이번 턴 복원 브리핑이 실렸다면 그 마커. **여기서 못 박지 않는다** —
     * 이 함수는 주입원 표를 재는 데도 쓰이므로(부작용 없음이 계약) 창 한 번 여는 것으로
     * 브리핑이 소모되면 안 된다. 실제로 보낸 호출부가 `markCompactBriefed()` 로 못 박는다.
     */
    recoveryMarker?: { projectName: string; id: string };
    /** §5.26 (E) ① — 장부 조각을 실을 압축. 같은 이유로 보낸 뒤 `markLedgerBriefed()`(슬래시 턴은 머리말이 없어 제외). */
    ledgerMarker?: { projectName: string; id: string };
    /** §5.26 (G) `fresh` — 이 탭에 부활 브리핑 표식이 있다. 같은 이유로 여기서 지우지 않고 보낸 뒤 `clearFreshBrief()`. */
    freshBriefSubAgentId?: string;
    /** §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작의 두 절반(규칙 = 대화에 한 번 · 켠 판 한 줄 = 매 턴). 둘 다 턴 메시지, 표는 합쳐 한 줄로 잰다. */
    previewControlParts: { rule: string; presence: string };
  };
}

export function registerContextInventoryRoutes(app: Express, { assembleContextParts, broadcastSnapshot, saveCheckpoint }: ContextInventoryRoutesDeps): void {
  // §5.5 #17-28 — 컨텍스트 주입원 통제 REST. 조회는 매번 다시 잰다(캐시 ❌ — 창을 여는 순간의 답이어야 한다). 파일 스캔은 창을 열 때만.

  /** 목록(`/api/context-inventory`)과 상세(`/api/context-source`)가 함께 쓰는 한 실측 — 따로 재면 그 사이 파일이 바뀔 때 둘이 어긋난다. */
  function measureContextForAgent(agentId: string, subAgentId?: string): { inventory: ContextInventory; parts: MeasuredPart[] } | null {
    // 버블 id 로 에이전트를 찾는 표준 경로는 스냅샷의 `agents` 배열이다(다른 라우트와 같은 방식).
    const agent = graphManager.getSnapshot().agents.find((a) => a.id === agentId);
    if (!agent) return null;

    const projectPath = graphManager.getProjectPathForAgent(agentId) ?? graphManager.getRoot() ?? '';
    const cwd = graphManager.getAgentCwdByAgentId(agentId) ?? projectPath;
    const agentConfig = graphManager.getAgentConfig(agentId);
    // §5.10 (O) — 자동 기억 폴더는 에이전트 설정 「기억」 범위를 따른다(스폰이 `prepareAgentSettings` 에 넘기는
    //   것과 같은 입력). 안 넘기면 `user`/`project`/`local` 로 둔 에이전트의 표가 레포 공용 폴더를 잘못 센다.
    const memoryDir = resolveAgentMemoryDirOverride(agentConfig?.memory, agentId, cwd);
    // 프롬프트를 만드는 그 함수로 잰다 — 표와 실제 주입이 갈라질 수 없는 유일한 방법.
    // Brain 브리핑은 **명령 본문으로 랭킹**되므로, 잴 때도 그 세션이 마지막에 받은 명령을 넣는다
    //   (목표 카드가 그 문장을 이미 들고 있어 새로 저장할 것이 없다). 없으면 상시 규칙만 잡힌다.
    const lastCommand = (subAgentId ? graphManager.getSessionGoal(subAgentId)?.sourceCommand : '') ?? '';
    const assembled = assembleContextParts({
      agent,
      cwd,
      ...(agentConfig ? { agentConfig } : {}),
      ...(subAgentId ? { subAgentId } : {}),
      commandText: lastCommand,
    });
    const inventory = buildContextInventory({
      agentId,
      ...(subAgentId ? { subAgentId } : {}),
      projectKey: graphManager.getAgentProjectName(agentId) ?? '',
      projectPath,
      cwd,
      parts: assembled.parts,
      managed: Boolean(agent.customCreated),
      ...(agentConfig ? { agentConfig } : {}),
      ...(graphManager.getContextOverrides() ? { overrides: graphManager.getContextOverrides() } : {}),
      ...(memoryDir ? { memoryDir } : {}),
    });
    return { inventory, parts: assembled.parts };
  }

  /** GET /api/context-inventory/:agentId?sub=<subAgentId> — 이 세션에 실릴 주입원 전수 + 최종 켬/끔. */
  app.get('/api/context-inventory/:agentId', (req, res) => {
    try {
      const { agentId } = req.params;
      const subAgentId = typeof req.query['sub'] === 'string' && req.query['sub'] ? String(req.query['sub']) : undefined;
      const measured = measureContextForAgent(agentId, subAgentId);
      if (!measured) return res.status(404).json({ error: 'agent not found' });
      return res.json(measured.inventory);
    } catch (err) {
      logger.error('GET /api/context-inventory failed', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.5 #17-28 ⑦ — `?source=<id>&sub=<subAgentId>&file=<절대경로>` — 상세창 원문(읽기 전용).
   * 본문은 이 턴에 실제로 조립된 문자열이고, 파일은 그 순간 인벤토리에 든 경로만 연다(⑤).
   */
  app.get('/api/context-source/:agentId', (req, res) => {
    try {
      const { agentId } = req.params;
      const sourceId = typeof req.query['source'] === 'string' ? String(req.query['source']) : '';
      if (!sourceId) return res.status(400).json({ error: 'source required' });
      const subAgentId = typeof req.query['sub'] === 'string' && req.query['sub'] ? String(req.query['sub']) : undefined;
      const wantFile = typeof req.query['file'] === 'string' && req.query['file'] ? String(req.query['file']) : '';

      const measured = measureContextForAgent(agentId, subAgentId);
      if (!measured) return res.status(404).json({ error: 'agent not found' });
      const item = measured.inventory.items.find((i) => i.id === sourceId);
      if (!item) return res.status(404).json({ error: 'source not found' });

      const files = (item.children ?? []).filter((c) => Boolean(c.path));
      const base = { sourceId, files, unreadable: false } as const;

      // ① 특정 파일을 물었으면 그것만 — 단, 지금 이 인벤토리에 있는 경로여야 한다.
      if (wantFile) {
        const read = readContextSourceFile(wantFile, collectInventoryFilePaths(measured.inventory), CONTEXT_PREVIEW_MAX_CHARS);
        if (!read) return res.status(403).json({ error: 'file is not part of this context' });
        return res.json({ ...base, text: read.text, chars: read.chars, tokens: read.tokens, truncated: read.truncated, filePath: read.path });
      }

      // ② 우리가 조립하는 블록이면 그 턴의 문자열 그대로.
      const part = measured.parts.find((p) => p.id === sourceId);
      if (part) {
        const truncated = part.text.length > CONTEXT_PREVIEW_MAX_CHARS;
        return res.json({
          ...base,
          text: truncated ? part.text.slice(0, CONTEXT_PREVIEW_MAX_CHARS) : part.text,
          chars: part.text.length,
          tokens: estimateTokens(part.text),
          truncated,
        });
      }

      // ③ 파일로 이뤄진 줄이면 첫 파일을 바로 펼쳐 준다 — 누르자마자 "아 이런 거구나"가 되도록
      //    한 번 더 물어보게 만들지 않는다(나머지 파일은 목록에서 고른다).
      // Only the configured instruction text is previewable; config.toml can hold credentials.
      if (sourceId === CONTEXT_SOURCE_IDS.codexDeveloperInstructions) {
        const text = readCodexDeveloperInstructions(measured.inventory.cwd);
        return res.json({
          ...base, text: text.slice(0, CONTEXT_PREVIEW_MAX_CHARS), chars: text.length,
          tokens: estimateTokens(text), truncated: text.length > CONTEXT_PREVIEW_MAX_CHARS,
        });
      }
      const first = files[0];
      if (first?.path) {
        const read = readContextSourceFile(first.path, collectInventoryFilePaths(measured.inventory), CONTEXT_PREVIEW_MAX_CHARS);
        if (read) {
          return res.json({ ...base, text: read.text, chars: read.chars, tokens: read.tokens, truncated: read.truncated, filePath: read.path });
        }
      }

      // ④ 남은 것은 실행본 안에 있어 열어 볼 것이 없는 줄 — 빈 화면 대신 "못 읽는다"고 말한다(⑥).
      return res.json({
        ...base,
        unreadable: CONTEXT_UNREADABLE_SOURCE_IDS.has(sourceId) || files.length === 0,
        text: '',
        chars: item.chars,
        tokens: item.tokens,
        truncated: false,
      });
    } catch (err) {
      logger.error('GET /api/context-source failed', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** 층은 정본 어휘로만 받고 모르는 값은 가장 넓은 층(프로젝트)으로 — 자리마다 문자열로 비교하면 층이 늘 때 한 곳을 빠뜨린다. */
  function parseContextScopeLevel(raw: unknown): ContextScopeLevel {
    return CONTEXT_SCOPE_LEVELS.includes(raw as ContextScopeLevel) ? (raw as ContextScopeLevel) : 'project';
  }

  /**
   * PUT /api/context-overrides/:agentId — 주입원 한 줄의 켬/끔.
   * body: `{ sourceId, enabled: boolean|null, scope: 'project'|'agent'|'session', subAgentId? }`
   * `enabled: null` 은 **그 층의** 명시값 해제(= 위층에서 물려받음).
   */
  app.put('/api/context-overrides/:agentId', (req, res) => {
    try {
      const { agentId } = req.params;
      const body = req.body as { sourceId?: unknown; enabled?: unknown; scope?: unknown; subAgentId?: unknown };
      const sourceId = typeof body.sourceId === 'string' ? body.sourceId.trim() : '';
      if (!sourceId) return res.status(400).json({ error: 'sourceId required' });
      const enabled = body.enabled === null ? null : body.enabled === true ? true : body.enabled === false ? false : undefined;
      if (enabled === undefined) return res.status(400).json({ error: 'enabled must be boolean or null' });

      const level = parseContextScopeLevel(body.scope);
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId : '';
      if (level === 'session' && !subAgentId) return res.status(400).json({ error: 'subAgentId required for session scope' });
      const measured = measureContextForAgent(agentId, subAgentId || undefined);
      if (!measured) return res.status(404).json({ error: 'agent not found' });
      const source = measured.inventory.items.find((item) => item.id === sourceId);
      if (!source || (source.control !== 'session' && source.control !== 'spawn')) {
        return res.status(400).json({ error: 'source is not controllable for this agent' });
      }
      // 프로젝트 층은 키가 있어야 걸린다. 못 구하면 **조용히 무시되지 않게** 여기서 되돌려 준다 —
      //   저장은 안 됐는데 200 을 받으면 화면은 껐다고 믿고 프롬프트에는 계속 실린다.
      const projectKey = graphManager.getAgentProjectName(agentId) ?? '';
      if (level === 'project' && !projectKey) return res.status(409).json({ error: 'project key not resolved for agent' });

      graphManager.setContextOverride(
        { level, agentId, projectKey, ...(subAgentId ? { subAgentId } : {}) },
        sourceId,
        enabled,
      );
      broadcastSnapshot();
      saveCheckpoint();
      return res.json({ ok: true, overrides: graphManager.getContextOverrides() ?? null });
    } catch (err) {
      logger.error('PUT /api/context-overrides failed', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** DELETE /api/context-overrides/:agentId?scope=project|agent|session&sub=… — 그 층만 비운다(위층은 그대로). */
  app.delete('/api/context-overrides/:agentId', (req, res) => {
    try {
      const { agentId } = req.params;
      const level = parseContextScopeLevel(req.query['scope']);
      const subAgentId = typeof req.query['sub'] === 'string' ? String(req.query['sub']) : '';
      if (level === 'session' && !subAgentId) return res.status(400).json({ error: 'sub required for session scope' });
      graphManager.clearContextOverrides({
        level,
        agentId,
        projectKey: graphManager.getAgentProjectName(agentId) ?? '',
        ...(subAgentId ? { subAgentId } : {}),
      });
      broadcastSnapshot();
      saveCheckpoint();
      return res.json({ ok: true, overrides: graphManager.getContextOverrides() ?? null });
    } catch (err) {
      logger.error('DELETE /api/context-overrides failed', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  });
}
