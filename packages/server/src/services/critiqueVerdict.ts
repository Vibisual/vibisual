/** 감시자의 답에서 판정과 증거를 읽는다(§5.3 #10-3). 밖의 상태를 쓰지 않는 순수 함수다. */
import type { VerificationAttempt, VerificationKind, VerificationVerdict } from '@vibisual/shared';

/**
 * §5.3 #10-3 — Watcher 응답에서 구조화 판정 + 검증 증거를 뽑는다. 판정 불명을 승인처럼 흘려보내지 않는다(fail-open ❌).
 * - `attempts`(실행 명령 + exit code)만이 증거다. 증거 없는 `approve` 는 **`held`(보류)** 다.
 * - 키워드 폴백은 하위호환으로 두되 폴백 approve 도 증거가 없어 `held`. `reject` 는 폴백도 인정한다(막는 쪽으로 틀리는 것은 안전).
 */
export function parseCritiqueVerdict(text: string): {
  verdict: VerificationVerdict;
  reason?: string;
  attempts: Array<Omit<VerificationAttempt, 'id' | 'ok'>>;
} {
  const empty: Array<Omit<VerificationAttempt, 'id' | 'ok'>> = [];
  if (!text || typeof text !== 'string') return { verdict: 'held', attempts: empty };

  // 1) 구조화 블록 우선 — 펜스 여부와 무관하게 가장 바깥 { … } 후보를 훑는다.
  for (const raw of extractJsonObjectCandidates(text)) {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { continue; }
    if (!parsed || typeof parsed !== 'object') continue;
    const obj = parsed as Record<string, unknown>;
    const v = typeof obj.verdict === 'string' ? obj.verdict.toLowerCase() : '';
    if (v !== 'approve' && v !== 'reject') continue;
    const reason = typeof obj.reason === 'string' ? obj.reason.slice(0, 500) : undefined;
    const attempts = parseVerificationAttempts(obj.attempts);
    if (v === 'reject') return { verdict: 'reject', reason, attempts };
    // approve 는 증거가 있어야 승인이다.
    if (attempts.length === 0) {
      return { verdict: 'held', reason: reason ?? 'approve without evidence', attempts };
    }
    return { verdict: 'approve', reason, attempts };
  }

  // 2) 하위호환 키워드 폴백 — reject 만 인정한다.
  const upper = text.toUpperCase();
  const hasReject = /\b(REJECT|REWORK|NEEDS?[- ]?REWORK|FAIL(ED)?|NG\b)/.test(upper);
  const hasApprove = /\b(APPROVE[D]?|LGTM|PASS(ED)?|OK\b|ACCEPT(ED)?)/.test(upper);
  if (hasReject && !hasApprove) return { verdict: 'reject', attempts: empty };
  // approve 로 보이든 판정 불명이든, 증거가 없으므로 보류다.
  return { verdict: 'held', attempts: empty };
}

/** 텍스트에서 균형 잡힌 최상위 `{ … }` 후보들을 뽑는다(펜스·주변 산문 허용). */
function extractJsonObjectCandidates(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth++; continue; }
    if (ch === '}') {
      depth--;
      if (depth === 0 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; }
      if (depth < 0) depth = 0;
    }
  }
  // 뒤에 나온 것(= 보통 결론부)을 먼저 본다.
  return out.reverse();
}

/** 판정 응답의 `attempts` 배열을 검증 증거로 정규화. exitCode 가 숫자가 아니면 버린다. */
function parseVerificationAttempts(input: unknown): Array<Omit<VerificationAttempt, 'id' | 'ok'>> {
  if (!Array.isArray(input)) return [];
  const kinds: VerificationKind[] = ['build', 'typecheck', 'test', 'run', 'custom'];
  const out: Array<Omit<VerificationAttempt, 'id' | 'ok'>> = [];
  for (const item of input.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const command = typeof o.command === 'string' ? o.command.trim().slice(0, 400) : '';
    if (!command) continue;
    // exitCode 가 없거나 숫자가 아니면 증거로 인정하지 않는다 — "돌렸는데 결과는 모르겠다"는 증거가 아니다.
    if (typeof o.exitCode !== 'number' || !Number.isFinite(o.exitCode)) continue;
    const kindRaw = typeof o.kind === 'string' ? (o.kind.toLowerCase() as VerificationKind) : 'custom';
    out.push({
      kind: kinds.includes(kindRaw) ? kindRaw : 'custom',
      command,
      exitCode: Math.trunc(o.exitCode),
      revision: typeof o.revision === 'string' ? o.revision.slice(0, 80) : undefined,
      startedAt: typeof o.startedAt === 'number' ? o.startedAt : Date.now(),
      durationMs: typeof o.durationMs === 'number' ? o.durationMs : undefined,
      detail: typeof o.detail === 'string' ? o.detail.slice(0, 2000) : undefined,
    });
  }
  return out;
}
