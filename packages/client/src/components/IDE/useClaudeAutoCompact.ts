import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import type { AgentAutoCompact, AutoCompactWindow, ClaudeAutoCompactState } from '@vibisual/shared';

/** §4 상태바 자동 압축 칸 — 어느 창에서든 설정이 바뀌면 올라가고, 떠 있는 칸이 다시 읽는다. */
export const useClaudeAutoCompactRev = create<{ rev: number; bump: () => void }>((set) => ({
  rev: 0,
  bump: () => set((s) => ({ rev: s.rev + 1 })),
}));

export type AutoCompactSaveError = 'settings-unreadable' | 'write-failed';

/** `own` 은 이 에이전트만의 값(`null` = 공통을 따름), 나머지는 공통이다. */
export type AutoCompactChange =
  | { window?: AutoCompactWindow; enabled?: boolean; own?: undefined }
  | { own: AgentAutoCompact | null };

export interface ClaudeAutoCompactHandle {
  /** 묻는 중 `null`, 실패 `'failed'` — 실패를 CLI 기본값으로 채우면 설정 파일을 덮은 거짓말이 된다. */
  state: ClaudeAutoCompactState | 'failed' | null;
  /** 저장한 뒤의 상태를 싣는다. 실패하면 이유를 돌려준다. */
  save: (change: AutoCompactChange) => Promise<AutoCompactSaveError | null>;
}

function isState(data: unknown): data is ClaudeAutoCompactState {
  return typeof data === 'object' && data !== null && typeof (data as ClaudeAutoCompactState).effectiveWindow === 'number';
}

/**
 * 그 모델에 걸리는 자동 압축 설정(`GET·PUT /api/claude-auto-compact`). `refresh` 가 바뀌면 값을 남겨 둔 채 다시 읽는다
 * — 터미널에서 친 `/autocompact` 는 우리에게 알려 오지 않는다.
 */
export function useClaudeAutoCompact(input: {
  enabled: boolean;
  agentId: string;
  model: string | undefined;
  refresh: string;
}): ClaudeAutoCompactHandle {
  const { enabled, agentId, model, refresh } = input;
  const rev = useClaudeAutoCompactRev((s) => s.rev);
  const [held, setHeld] = useState<{ key: string; value: ClaudeAutoCompactState | 'failed' } | null>(null);
  const active = enabled && !!model;
  const key = `${agentId}|${model ?? ''}`;

  useEffect(() => {
    if (!active) return;
    let alive = true;
    fetch(`/api/claude-auto-compact?${new URLSearchParams({ agentId, model: model ?? '' }).toString()}`)
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : Promise.reject(new Error(String(r.status)))))
      .then((data) => { if (alive) setHeld({ key, value: isState(data) ? data : 'failed' }); })
      .catch(() => { if (alive) setHeld({ key, value: 'failed' }); });
    return () => { alive = false; };
  }, [active, agentId, model, key, rev, refresh]);

  const save = useCallback(async (change: AutoCompactChange): Promise<AutoCompactSaveError | null> => {
    try {
      const res = await fetch('/api/claude-auto-compact', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, model, ...change }),
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) return (data as { error?: string } | null)?.error === 'settings-unreadable' ? 'settings-unreadable' : 'write-failed';
      if (isState(data)) setHeld({ key, value: data });
      return null;
    } catch {
      return 'write-failed';
    }
  }, [agentId, model, key]);

  return { state: active && held?.key === key ? held.value : null, save };
}
