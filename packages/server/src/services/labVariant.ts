import {
  LAB_RULES_BEGIN, LAB_RULES_END, canPromoteLabResult, type AgentConfig, type LabAcceptance,
  type LabResult, type LabResultStatus, type LabVariant, type QueuedCommand, type ReviewCheckRecord,
} from '@vibisual/shared';
import { wrappedReviewCommand } from './reviewEvidence.js';

/**
 * §5.18 — 변형 하나의 설정 조립. 기준 config 전량을 스프레드한 위에 변형 축만 덮는다.
 * 부분 페이로드를 저장하면 나머지 필드(도구·스킬 등)가 날아가므로 랩의 두 쓰기 경로(실행 스폰 · 승격)는 늘 이 함수를 지난다.
 */
export function mergeLabVariantConfig(base: AgentConfig, variant: Pick<LabVariant, 'config'>, extraRules?: string): AgentConfig {
  const cfg = variant.config;
  const rules = (() => {
    const existing = (base.rules ?? '').replace(new RegExp(`${LAB_RULES_BEGIN}[\\s\\S]*?${LAB_RULES_END}\\n?`, 'g'), '');
    if (extraRules === undefined) return existing;
    return existing.trim() ? `${extraRules}\n\n${existing}` : extraRules;
  })();
  return {
    ...base,
    ...(cfg.model ? { model: cfg.model } : {}),
    ...(cfg.effort ? { effort: cfg.effort } : {}),
    ...(cfg.permissionMode ? { permissionMode: cfg.permissionMode } : {}),
    ...(cfg.maxTurns !== undefined ? { maxTurns: cfg.maxTurns } : {}),
    ...(extraRules !== undefined ? { rules } : {}),
  };
}

export function labResultStatus(command: Pick<QueuedCommand, 'status' | 'result' | 'stopReason'>): LabResultStatus {
  if (command.status === 'queued') return 'pending';
  if (command.status === 'executing') return 'running';
  if (command.stopReason === 'cancelled' || (!command.stopReason && command.result?.startsWith('[Stopped by user]'))) {
    return 'stopped';
  }
  if (command.status === 'error') return 'failed';
  return command.stopReason && command.stopReason !== 'end_turn' ? 'stopped' : 'success';
}

export function labPromotionConfig(base: AgentConfig, result?: LabResult): AgentConfig | undefined {
  if (!result?.testedConfig || !canPromoteLabResult(result)) return;
  return mergeLabVariantConfig(base, { config: result.testedConfig });
}

export function captureLabCompletion(
  result: LabResult | undefined, done: readonly QueuedCommand[],
  captureChecks: (command: QueuedCommand, criteria: string[]) => ReviewCheckRecord[],
): { command: QueuedCommand; status: LabResultStatus; acceptance: LabAcceptance } | undefined {
  if (result?.status !== 'running') return;
  const command = done.find((entry) => entry.id === result.commandId);
  if (!command || (command.status !== 'completed' && command.status !== 'error')) return;
  const criteria = result.acceptance?.criteria ?? [];
  const status = labResultStatus(command);
  return { command, status, acceptance: labAcceptance(status, criteria, captureChecks(command, criteria)) };
}

export function labAcceptance(execution: LabResultStatus, criteria: readonly string[], checks: readonly ReviewCheckRecord[]): LabAcceptance {
  const result: LabAcceptance = { status: 'unverified', criteria: [...criteria], checks: [...checks] };
  const finished = execution === 'success' || execution === 'failed';
  const latest = new Map<string, Pick<ReviewCheckRecord, 'at' | 'status'>>();
  for (const check of checks) {
    if (criteria.length && check.source !== 'shell') continue;
    const wrapped = check.source === 'shell' ? wrappedReviewCommand(check.command) : undefined;
    const keys = criteria.length ? [check.command, wrapped] : [`${check.source}/${wrapped ?? check.command}`];
    for (const command of keys) {
      if (!command) continue;
      const previous = latest.get(command);
      if (!previous || check.at > previous.at) {
        latest.set(command, check);
      } else if (check.at === previous.at && check.status !== previous.status) {
        // Millisecond timestamps cannot order conflicting attempts.
        latest.set(command, { at: check.at, status: 'unverified' });
      }
    }
  }
  if (!criteria.length) {
    if (finished && [...latest.values()].some((check) => check.status === 'failed')) result.status = 'failed';
    return result;
  }
  const missing = criteria.filter((command) => !latest.has(command));
  if (missing.length) result.missingCriteria = missing;
  if (!finished) return result;
  const outcomes = criteria.map((command) => latest.get(command)?.status);
  if (outcomes.includes('failed')) result.status = 'failed';
  else if (execution === 'success' && outcomes.every((status) => status === 'passed')) result.status = 'passed';
  return result;
}
