import type { AgentConfig, BubbleData, SubAgent } from '@vibisual/shared';
import type { IsolatedServer } from './isolatedServer.testHelpers.js';

export interface AgentFixture { agentId: string; sessionId: string }

/** 임시 프로젝트를 화면이 여는 것과 같은 경로로 연다. */
export async function openProject(server: IsolatedServer, folder = server.sandbox.project): Promise<{ name: string; path: string }> {
  const { status, body } = await server.request<{ project: { name: string; path: string } }>('POST', '/api/projects/open-path', { path: folder });
  if (status !== 200) throw new Error(`open-path failed: ${status} ${JSON.stringify(body)}`);
  return body.project;
}

export async function createAgent(server: IsolatedServer, label: string): Promise<AgentFixture> {
  const { status, body } = await server.request<{ agent: BubbleData }>('POST', '/api/create-custom-agent', { label, x: 10, y: 20 });
  if (status !== 200) throw new Error(`create-custom-agent failed: ${status} ${JSON.stringify(body)}`);
  return { agentId: body.agent.id, sessionId: body.agent.path };
}

export async function createSession(server: IsolatedServer, agentId: string): Promise<string> {
  const { status, body } = await server.request<{ subAgent: SubAgent }>('POST', `/api/subagents/${agentId}`, {});
  if (status !== 200) throw new Error(`subagents failed: ${status} ${JSON.stringify(body)}`);
  return body.subAgent.id;
}

export async function readConfig(server: IsolatedServer, agentId: string): Promise<AgentConfig> {
  const { body } = await server.request<{ config: AgentConfig }>('GET', `/api/agent-config/${agentId}`);
  return body.config;
}
