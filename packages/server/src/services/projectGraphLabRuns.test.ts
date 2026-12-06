import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_CONFIG, LAB_MAX_VARIANTS, LAB_RUNS_MAX_PER_PROJECT, type QueuedCommand, type ReviewCheckRecord } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';
import { captureLabCompletion, labAcceptance, labPromotionConfig } from './labVariant.js';

/** §5.18 — 랩 레코드: 상한·결과 보존·상태 파생·재시작 정리·영속 왕복·고정 삭제 거절. */

const PROJECT_CWD = '/tmp/lab-project';

function makeGraph(): { graph: ProjectGraph; projectName: string } {
  const graph = new ProjectGraph();
  const info = graph.registerProject(PROJECT_CWD);
  return { graph, projectName: info.name };
}

function create(graph: ProjectGraph, projectName: string) {
  return graph.createLabRun({
    projectName, x: 0, y: 0, width: 240, height: 150, title: '모델 비교', task: 'Add a README section',
    variants: [{ label: 'opus', config: { model: 'opus' } }, { label: 'sonnet', config: { model: 'sonnet', effort: 'high' } }],
  });
}

describe('LabRun — 변형과 상한', () => {
  it('만들면 draft 이고 변형마다 id 가 붙는다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    expect(run.status).toBe('draft');
    expect(run.variants.map((v) => v.label)).toEqual(['opus', 'sonnet']);
    expect(run.variants.every((v) => /^lvar-/.test(v.id))).toBe(true);
  });

  it(`변형은 ${LAB_MAX_VARIANTS} 벌까지 — 넘치면 추가가 거절된다`, () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    while ((graph.getLabRun(run.id)?.variants.length ?? 0) < LAB_MAX_VARIANTS) graph.addLabVariant(run.id, 'more');
    expect(graph.addLabVariant(run.id, 'over')).toBeNull();
  });

  it(`프로젝트당 ${LAB_RUNS_MAX_PER_PROJECT} 장을 넘기면 끝난 것부터 오래된 순으로 버리고 고정한 것은 남긴다`, () => {
    const { graph, projectName } = makeGraph();
    const pinned = create(graph, projectName);
    graph.updateLabRun(pinned.id, { preservePinned: true });
    for (let i = 0; i < LAB_RUNS_MAX_PER_PROJECT + 2; i += 1) create(graph, projectName);
    const mine = graph.getLabRuns().filter((r) => r.projectName === projectName);
    expect(mine.length).toBeLessThanOrEqual(LAB_RUNS_MAX_PER_PROJECT + 1);
    expect(mine.some((r) => r.id === pinned.id)).toBe(true);
  });
});

