/** 검증 실행 — 레시피 고르기 · 시작 · 다음 단계. */
import path from 'node:path';
import fs from 'node:fs';
import { getAppNodeRuntime } from '../services/appNodeRuntime.js';
import { randomUUID } from 'node:crypto';
import type { QueuedCommand } from '@vibisual/shared';
import { isUnfinishedQueuedCommand } from '@vibisual/shared';
import { parseVerificationVerdict, recordedSkillRecipe, summarizePlayRecipe, NO_RECIPE } from '../services/verificationPrompt.js';
import type { VerifyRecipeInfo } from '../services/verificationPrompt.js';
import { verificationScopeError } from '../services/verificationScope.js';
import { VerificationAutomationService, buildVerificationAutomationPrompt } from '../services/verificationAutomation.js';
import { getVerificationAutomationAdapter } from '../services/verificationAutomationAdapter.js';
import { parseVerificationTarget, type VerificationTarget } from '@vibisual/shared';
import { resolveVerificationDemoFrames } from '../services/verificationFrames.js';
import { VERIFICATION_FOCUS_MAX, VERIFICATION_REASON_MAX, VERIFY_RECORDED_SKILL_PATH, VERIFICATION_DEMO_DIR, VERIFICATION_DEMO_EXPECTED_MAX } from '@vibisual/shared';
import type { VerificationRun, VerificationDemo } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import { hookHandlerPath, codexHookContext } from '../services/hookListenerState.js';
import type { EngineContext } from './engineContext.js';

type VerificationRunsDeps = Pick<EngineContext, 'commandQueues' | 'broadcastSnapshot' | 'saveCheckpoint' | 'processNextCommand'>;

