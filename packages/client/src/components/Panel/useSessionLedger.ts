import { useCallback, useEffect, useState } from 'react';
import type { SessionLedgerEntry, SessionLedgerEntryKind, SessionLedgerIndex } from '@vibisual/shared';

/** §5.26 (K-b) 사람이 고치는 연산 — `POST /api/insurance/ledger/edit` 의 `op`. */
export type LedgerEditOp = 'add' | 'edit' | 'delete' | 'restore' | 'pin' | 'unpin';

export interface LedgerEditRequest {
  op: LedgerEditOp;
  id?: string;
  kind?: SessionLedgerEntryKind;
  text?: string;
}

export interface SessionLedgerState {
  /** `missing` = 아직 장부가 없다(404) — 빈 장부와 같게 그리고 직접 적기는 열어 둔다. */
  status: 'loading' | 'ready' | 'missing' | 'error';
  index: SessionLedgerIndex | null;
  entries: SessionLedgerEntry[];
  /** 다음 압축 뒤 첫 턴에 실릴 몫(자). 서버가 재주입과 같은 함수로 잰 값. */
  briefChars: number | null;
}

interface LedgerResponse {
  ok: boolean;
  index?: SessionLedgerIndex;
  entries?: SessionLedgerEntry[];
  briefChars?: number;
}

/**
 * 계보 하나의 줄 목록 — 방송에는 색인만 실려(§5.26 (K-c)) 줄은 REST 로 받는다.
 * `version` 은 방송된 색인의 `updatedAt` — 바뀌면 다시 받아 새로 적힌 지시가 열린 창에도 선다.
 */
export function useSessionLedger(
  projectName: string | null,
  lineageId: string | null,
  version: number | undefined,
  owner: { agentId?: string | null; subAgentId?: string | null },
): SessionLedgerState & { reload: () => Promise<void>; edit: (req: LedgerEditRequest) => Promise<boolean> } {
  const [state, setState] = useState<SessionLedgerState>({ status: 'loading', index: null, entries: [], briefChars: null });

  const reload = useCallback(async (): Promise<void> => {
    if (!projectName || !lineageId) {
      setState({ status: 'missing', index: null, entries: [], briefChars: null });
      return;
    }
    try {
      const res = await fetch(`/api/insurance/${encodeURIComponent(projectName)}/ledger/${encodeURIComponent(lineageId)}`);
      if (res.status === 404) {
        setState({ status: 'missing', index: null, entries: [], briefChars: null });
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json() as LedgerResponse;
      setState({
        status: 'ready',
        index: data.index ?? null,
        entries: data.entries ?? [],
        briefChars: typeof data.briefChars === 'number' ? data.briefChars : null,
      });
    } catch {
      setState((prev) => ({ ...prev, status: 'error' }));
    }
  }, [projectName, lineageId]);

  useEffect(() => { void reload(); }, [reload, version]);

  const { agentId, subAgentId } = owner;
  const edit = useCallback(async (req: LedgerEditRequest): Promise<boolean> => {
    if (!projectName || !lineageId) return false;
    // 세션 UUID 로 연 계보(훅 버블)는 서버가 푼 계보 키로 고친다 — UUID 로 적으면 옆에 새 장부가 선다.
    const target = state.index?.lineageId ?? lineageId;
    try {
      const res = await fetch('/api/insurance/ledger/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName,
          lineageId: target,
          ...req,
          ...(req.op === 'add' && agentId ? { agentId } : {}),
          ...(req.op === 'add' && subAgentId ? { subAgentId } : {}),
        }),
      });
      if (!res.ok) return false;
      await reload();
      return true;
    } catch {
      return false;
    }
  }, [projectName, lineageId, state.index, agentId, subAgentId, reload]);

  return { ...state, reload, edit };
}
