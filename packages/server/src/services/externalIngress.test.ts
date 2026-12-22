import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_CONFIG, type AgentConfig } from '@vibisual/shared';
import { externalAgentConfigChanges, isExternalIngress } from './externalIngress.js';

const base: AgentConfig = { ...DEFAULT_AGENT_CONFIG, tools: ['Read', 'Bash'], permissionMode: 'default' };
const changed = (patch: Partial<AgentConfig>, before: AgentConfig = base): string[] => externalAgentConfigChanges(before, { ...before, ...patch });

describe('externalAgentConfigChanges', () => {
  it('lets the settings that do not touch the computer change', () => {
    expect(changed({ model: 'opus', effort: 'high', rules: 'short answers', maxTurns: 3, color: '#fff', thinking: false, maxBudgetUsd: 2 })).toEqual([]);
  });

  it('does not read a default spelled out as a change', () => {
    expect(changed({
      permissionTimeoutPolicy: 'allow', disallowedTools: [], askTools: [], pluginDirs: [], settingSources: [], safeMode: false,
      agentDefinitions: [], executionMode: 'headless', cliKind: 'claude', tools: ['Bash', 'Read'],
    })).toEqual([]);
  });

  it.each<[string, Partial<AgentConfig>]>([
    ['permissionMode', { permissionMode: 'bypassPermissions' }],
    ['permissionTimeoutPolicy', { permissionTimeoutPolicy: 'deny' }],
    ['tools', { tools: ['Read', 'Bash', 'Write'] }],
    ['disallowedTools', { disallowedTools: ['Read'] }],
    ['askTools', { askTools: ['Bash'] }],
    ['mcpServers', { mcpServers: ['chrome'] }],
    ['pluginDirs', { pluginDirs: ['/tmp/plugin'] }],
    ['settingSources', { settingSources: ['project'] }],
    ['safeMode', { safeMode: true }],
    ['agentDefinitions', { agentDefinitions: [{ name: 'a', description: 'b', prompt: 'c' }] as AgentConfig['agentDefinitions'] }],
    ['executionMode', { executionMode: 'interactive-terminal' }],
    ['cliKind', { cliKind: 'shell' }],
    ['provider', { provider: { kind: 'local-llama', modelId: 'm' } }],
    ['cmdProvider', { cmdProvider: { kind: 'codex-cli', modelId: 'm', networkAccess: true } }],
  ])('reports %s', (field, patch) => {
    expect(changed(patch)).toEqual([field]);
  });

  it('reports the removal of a restriction', () => {
    expect(changed({ disallowedTools: undefined, askTools: [] }, { ...base, disallowedTools: ['Bash'], askTools: ['Write'] })).toEqual(['disallowedTools', 'askTools']);
  });

  it('lets a local model be tuned but not given a command to run', () => {
    const local: AgentConfig = { ...base, provider: { kind: 'local-llama', modelId: 'm', tokensIn: 10 } };
    expect(changed({ provider: { kind: 'local-llama', modelId: 'other', contextSize: 8192, tokensIn: 4, assist: { planFirst: true } } }, local)).toEqual([]);
    expect(changed({ provider: { kind: 'local-llama', modelId: 'm', assist: { relayVerifyCommand: 'calc' } } }, local)).toEqual(['provider']);
  });
});

describe('isExternalIngress', () => {
  it('trusts only the mark of the listener', () => {
    const req = (value: string | undefined) => ({ get: (name: string) => (name === 'x-vibisual-ingress' ? value : undefined) });
    expect(isExternalIngress(req('external'))).toBe(true);
    expect(isExternalIngress(req('loopback'))).toBe(false);
    expect(isExternalIngress(req(undefined))).toBe(false);
  });
});
