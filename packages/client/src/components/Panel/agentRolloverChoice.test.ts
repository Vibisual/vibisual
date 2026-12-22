import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLLOVER_CHOICES,
  agentRolloverChoiceOf,
  agentRolloverValueOf,
  withAgentRolloverPayload,
} from './agentRolloverChoice.js';

describe('agentRolloverChoice', () => {
  it('round-trips the three values', () => {
    for (const c of AGENT_ROLLOVER_CHOICES) expect(agentRolloverChoiceOf(agentRolloverValueOf(c))).toBe(c);
    expect(agentRolloverChoiceOf(undefined)).toBe('follow');
  });

  it('sends null for follow so the server drops an earlier override', () => {
    const body = JSON.parse(JSON.stringify(withAgentRolloverPayload({ model: 'x', sessionRollover: undefined }, 'follow')));
    expect(body).toEqual({ model: 'x', sessionRollover: null });
    expect(withAgentRolloverPayload({ sessionRollover: true }, 'off').sessionRollover).toBe(false);
    expect(withAgentRolloverPayload({}, 'on').sessionRollover).toBe(true);
  });

  it('the one save path of the settings popup carries the choice', () => {
    const src = readFileSync(new URL('./AgentConfigPopup.tsx', import.meta.url), 'utf8');
    expect(src.match(/withAgentRolloverPayload\(buildPayload\(\), sessionRolloverChoice\)/g)?.length).toBe(1);
    expect(src.match(/\/api\/agent-config\/\$\{agentId\}/g)?.length).toBe(1);
  });
});
