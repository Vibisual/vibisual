/** 같은 일을 여러 조건으로 돌려 견주는 랩(§5.18). */
import { canPromoteLabResult } from '@vibisual/shared';
import { labAcceptance } from '../labVariant.js';
import type { LabRun, LabVariant, LabVariantConfig, LabResult } from '@vibisual/shared';
import { LAB_TITLE_MAX, LAB_TASK_MAX, LAB_VARIANT_LABEL_MAX, LAB_SUMMARY_MAX, LAB_MAX_VARIANTS, LAB_RUNS_MAX_PER_PROJECT } from '@vibisual/shared';
import { sanitizeLabVariantConfig, sanitizeLabRunOnLoad } from '../graphLoadSanitize.js';
import { idTail } from './graphShared.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type LabRunsHost = Pick<ProjectGraph, 'bumpMutationVersion'>;

export class LabRuns {
  constructor(private readonly graph: LabRunsHost) {}

  /** §5.18 — 에이전트 랩(과제 하나 + 설정 조합 N개 + 그 결과). */
  labRuns = new Map<string, LabRun>();
  /** 랩·변형 id 발급 카운터. 같은 밀리초에 여러 변형을 만들 때 id 가 겹치지 않게 한다. */
  private labIdCounter = 0;

  // ─── §5.18 — 에이전트 랩 (같은 과제를 설정만 바꿔 N벌) ───

