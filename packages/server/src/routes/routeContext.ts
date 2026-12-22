/** 경로 묶음들이 함께 쓰는 서버의 상태와 손잡이. 묶음은 자기가 쓰는 것만 `Pick` 으로 받는다. */
import express from 'express';
import type { QueuedCommand, ClaudeAuthStatus } from '@vibisual/shared';
import { type OrchestraCheck } from '../services/orchestraRuntime.js';
import type { ClaudeSetupState, CodexSetupState, CodexAuthStatus } from '@vibisual/shared';

export interface RouteContext {
  readonly isWithinOpenableRoots: (resolved: string, extraRoots?: string[]) => boolean;
  readonly commandQueues: Map<string, QueuedCommand[]>;
  readonly currentOrchestraReadiness: () => { claudeSetup: ClaudeSetupState | undefined; claudeAuth: ClaudeAuthStatus | undefined; codexSetup: CodexSetupState | undefined; codexAuth: CodexAuthStatus | undefined; };
  readonly respondOrchestraCheck: (res: express.Response, check: Extract<OrchestraCheck, { ok: false }>) => void;
  readonly processNextCommand: (sessionId: string) => void;
  readonly respondNoProjectFolder: (res: express.Response, where: string) => void;
  readonly broadcastSnapshot: () => void;
  readonly isReadOnlyHookAgentId: (agentId: string) => boolean;
  readonly runGit: (cwd: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
  readonly enqueueAgentCommand: (agentId: string, text: string, idTag: string, subAgentId?: string, commandId?: string) => boolean;
  readonly saveCheckpoint: (opts?: { dirtyOnly?: boolean; projectNames?: readonly string[] }) => void;
  readonly scheduleCheckpoint: () => void;
}
