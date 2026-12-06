type SubmissionListener = (agentId: string, sessionId: string | null) => void;
const listeners = new Set<SubmissionListener>();

/** Queue snapshots also contain restored history. Only this renderer's send action moves its stream. */
export function notifyCommandSubmission(agentId: string, sessionId: string | null): void {
  for (const listener of listeners) listener(agentId, sessionId);
}

export function observeCommandSubmission(listener: SubmissionListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