describe('LabRun — 실행과 결과', () => {
  it('붙이면 running, 마감하면 done — 상태는 서버가 결과에서 계산한다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    const [a, b] = run.variants;
    graph.attachLabVariantRun(run.id, a!.id, { agentId: 'agent-a', sessionId: 'custom-a', startedAt: 1000 });
    graph.attachLabVariantRun(run.id, b!.id, { agentId: 'agent-b', sessionId: 'custom-b', startedAt: 1000 });
    expect(graph.getLabRun(run.id)?.status).toBe('running');
    expect(graph.findLabVariantByAgent('agent-b')?.variant.id).toBe(b!.id);
    graph.finishLabVariant(run.id, a!.id, { status: 'success', finishedAt: 4000, inputTokens: 10 });
    expect(graph.getLabRun(run.id)?.status).toBe('running');
    graph.finishLabVariant(run.id, b!.id, { status: 'failed', finishedAt: 5000, error: 'boom' });
    const done = graph.getLabRun(run.id)!;
    expect(done.status).toBe('done');
    expect(done.variants[0]?.result).toMatchObject({ status: 'success', durationMs: 3000, inputTokens: 10 });
    // 못 읽은 값은 채우지 않는다(§5.18 측정 없음 ≠ 0).
    expect(done.variants[0]?.result).not.toHaveProperty('outputTokens');
    expect(done.variants[0]?.result).not.toHaveProperty('costUsd');
  });

  it('변형 목록을 고쳐도 이미 잰 결과는 지킨다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    const a = run.variants[0]!;
    graph.attachLabVariantRun(run.id, a.id, { agentId: 'agent-a', sessionId: 'custom-a' });
    graph.finishLabVariant(run.id, a.id, { status: 'success', finishedAt: Date.now() });
    graph.setLabVariants(run.id, [{ id: a.id, label: 'opus renamed', config: { model: 'opus', effort: 'low' } }]);
    const after = graph.getLabRun(run.id)!;
    expect(after.variants).toHaveLength(1);
    expect(after.variants[0]).toMatchObject({ label: 'opus renamed', result: { status: 'success' } });
  });

  it('도는 중에는 과제를 못 바꾼다 — 표가 무엇을 비교했는지 잃지 않게', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    graph.attachLabVariantRun(run.id, run.variants[0]!.id, { agentId: 'agent-a', sessionId: 'custom-a' });
    graph.updateLabRun(run.id, { task: 'something else' });
    expect(graph.getLabRun(run.id)?.task).toBe('Add a README section');
  });

  it('준비 중인 회차는 수용 기준을 고정하고 중복 발사와 다른 명령의 완료를 거절한다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    const variant = run.variants[0]!;
    graph.updateLabRun(run.id, { acceptanceCriteria: ['pnpm test'] });
    expect(graph.prepareLabVariant(run.id, variant.id, 'cmd-lab')).toBe(true);
    expect(graph.prepareLabVariant(run.id, variant.id, 'cmd-other')).toBe(false);
    graph.updateLabRun(run.id, { acceptanceCriteria: ['pnpm build'] });
    expect(run.acceptanceCriteria).toEqual(['pnpm test']);
    expect(variant.result?.acceptance?.criteria).toEqual(['pnpm test']);
    graph.attachLabVariantRun(run.id, variant.id, { agentId: 'a', sessionId: 's', commandId: 'cmd-lab' });
    expect(graph.finishLabVariant(run.id, variant.id, { commandId: 'cmd-other', status: 'success' })).toBeNull();
    expect(variant.result?.status).toBe('running');

    graph.finishLabVariant(run.id, variant.id, { commandId: 'cmd-lab', status: 'stopped' });
    expect(variant.result).toMatchObject({ status: 'stopped', acceptance: { status: 'unverified' } });
    expect(graph.markLabPromoted(run.id, variant.id)).toBeNull();
    graph.prepareLabVariant(run.id, variant.id, 'cmd-retry');
    expect(graph.finishLabVariant(run.id, variant.id, { commandId: 'cmd-lab', status: 'success' })).toBeNull();
    graph.finishLabVariant(run.id, variant.id, { commandId: 'cmd-retry', status: 'failed', error: 'worktree unavailable' });
    expect(variant.result).toMatchObject({ status: 'failed', acceptance: { status: 'unverified', criteria: ['pnpm test'], checks: [] } });
    expect(variant.result).not.toHaveProperty('durationMs');
  });

  it('완료 배치에서 랩에 발사한 명령의 근거만 수집하고 실행 당시의 설정을 승격한다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    const variant = run.variants[0]!;
    graph.updateLabRun(run.id, { acceptanceCriteria: ['pnpm test'] });
    graph.prepareLabVariant(run.id, variant.id, 'cmd-lab');
    graph.attachLabVariantRun(run.id, variant.id, { agentId: 'agent', sessionId: 'custom', commandId: 'cmd-lab' });
    const task: QueuedCommand = { id: 'cmd-lab', text: run.task, timestamp: 1, status: 'completed', subAgentId: 'sub-lab', inputTokens: 30 };
    const other: QueuedCommand = { ...task, id: 'cmd-other', status: 'error', inputTokens: 99, subAgentId: 'sub-other' };
    const capture = (cmd: QueuedCommand, criteria: string[]): ReviewCheckRecord[] => {
      expect([cmd.id, cmd.subAgentId, criteria]).toEqual(['cmd-lab', 'sub-lab', ['pnpm test']]);
      return [{ source: 'shell', recordId: 'test', command: 'pnpm test', at: 1, exitCode: 0, status: 'passed' }];
    };
    expect(captureLabCompletion(variant.result, [other], capture)).toBeUndefined();
    const completion = captureLabCompletion(variant.result, [task, other], capture)!;
    const { command, status, acceptance } = completion;
    graph.finishLabVariant(run.id, variant.id, { status, acceptance, commandId: command.id, inputTokens: command.inputTokens });
    graph.setLabVariants(run.id, [{ id: variant.id, config: { model: 'different' } }]);
    const updated = graph.getLabRun(run.id)!.variants[0]!;
    expect(updated.result).toMatchObject({ status: 'success', inputTokens: 30, acceptance: { status: 'passed' }, testedConfig: { model: 'opus' } });
    expect(updated.config.model).toBe('different');
    expect(labPromotionConfig(DEFAULT_AGENT_CONFIG, updated.result)?.model).toBe('opus');
    expect(captureLabCompletion(updated.result, [task], capture)).toBeUndefined();
  });

  it('고정한 랩은 지워지지 않는다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    graph.updateLabRun(run.id, { preservePinned: true });
    expect(graph.deleteLabRun(run.id)).toBe(false);
    graph.updateLabRun(run.id, { preservePinned: false });
    expect(graph.deleteLabRun(run.id)).toBe(true);
  });
});