export function createVerificationRuns({ commandQueues, broadcastSnapshot, saveCheckpoint, processNextCommand }: VerificationRunsDeps) {
  /**
   * 완료된 명령 1건을 루프 진행에 반영. `setOnComplete` 가 아카이브로 옮기기 전에 호출한다.
   * `pendingCommandId` 가 일치하는 회차만 인정 — 사용자가 중간에 직접 보낸 명령이 회차로
   * 오인 계수되지 않는다.
   */
  // §5.5 #17-35 — 검증(Verify). 기존 세션 큐가 양 엔진을 실행하고, 검수는 앱 소유 도구의 실제 조작·검사·PNG 기록으로 판정한다.
  // 대상 없는 구형 이력은 아래 완료 경로에서 기존 판정 파서로 읽는다.

  /**
   * 이 에이전트에 실어 보낼 실행법을 고른다: 우리 레시피 → 기록된 스킬 → 없음.
   *
   * 순서에 뜻이 있다 — 우리가 **구조화해 들고 있는** `PlayRecipe` 가 가장 정확하고(포트·URL까지 안다),
   * 그다음이 `/verify` 자신이 적어 둔 파일이며, 둘 다 없을 때만 스킬에게 맡긴다.
   */
  function resolveVerifyRecipe(agentId: string, projectName: string): VerifyRecipeInfo {
    try {
      const bubbles = (graphManager.getSnapshot().playBubbles ?? []).filter((b) => b.projectName === projectName);
      // 지금 실제로 떠 있는 것(주소를 아는 것)을 먼저 본다 — 가장 확실한 사실이다.
      const ranked = [...bubbles].sort((a, b) => {
        const score = (x: typeof a): number => (x.status === 'running' && x.url ? 2 : x.recipe ? 1 : 0);
        return score(b) - score(a);
      });
      for (const b of ranked) {
        const r = b.recipe;
        if (!r && !b.url) continue;
        const info = summarizePlayRecipe({
          kind: r?.kind === 'static' ? 'static' : 'command',
          ...(r?.command ? { command: r.command } : {}),
          ...(r?.cwd ? { cwd: r.cwd } : {}),
          ...(r?.root ? { root: r.root } : {}),
          ...(b.port ?? r?.port ? { port: (b.port ?? r?.port) as number } : {}),
          ...(b.url ? { url: b.url } : {}),
          ...(r?.openPath ? { openPath: r.openPath } : {}),
          ...(r?.label ? { label: r.label } : {}),
        });
        if (info.source === 'play-recipe') return info;
      }
    } catch (err) {
      logger.warn(`[verify] play recipe lookup failed agent=${agentId}`, err);
    }

    // `/verify` 가 스스로 적어 둔 레시피가 이미 있으면 **존재만 알린다** — 읽지도 고치지도 않는다.
    const root = graphManager.getProjectPathForAgent(agentId);
    if (root) {
      try {
        if (fs.existsSync(path.join(root, ...VERIFY_RECORDED_SKILL_PATH.split('/')))) return recordedSkillRecipe();
      } catch { /* 접근 불가면 없는 것으로 본다 — 검증을 막을 이유가 아니다 */ }
    }
    return NO_RECIPE;
  }

  // ─── §5.5 #17-35 ⑨ — 시연 프레임 파일 (디스크는 여기서만 만진다) ───

  /**
   * 그 시연의 프레임 폴더 절대 경로. 프로젝트를 못 찾으면 null(=그림 없이 절차만 실린다).
   *
   * 레코드에는 상대 경로만 담는다(⑨-3) — 절대 경로를 박아 두면 프로젝트를 다른 경로로 옮긴
   * 순간 전부 깨지고, 그 사실이 검증을 실제로 보낼 때까지 드러나지 않는다.
   */
  function demoFramesDir(agentId: string, demoId: string): string | null {
    const root = graphManager.getProjectPathForAgent(agentId);
    if (!root) return null;
    return path.join(root, '.vibisual', VERIFICATION_DEMO_DIR, demoId);
  }

  /**
   * 시연의 프레임을 있는 자리 그대로 가리킨다(⑨-4) — 경로 + 클립 안 시각.
   * 사본을 뜨지 않는다 — 첨부는 지워지지 않고 프레임 경로는 프롬프트 본문으로 나가므로, 사본은 검증마다 못 쓰는 그림만 쌓는다(§9).
   * 원본은 시연 레코드와 수명이 같다(`removeDemoFrames` 가 유일한 회수 지점).
   * 실제로 없는 파일이 하나라도 있으면 시작을 거절한다 — 원래 시연을 줄인 채 판정하면 안 된다.
   */
  function demoFrameRefsForCommand(demo: VerificationDemo): ReturnType<typeof resolveVerificationDemoFrames> {
    return resolveVerificationDemoFrames(demo, demoFramesDir(demo.agentId, demo.id), fs.existsSync);
  }

  /** 시연 하나의 프레임 폴더를 통째로 지운다(레코드가 사라지면 그림도 함께 사라진다). */
  function removeDemoFrames(demo: VerificationDemo): void {
    const dir = demoFramesDir(demo.agentId, demo.id);
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      // 실패해도 레코드는 이미 지워졌다 — 남은 폴더는 고아 파일일 뿐 화면에 영향이 없다.
      logger.warn(`[verify] demo frames rm failed (${demo.id}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * 검증 한 건을 그 탭 큐에 넣는다. 실패 사유는 호출자(REST)가 사용자에게 그대로 돌려준다.
   *
   * 겹쳐 쏘지 않는다 — 그 탭에 안 끝난 명령(사용자가 직접 보낸 것 포함)이 있으면 거절한다.
   * 검증은 앱을 띄우는 일이라 같은 탭에서 둘이 동시에 돌면 서로의 포트를 밟는다.
   */
  const verificationAutomation = new VerificationAutomationService({
    findRun: (id) => graphManager.findVerificationRun(id),
    updateRun: (id, patch) => graphManager.updateVerificationRun(id, patch),
    projectRoot: (agentId) => graphManager.getProjectPathForAgent(agentId),
    isCommandActive: (run) => {
      const sessionId = graphManager.findSessionByAgentId(run.agentId);
      const cmd = sessionId ? commandQueues.get(sessionId)?.find((c) => c.id === run.pendingCommandId && c.subAgentId === run.subAgentId) : undefined;
      return cmd?.status === 'executing';
    },
    changed: () => { broadcastSnapshot(); saveCheckpoint(); },
  });

  async function startVerificationRun(
    agentId: string, subAgentId: string, focus?: string, demoId?: string,
    selectedTarget?: VerificationTarget, expected?: string,
  ): Promise<{ ok: true; run: VerificationRun } | { ok: false; error: string }> {
    const demo = demoId ? graphManager.findVerificationDemo(demoId) : undefined;
    const scopeError = verificationScopeError({ agentId, subAgentId, sub: subAgentManager.getSub(subAgentId), demoId, demo });
    if (scopeError) return { ok: false, error: scopeError };
    if (graphManager.getActiveVerificationRun(subAgentId)) return { ok: false, error: 'already-running' };
    const sessionId = graphManager.findSessionByAgentId(agentId);
    if (!sessionId) return { ok: false, error: 'session-not-found' };
    if (!graphManager.getProjectPathForAgent(agentId)) return { ok: false, error: 'project-not-found' };
    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    const busy = (): boolean => queue!.some((c) => c.subAgentId === subAgentId && isUnfinishedQueuedCommand(c));
    if (busy()) return { ok: false, error: 'session-busy' };
    const target = selectedTarget ?? parseVerificationTarget(demo?.target);
    if (!target) return { ok: false, error: 'verification-target-required' };
    const adapter = getVerificationAutomationAdapter();
    if (!adapter) return { ok: false, error: 'verification-tools-unavailable' };
    const helper = hookHandlerPath ?? codexHookContext?.handlerPath;
    if (!helper || !fs.existsSync(path.join(path.dirname(helper), 'verification-tools.mjs')) || !getAppNodeRuntime().nodeBin) return { ok: false, error: 'verification-bridge-unavailable' };
    const demoFrames = demo ? demoFrameRefsForCommand(demo) : { ok: true as const, frames: [] };
    if (!demoFrames.ok) return { ok: false, error: demoFrames.error };
    const timestamp = Date.now();
    const runId = 'ver-' + timestamp + '-' + randomUUID().slice(0, 8);
    const cmdId = 'cmd-' + timestamp + '-verify-' + randomUUID().slice(0, 8);
    const run: VerificationRun = {
      id: runId, agentId, subAgentId, projectName: graphManager.getAgentProjectName(agentId) ?? '',
      target, focus: focus?.trim().slice(0, VERIFICATION_FOCUS_MAX),
      expected: (expected?.trim() || demo?.expected)?.slice(0, VERIFICATION_DEMO_EXPECTED_MAX),
      recipeSource: target.kind === 'browser' ? 'play-recipe' : 'none',
      recipeLabel: target.kind === 'browser' ? target.url : target.sourceName,
      ...(demo ? { demoId: demo.id, demoLabel: demo.label, procedure: structuredClone(demo.steps), requiredSteps: demo.steps.length } : {}),
      status: 'running', verdict: 'unknown', attempts: [], toolEvents: [], evidence: [],
      commandId: cmdId, pendingCommandId: cmdId, startedAt: timestamp,
    };
    // Reserve the session before awaiting the OS; simultaneous starts cannot open two targets.
    const previous = graphManager.getVerificationRuns(subAgentId);
    graphManager.addVerificationRun(run);
    for (const evicted of previous) if (!graphManager.findVerificationRun(evicted.id)) verificationAutomation.remove(evicted);
    try {
      const available = await adapter.probe(target);
      if (!available.available) throw new Error(available.reason || 'verification-target-unavailable');
      if (busy()) throw new Error('session-busy');
      if (graphManager.findVerificationRun(runId)?.status !== 'running') throw new Error('verification-stopped');
      await verificationAutomation.open(run, demoFrames.frames.map((f) => f.path));
      if (busy()) throw new Error('session-busy');
      if (graphManager.findVerificationRun(runId)?.status !== 'running') throw new Error('verification-stopped');
      const command: QueuedCommand = {
        id: cmdId, text: buildVerificationAutomationPrompt(run, demo, demoFrames.frames.map((f) => f.path)),
        timestamp, subAgentId, status: 'queued',
        ...(demoFrames.frames.length ? { attachments: demoFrames.frames.map((f) => f.path) } : {}),
      };
      queue.push(command);
      processNextCommand(sessionId);
      return { ok: true, run: graphManager.findVerificationRun(runId) ?? run };
    } catch (error) {
      verificationAutomation.close(runId);
      const reason = error instanceof Error ? error.message : String(error);
      const finishedAt = Date.now();
      const current = graphManager.findVerificationRun(runId);
      if (current?.status === 'running') graphManager.updateVerificationRun(runId, { status: 'error', verdict: 'unknown', reason, finishedAt, durationMs: finishedAt - timestamp, pendingCommandId: undefined });
      broadcastSnapshot(); saveCheckpoint();
      return { ok: false, error: reason };
    }
  }

  /**
   * 완료된 명령 1건을 검증에 반영. `setOnComplete` 가 아카이브로 옮기기 전에 호출한다.
   *
   * `pendingCommandId` 대조로 **그 검증이 낸 명령만** 인정한다 — 사용자가 중간에 직접 보낸 명령이
   * 검증 결과로 오인되지 않는다(루프의 같은 규약).
   */
  function advanceVerificationRun(cmd: QueuedCommand): void {
    if (!cmd.subAgentId) return;
    const run = graphManager.getVerificationRuns(cmd.subAgentId).find((r) => r.pendingCommandId === cmd.id);
    if (!run) return;
    if (run.target) {
      if (typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]')) {
        verificationAutomation.close(run.id);
        const finishedAt = Date.now();
        graphManager.updateVerificationRun(run.id, { status: 'stopped', verdict: 'unknown', pendingCommandId: undefined, finishedAt, durationMs: finishedAt - run.startedAt });
      } else {
        verificationAutomation.finish(run.id, 'held', cmd.status === 'error' ? String(cmd.result ?? 'Agent execution failed.') : 'The agent ended without finalizing its evidence-based verdict.');
      }
      return;
    }

    const finishedAt = Date.now();
    const base = {
      pendingCommandId: undefined,
      finishedAt,
      durationMs: Math.max(0, finishedAt - run.startedAt),
    };

    // 사람이 [중지]로 끊은 턴은 통과도 실패도 아니다 — 판정을 지어내지 않는다.
    if (typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]')) {
      graphManager.updateVerificationRun(run.id, { ...base, status: 'stopped', verdict: 'unknown' });
      return;
    }
    if (cmd.status === 'error') {
      graphManager.updateVerificationRun(run.id, {
        ...base,
        status: 'error',
        verdict: 'unknown',
        ...(typeof cmd.result === 'string' ? { reason: cmd.result.slice(0, VERIFICATION_REASON_MAX) } : {}),
      });
      return;
    }

    const parsed = parseVerificationVerdict(typeof cmd.result === 'string' ? cmd.result : '');
    graphManager.updateVerificationRun(run.id, {
      ...base,
      status: 'done',
      verdict: parsed.verdict,
      ...(parsed.reason ? { reason: parsed.reason } : {}),
      attempts: parsed.attempts,
    });
    logger.info(
      `[verify] ${parsed.verdict} agent=${run.agentId} sub=${cmd.subAgentId} attempts=${parsed.attempts.length}`,
    );
  }

  return {
    resolveVerifyRecipe, demoFramesDir, removeDemoFrames, verificationAutomation, startVerificationRun,
    advanceVerificationRun,
  };
}