  /** §5.18 — **id 발급은 여기서만.** 초기 변형은 있어도 없어도 된다. */
  createLabRun(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    task?: string;
    acceptanceCriteria?: string[];
    baseAgentId?: string;
    variants?: { label?: string; config?: LabVariantConfig }[];
  }): LabRun {
    this.labIdCounter += 1;
    const id = `lab-${Date.now().toString(36)}-${this.labIdCounter.toString(36)}-${idTail()}`;
    const now = Date.now();
    const run: LabRun = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      title: (input.title ?? '').slice(0, LAB_TITLE_MAX),
      task: (input.task ?? '').slice(0, LAB_TASK_MAX),
      variants: (input.variants ?? [])
        .slice(0, LAB_MAX_VARIANTS)
        .map((v, i) => this.newLabVariant(v.label ?? `V${i + 1}`, v.config ?? {})),
      status: 'draft',
      ...(input.acceptanceCriteria ? { acceptanceCriteria: [...input.acceptanceCriteria] } : {}),
      ...(input.baseAgentId ? { baseAgentId: input.baseAgentId } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.labRuns.set(id, run);
    this.pruneLabRuns(run.projectName);
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 변형 한 벌을 만든다. id 는 여기서만 발급한다. */
  private newLabVariant(label: string, config: LabVariantConfig): LabVariant {
    this.labIdCounter += 1;
    return {
      id: `lvar-${Date.now().toString(36)}-${this.labIdCounter.toString(36)}-${idTail()}`,
      label: label.slice(0, LAB_VARIANT_LABEL_MAX) || 'V',
      config: sanitizeLabVariantConfig(config),
    };
  }

  /** 프로젝트당 개수 캡 — 도는 랩은 남기고 끝난 것부터 오래된 순으로 버린다(§9 키 개수 캡). */
  private pruneLabRuns(projectName: string): void {
    const mine = [...this.labRuns.values()].filter((r) => r.projectName === projectName);
    if (mine.length <= LAB_RUNS_MAX_PER_PROJECT) return;
    const idle = mine.filter((r) => r.status !== 'running').sort((a, b) => a.updatedAt - b.updatedAt);
    let over = mine.length - LAB_RUNS_MAX_PER_PROJECT;
    for (const r of idle) {
      if (over <= 0) break;
      if (r.preservePinned === true) continue;
      this.labRuns.delete(r.id);
      over -= 1;
    }
  }

  /** 도는 중에는 과제를 못 바꾼다(표가 무엇을 비교했는지 모르게 된다). 변형 목록은 `setLabVariants` 로만 — 실행 결과를 실수로 지우지 않게 문을 나눈다. */
  updateLabRun(
    id: string,
    updates: Partial<Pick<LabRun, 'x' | 'y' | 'width' | 'height' | 'title' | 'task' | 'acceptanceCriteria' | 'baseAgentId' | 'preservePinned'>>,
  ): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;

    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const v = updates[key];
      if (typeof v === 'number' && Number.isFinite(v)) run[key] = v;
    }
    if (typeof updates.title === 'string') run.title = updates.title.slice(0, LAB_TITLE_MAX);
    if (typeof updates.task === 'string' && run.status !== 'running') {
      run.task = updates.task.slice(0, LAB_TASK_MAX);
    }
    if (updates.acceptanceCriteria && run.status !== 'running') run.acceptanceCriteria = [...updates.acceptanceCriteria];
    if (typeof updates.baseAgentId === 'string') run.baseAgentId = updates.baseAgentId;
    if (typeof updates.preservePinned === 'boolean') run.preservePinned = updates.preservePinned;

    run.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 이미 실행된 변형의 결과는 지키고 설정만 덮는다 — 편집 한 번에 측정값이 사라지면 비교 근거가 없다. */
  setLabVariants(id: string, variants: { id?: string; label?: string; config?: LabVariantConfig }[]): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const byId = new Map(run.variants.map((v) => [v.id, v]));
    const next: LabVariant[] = [];
    for (const incoming of variants.slice(0, LAB_MAX_VARIANTS)) {
      const prev = incoming.id ? byId.get(incoming.id) : undefined;
      if (prev) {
        next.push({
          ...prev,
          label: (incoming.label ?? prev.label).slice(0, LAB_VARIANT_LABEL_MAX) || prev.label,
          config: sanitizeLabVariantConfig(incoming.config ?? prev.config),
        });
      } else {
        next.push(this.newLabVariant(incoming.label ?? `V${next.length + 1}`, incoming.config ?? {}));
      }
    }
    run.variants = next;
    if (run.promotedVariantId && !next.some((v) => v.id === run.promotedVariantId)) {
      delete run.promotedVariantId;
    }
    run.updatedAt = Date.now();
    this.recomputeLabStatus(run);
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 변형 한 벌 추가(패널의 [+ 변형 추가]). 상한을 넘으면 null. */
  addLabVariant(id: string, label: string, config?: LabVariantConfig): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    if (run.variants.length >= LAB_MAX_VARIANTS) return null;
    run.variants.push(this.newLabVariant(label, config ?? {}));
    run.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 변형 한 벌 제거. 만들어진 에이전트·워크트리는 남는다(사람이 만든 작업물을 데려가지 않는다). */
  removeLabVariant(id: string, variantId: string): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const before = run.variants.length;
    run.variants = run.variants.filter((v) => v.id !== variantId);
    if (run.variants.length === before) return run;
    if (run.promotedVariantId === variantId) delete run.promotedVariantId;
    run.updatedAt = Date.now();
    this.recomputeLabStatus(run);
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 워크트리 생성보다 먼저 회차를 예약해 중복 발사와 수용 기준 변경을 막는다. */
  prepareLabVariant(id: string, variantId: string, commandId: string): boolean {
    const run = this.labRuns.get(id);
    const variant = run?.variants.find((v) => v.id === variantId);
    if (!run || !variant || variant.result?.status === 'pending' || variant.result?.status === 'running') return false;
    const now = Date.now();
    if (run.status !== 'running') run.startedAt = now;
    delete run.finishedAt;
    delete variant.agentId;
    delete variant.sessionId;
    delete variant.worktreePath;
    delete variant.worktreeProjectName;
    delete variant.branch;
    variant.result = {
      status: 'pending', commandId, testedConfig: { ...variant.config },
      acceptance: labAcceptance('pending', run.acceptanceCriteria ?? [], []),
    };
    run.updatedAt = now;
    this.recomputeLabStatus(run);
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 실행이 걸린 변형에 카드·워크트리를 붙이고 `pending → running`. */
  attachLabVariantRun(
    id: string,
    variantId: string,
    info: {
      commandId?: string;
      agentId: string;
      sessionId: string;
      worktreeProjectName?: string;
      worktreePath?: string;
      branch?: string;
      startedAt?: number;
    },
  ): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const variant = run.variants.find((v) => v.id === variantId);
    if (!variant) return null;
    if (variant.result?.commandId !== info.commandId || (info.commandId && variant.result?.status !== 'pending')) return null;
    const now = info.startedAt ?? Date.now();
    variant.agentId = info.agentId;
    variant.sessionId = info.sessionId;
    if (info.worktreeProjectName) variant.worktreeProjectName = info.worktreeProjectName;
    if (info.worktreePath) variant.worktreePath = info.worktreePath;
    if (info.branch) variant.branch = info.branch;
    const prepared = variant.result?.status === 'pending' ? variant.result : undefined;
    variant.result = { ...prepared, status: 'running', startedAt: now };
    run.startedAt = run.startedAt ?? now;
    delete run.finishedAt;
    run.updatedAt = now;
    this.recomputeLabStatus(run);
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 명령 완료 콜백(`setOnComplete`)에서만 부른다. 못 읽은 값은 넣지 않는다(§5.18) — `undefined` 필드는 비운 채 둔다. */
  finishLabVariant(
    id: string,
    variantId: string,
    result: Omit<LabResult, 'startedAt'> & { startedAt?: number },
  ): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const variant = run.variants.find((v) => v.id === variantId);
    if (!variant) return null;
    // Git 변경량을 기다리는 동안 중복 완료나 다른 회차로 넘어갈 수 있다.
    if (variant.result?.commandId !== result.commandId || (result.commandId
      && variant.result?.status !== 'running' && variant.result?.status !== 'pending')) return null;
    const now = Date.now();
    const startedAt = result.startedAt ?? variant.result?.startedAt;
    const finishedAt = result.finishedAt ?? now;
    const acceptance = result.acceptance ?? variant.result?.acceptance;
    const merged: LabResult = {
      status: result.status,
      ...(result.commandId ? { commandId: result.commandId } : {}),
      ...(variant.result?.testedConfig ? { testedConfig: variant.result.testedConfig } : {}),
      ...(acceptance ? { acceptance } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      finishedAt,
      ...(startedAt !== undefined ? { durationMs: Math.max(0, finishedAt - startedAt) } : {}),
      ...(result.filesChanged !== undefined ? { filesChanged: result.filesChanged } : {}),
      ...(result.additions !== undefined ? { additions: result.additions } : {}),
      ...(result.deletions !== undefined ? { deletions: result.deletions } : {}),
      ...(result.inputTokens !== undefined ? { inputTokens: result.inputTokens } : {}),
      ...(result.outputTokens !== undefined ? { outputTokens: result.outputTokens } : {}),
      ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
      ...(result.model ? { model: result.model } : {}),
      ...(result.summary ? { summary: result.summary.slice(0, LAB_SUMMARY_MAX) } : {}),
      ...(result.error ? { error: result.error.slice(0, LAB_SUMMARY_MAX) } : {}),
    };
    variant.result = merged;
    run.updatedAt = now;
    this.recomputeLabStatus(run);
    if (run.status === 'done') run.finishedAt = now;
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 승격한 변형을 표에 남긴다(`기본값` 배지). 실제 설정 저장은 호출부가 `setAgentConfig` 로 한다. */
  markLabPromoted(id: string, variantId: string): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    if (!canPromoteLabResult(run.variants.find((v) => v.id === variantId)?.result)) return null;
    run.promotedVariantId = variantId;
    run.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 파생 상태 계산 — 서버만 한다(§3.1). 하나라도 도는 중이면 running, 하나라도 끝났으면 done. */
  private recomputeLabStatus(run: LabRun): void {
    const results = run.variants.map((v) => v.result).filter((r): r is LabResult => r !== undefined);
    if (results.some((r) => r.status === 'running' || r.status === 'pending')) {
      run.status = 'running';
      return;
    }
    run.status = results.length > 0 ? 'done' : 'draft';
  }

  /** 이 에이전트가 어느 랩의 어느 변형인지 역인덱스 — 완료 콜백이 한 번에 찾는다. */
  findLabVariantByAgent(agentId: string): { run: LabRun; variant: LabVariant } | undefined {
    for (const run of this.labRuns.values()) {
      const variant = run.variants.find((v) => v.agentId === agentId);
      if (variant) return { run, variant };
    }
    return undefined;
  }

  /** 삭제. §2.4 preserve-pin 이 걸려 있으면 거절한다(스펙·플레이 버블과 같은 규칙). */
  deleteLabRun(id: string): boolean {
    const run = this.labRuns.get(id);
    if (!run) return false;
    if (run.preservePinned === true) return false;
    const removed = this.labRuns.delete(id);
    if (removed) this.graph.bumpMutationVersion();
    return removed;
  }

  getLabRun(id: string): LabRun | undefined {
    return this.labRuns.get(id);
  }

  getLabRuns(): LabRun[] {
    return [...this.labRuns.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptLabRun(run: LabRun): boolean {
    if (this.labRuns.has(run.id)) return false;
    this.labRuns.set(run.id, sanitizeLabRunOnLoad(run));
    this.graph.bumpMutationVersion();
    return true;
  }
}
