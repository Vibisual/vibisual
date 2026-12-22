import { describe, expect, it } from 'vitest';
import type { PermissionRequest, QueuedCommand } from '@vibisual/shared';
import { buildBaseItems, mergeCardsIntoItems, sameStreamItem, type BaseItemsResult, type StreamItemFull } from './streamItems.js';

const request = (requestId: string, createdAt: number): PermissionRequest => ({
  requestId, agentId: 'a1', subAgentId: 's1', agentLabel: 'Agent', agentColor: '#3B82F6', projectName: 'p',
  toolName: 'WebFetch', toolInput: {}, createdAt, expiresAt: createdAt + 60_000,
});
const text = (id: string, timestamp: number): StreamItemFull => ({ kind: 'text', id, content: id, timestamp } as StreamItemFull);
const base = (items: StreamItemFull[], over: Partial<BaseItemsResult> = {}): BaseItemsResult => ({ items, agentBusy: false, thinkingLive: null, ...over });
const merge = (b: BaseItemsResult, commands: QueuedCommand[] | undefined, total = 1): StreamItemFull[] =>
  mergeCardsIntoItems(b, commands, undefined, undefined, undefined, undefined, undefined, { request: request('r1', 100), total });

describe('mergeCardsIntoItems — permission card (§5.3 #12-1 (B))', () => {
  it('stands at the end of the conversation even when later output has arrived', () => {
    expect(merge(base([text('t1', 50), text('t2', 500)]), undefined).map((i) => i.id)).toEqual(['t1', 't2', 'permission-r1']);
  });

  it('stays above the live line', () => {
    const live = { kind: 'thinking-live', id: 'live', mode: 'working', timestamp: 0 } as unknown as NonNullable<BaseItemsResult['thinkingLive']>;
    expect(merge(base([text('t1', 50)], { thinkingLive: live }), undefined).map((i) => i.id)).toEqual(['t1', 'permission-r1', 'live']);
  });

  it('stays below a command dispatched after the request and above one still waiting', () => {
    const command = (id: string, status: string, at: number): QueuedCommand =>
      ({ id, text: id, status, timestamp: at, ...(status === 'queued' ? {} : { startedAt: at }) } as unknown as QueuedCommand);
    const commands = [command('sent', 'executing', 300), command('waiting', 'queued', 400)];
    const ids = merge(buildBaseItems([], commands), commands).map((i) => i.id);
    expect(ids.indexOf('permission-r1')).toBeGreaterThan(ids.indexOf('cmd-sent'));
    expect(ids.indexOf('permission-r1')).toBeLessThan(ids.indexOf('cmd-waiting'));
  });

  it('adds nothing without a request and redraws when the waiting count changes', () => {
    expect(mergeCardsIntoItems(base([text('t1', 50)]), undefined).map((i) => i.id)).toEqual(['t1']);
    const shared = request('r1', 100);
    const item = (total: number): StreamItemFull => ({ kind: 'permission', id: 'permission-r1', timestamp: 100, permission: { request: shared, total } });
    expect(sameStreamItem(item(1), item(1))).toBe(true);
    expect(sameStreamItem(item(1), item(2))).toBe(false);
  });
});
