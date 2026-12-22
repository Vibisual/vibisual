/** 시연 검증 실행과 기록. */
import type { VerificationRun, VerificationDemo } from '@vibisual/shared';
import { isReadOnlyHookAgent, VERIFICATION_RUNS_MAX_PER_SESSION } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { API_BASE } from './storeRequests.js';
import type { VerificationTarget, VerificationDemoStep } from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

export interface VerificationSlice {
  /** 검증 시작 — 그 탭 큐에 `/verify` 한 건이 나간다. 실패 사유 문자열(성공이면 null). */
  /**
   * §5.5 #17-35 — 검증 시작. 성공하면 그 검증의 id 를 함께 돌려준다 — ⑩ 화면 녹화가 **어느 줄에**
   * 붙을지를 그 id 로 정하기 때문이다(실패는 사유 문자열).
   */
  startVerification: (input: { agentId: string; subAgentId: string; target: VerificationTarget; expected?: string; focus?: string; demoId?: string }) => Promise<{ ok: true; runId: string } | { ok: false; error: string }>;
  /**
   * 시연 레코드를 만든다(그림 없이). 성공하면 그 시연, 실패하면 사유 문자열.
   * 그림은 이어서 `uploadVerificationDemoFrame` 이 한 장씩 붙인다(⑨ REST 규약).
   */
  createVerificationDemo: (input: {
    agentId: string;
    subAgentId: string;
    label: string;
    sourceName: string;
    steps: VerificationDemoStep[];
    target?: VerificationTarget;
    expected?: string;
    durationMs: number;
  }) => Promise<VerificationDemo | string>;
  /** 시연에 프레임 한 장 추가. 붙었으면 true. */
  uploadVerificationDemoFrame: (demoId: string, file: File, atMs: number) => Promise<boolean>;
  /** 시연 한 건 삭제(레코드+그림). */
  deleteVerificationDemo: (demoId: string) => Promise<void>;
  /** 도는 검증을 목록에서 닫는다(그 턴 자체의 중지는 기존 [중지] 버튼). */
  stopVerification: (runId: string) => Promise<void>;
  /** 실패·보류 사유를 그대로 그 탭의 다음 프롬프트로 보낸다. */
  reworkVerification: (runId: string) => Promise<void>;
  /** 검증 한 줄 삭제. */
  deleteVerificationRun: (runId: string) => Promise<void>;
}

export const createVerificationSlice = (set: SetGraph, get: GetGraph): VerificationSlice => ({
  createVerificationDemo: async (input) => {
    // §5.5 #17-29 — 시연은 그 버블에 명령을 실어 보내기 위한 재료다. 훅 버블에는 만들지 않는다.
    if (isReadOnlyHookAgent(get().agents.find((a) => a.id === input.agentId))) return 'read-only';
    try {
      const res = await fetch(`${API_BASE}/api/verification-demos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; demo?: VerificationDemo };
      if (!data.ok || !data.demo) return data.error ?? 'failed';
      return data.demo;
    } catch {
      return 'network';
    }
  },
  uploadVerificationDemoFrame: async (demoId, file, atMs) => {
    try {
      const fd = new FormData();
      fd.append('image', file);
      // multer 는 파일 뒤의 텍스트 필드를 문자열로 준다 — 서버가 Number() 로 되돌린다.
      fd.append('atMs', String(Math.max(0, Math.round(atMs))));
      const res = await fetch(`${API_BASE}/api/verification-demos/${encodeURIComponent(demoId)}/frames`, {
        method: 'POST',
        body: fd,
      });
      const data = (await res.json()) as { ok?: boolean };
      return data.ok === true;
    } catch {
      return false;
    }
  },
  deleteVerificationDemo: async (demoId) => {
    await requestNotify(`${API_BASE}/api/verification-demos/${encodeURIComponent(demoId)}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  },
  startVerification: async (input) => {
    // §5.5 #17-29 — 검증은 그 탭 큐에 명령을 넣는 입력구다. 훅 버블에는 걸지 않는다
    //   (서버도 같은 술어로 거절 — 화면이 앞서가 "시작된 것처럼" 보이지 않게 여기서 먼저 끊는다).
    if (isReadOnlyHookAgent(get().agents.find((a) => a.id === input.agentId))) return { ok: false, error: 'read-only' };
    try {
      const res = await fetch(`${API_BASE}/api/verification-runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: input.agentId,
          subAgentId: input.subAgentId,
          target: input.target,
          ...(input.expected ? { expected: input.expected } : {}),
          ...(input.focus ? { focus: input.focus } : {}),
          ...(input.demoId ? { demoId: input.demoId } : {}),
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; run?: VerificationRun };
      // 조용한 무동작 ❌ — 왜 안 됐는지를 호출자가 화면에 적을 수 있게 사유를 돌려준다.
      if (!data.ok || !data.run?.id) return { ok: false, error: data.error ?? 'failed' };
      const run = data.run;
      // HTTP/IPC 응답이 snapshot 보다 먼저 올 수 있다. 서버가 만든 실물을 먼저 보충해야
      // 녹화 호스트가 "실행이 사라졌다"고 오인해 즉시 멈추지 않는다. 이미 받은 최신 상태는 유지한다.
      set((s) => {
        const runs = s.verificationRuns[run.subAgentId] ?? [];
        if (runs.some((existing) => existing.id === run.id)) return s;
        return {
          verificationRuns: {
            ...s.verificationRuns,
            [run.subAgentId]: [run, ...runs].slice(0, VERIFICATION_RUNS_MAX_PER_SESSION),
          },
        };
      });
      return { ok: true, runId: run.id };
    } catch {
      return { ok: false, error: 'network' };
    }
  },
  stopVerification: async (runId) => {
    await requestNotify(`${API_BASE}/api/verification-runs/${encodeURIComponent(runId)}/stop`, 'POST');
  },
  reworkVerification: async (runId) => {
    await requestNotify(`${API_BASE}/api/verification-runs/${encodeURIComponent(runId)}/rework`, 'POST');
  },
  deleteVerificationRun: async (runId) => {
    await requestNotify(`${API_BASE}/api/verification-runs/${encodeURIComponent(runId)}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  },
});