describe('LabRun — 영속', () => {
  it('체크포인트 왕복에서 변형·결과·승격 표시가 그대로 돌아오고, 돌던 변형은 stopped 로 내려온다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    const [a, b] = run.variants;
    const criteria = ['pnpm test'];
    const checks: ReviewCheckRecord[] = [{ source: 'shell', recordId: 'test', command: 'pnpm test', at: 1, exitCode: 0, status: 'passed' }];
    graph.updateLabRun(run.id, { acceptanceCriteria: criteria });
    graph.prepareLabVariant(run.id, a!.id, 'cmd-a');
    graph.attachLabVariantRun(run.id, a!.id, { agentId: 'agent-a', sessionId: 'custom-a', commandId: 'cmd-a' });
    graph.finishLabVariant(run.id, a!.id, { commandId: 'cmd-a', status: 'success', acceptance: labAcceptance('success', criteria, checks) });
    graph.attachLabVariantRun(run.id, b!.id, { agentId: 'agent-b', sessionId: 'custom-b' });
    graph.markLabPromoted(run.id, a!.id);

    const fresh = new ProjectGraph();
    fresh.registerProject(PROJECT_CWD);
    fresh.restoreFromCheckpoint(graph.toProjectCheckpoint(projectName));
    const back = fresh.getLabRun(run.id)!;
    expect(back.task).toBe('Add a README section');
    expect(back.promotedVariantId).toBe(a!.id);
    expect(back.acceptanceCriteria).toEqual(criteria);
    expect(back.variants[0]?.result?.acceptance).toEqual({ status: 'passed', criteria, checks });
    expect(back.variants.map((v) => v.result?.status)).toEqual(['success', 'stopped']);
    expect(back.status).toBe('done');
  });

  it('구형 success는 당시 승격과 측정값만 복원하고 현재 기준으로 재판정하지 않는다', () => {
    const { graph, projectName } = makeGraph();
    const run = create(graph, projectName);
    const variant = run.variants[0]!;
    const cp = graph.toProjectCheckpoint(projectName);
    cp.labRuns = [{ ...run, status: 'done', promotedVariantId: variant.id,
      variants: [{ ...variant, result: { status: 'success', summary: 'Tests passed', inputTokens: 14 } }] }];
    const fresh = new ProjectGraph();
    fresh.restoreFromCheckpoint(cp);
    fresh.updateLabRun(run.id, { acceptanceCriteria: ['pnpm test'] });
    const record = fresh.getLabRun(run.id)!;
    expect(record.variants[0]?.result).toEqual({ status: 'success', summary: 'Tests passed', inputTokens: 14 });
    expect(record.promotedVariantId).toBe(variant.id);
    expect(fresh.markLabPromoted(run.id, variant.id)).toBeNull();
  });
});
