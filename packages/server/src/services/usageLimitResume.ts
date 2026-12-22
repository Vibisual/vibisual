import type { RequestHandler } from 'express';
import { API_CREDIT_CONTINUE_PROMPT, isUnfinishedQueuedCommand, type QueuedCommand } from '@vibisual/shared';

/** 한도로 멈춘 세션 하나. `sessionId` 는 명령 큐의 키(버블의 세션)다. */
export interface UsageLimitedSessionRef {
  agentId: string;
  sessionId: string;
  subAgentId: string;
}

interface UsageLimitResumeDependencies {
  /** 배지의 `limited` 를 센 순회가 낸 목록 — 따로 고르면 버튼의 숫자와 잇는 대상이 갈린다. */
  listLimited: (project: string) => UsageLimitedSessionRef[];
  /** 우리가 명령을 넣는 버블인가(훅 버블·CMD 버블은 아니다). */
  canResume: (ref: UsageLimitedSessionRef) => boolean;
  queueOf: (sessionId: string) => readonly QueuedCommand[];
  acknowledge: (subAgentIds: string[]) => void;
  /** 큐에 넣기만 한다. 내보내기는 `dispatch` 가 큐마다 한 번 한다. */
  enqueue: (sessionId: string, command: QueuedCommand) => void;
  dispatch: (sessionId: string) => void;
  publish: () => void;
  logInfo: (message: string) => void;
  logError: (message: string, error: unknown) => void;
}

/**
 * §5.5 #17-47 (J) — 이 프로젝트에서 한도로 멈춘 세션 전부에 이어가기 지시를 한 건씩 넣는다.
 * 표식은 넣기 **전에** 전부 걷는다 — 동시 가동 상한에 걸려 기다리는 세션이 남아 있으면 버튼이 다시 떠 두 번 보내게 된다.
 */
export function createUsageLimitResumeHandler(deps: UsageLimitResumeDependencies): RequestHandler {
  return (req, res): void => {
    try {
      const raw = (req.body as { project?: unknown } | undefined)?.project;
      const project = typeof raw === 'string' ? raw.trim() : '';
      if (!project) { res.status(400).json({ ok: false, error: 'project required' }); return; }

      const refs = deps.listLimited(project);
      // 기다리는 명령이 이미 있으면 그 명령이 대화를 잇는다 — 이어가기를 더 얹지 않는다.
      const targets = refs.filter((ref) => deps.canResume(ref)
        && !deps.queueOf(ref.sessionId).some((c) => c.subAgentId === ref.subAgentId && isUnfinishedQueuedCommand(c)));
      if (refs.length > 0) {
        deps.acknowledge(refs.map((ref) => ref.subAgentId));
        const now = Date.now();
        for (const ref of targets) {
          deps.enqueue(ref.sessionId, {
            id: `cmd-${now}-resume-${ref.subAgentId}`,
            text: API_CREDIT_CONTINUE_PROMPT,
            timestamp: now,
            subAgentId: ref.subAgentId,
            status: 'queued',
            // 사람이 친 글이 아니다 — 세션 장부에 지시로 적히지 않게 한다(§5.26 (K-a)).
            agentIngress: true,
          });
        }
        for (const sessionId of new Set(targets.map((ref) => ref.sessionId))) deps.dispatch(sessionId);
        deps.publish();
        deps.logInfo(`[usage-limit] resume project=${project}: ${targets.length} of ${refs.length} session(s)`);
      }
      res.json({ ok: true, resumed: targets.map((ref) => ref.subAgentId), skipped: refs.length - targets.length });
    } catch (err) {
      deps.logError('POST /api/usage-limit-resume failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  };
}
