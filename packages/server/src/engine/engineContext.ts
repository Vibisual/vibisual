/** 경로 묶음들이 함께 쓰는 서버의 상태와 손잡이. 묶음은 자기가 쓰는 것만 `Pick` 으로 받는다. */
import type { QueuedCommand, AgentConfig } from '@vibisual/shared';
import { OrchestraResultCollector } from '../services/orchestraResultCollector.js';
import type { DispatchJobRegistry } from '../services/taskEdgeDispatchJobs.js';

export interface EngineContext {
  readonly port: number;
  readonly commandQueues: Map<string, QueuedCommand[]>;
  readonly dispatchJobs: DispatchJobRegistry;
  readonly orchestraResults: OrchestraResultCollector;
  readonly orchestraTurnConfigs: Map<string, { agentId: string; commandId: string; config: AgentConfig; }>;
  readonly configTrimTurnConfigs: Map<string, { agentId: string; commandId: string; config: AgentConfig; }>;
  readonly processNextCommand: (sessionId: string) => void;
  readonly broadcastSnapshot: () => void;
  readonly cancelOrchestraWork: (runId: string, reason: string) => void;
  readonly saveCheckpoint: (opts?: { dirtyOnly?: boolean; projectNames?: readonly string[] }) => void;
  readonly scheduleCheckpoint: () => void;
}
