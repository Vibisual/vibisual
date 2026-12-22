/**
 * §5.5 #17-12 ③-2 (b) — 하단 상태바는 그 턴에 실린 덧말([작업에 반영])도 프롬프트로 말한다.
 * 덧말은 바탕 턴의 `followUps` 에만 있으므로, 턴의 `text` 만 읽으면 줄에 처음 프롬프트만 남는다.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { LiveFollowUpDelivery, LiveFollowUpMessage, QueuedCommand, SubAgent, SubAgentStreamEvent } from '@vibisual/shared';
import { isTurnInputBubble, latestTurnInput, resolveViewedInput } from './statusBarInput.js';
import { buildBaseItems, mergeCardsIntoItems, type StreamItemFull } from './streamItems.js';
import { owningCommandId } from './streamViewedCommand.js';
vi.mock('./IDETerminalPanes.js', () => ({ IDETerminalPanes: () => null }));
import { buildEntries } from './IDEMainArea.js';
import { mainAreaSource } from './mainAreaSource.testHelpers.js';

const turn = (over: Partial<QueuedCommand> = {}): QueuedCommand => ({
  id: 'base', text: 'Render the episode again', subAgentId: 'S', status: 'completed', timestamp: 1, startedAt: 2, ...over,
});
const delivered = (id: string, deliveredAt: number, over: Partial<LiveFollowUpMessage> = {}): LiveFollowUpMessage => ({
  id, text: `${id} message`, timestamp: deliveredAt - 5, deliveredAt, ...over,
});
/** 아직 실리지 않은 [작업에 반영] — 큐에 남은 기록. */
const steer = (liveDelivery?: LiveFollowUpDelivery): QueuedCommand => ({
  id: 'pending', text: 'Not delivered yet', subAgentId: 'S', status: 'queued', timestamp: 40, dispatchMode: 'steer',
  ...(liveDelivery ? { liveDelivery } : {}),
});

describe('latestTurnInput — 상태바가 기본으로 말하는 입력', () => {
  it('덧말이 없으면 명령 자체의 글·첨부·id', () => {
    expect(latestTurnInput(turn({ attachments: ['C:/work/a.png'] })))
      .toEqual({ id: 'base', text: 'Render the episode again', attachments: ['C:/work/a.png'] });
  });

  it('실린 덧말이 있으면 처음 프롬프트가 아니라 그 덧말', () => {
    expect(latestTurnInput(turn({ followUps: [delivered('f1', 10)] }))).toEqual({ id: 'f1', text: 'f1 message' });
  });

  it('여러 개면 말풍선이 가장 아래 선 것 — 늦게 확정돼 배열 뒤에 붙은 앞선 입력에 끌려가지 않는다', () => {
    const command = turn({ followUps: [delivered('f1', 10), delivered('f2', 30), delivered('settledLate', 20)] });
    expect(latestTurnInput(command).id).toBe('f2');
  });

  it('받은 시각이 같으면 나중에 붙은 것', () => {
    expect(latestTurnInput(turn({ followUps: [delivered('a', 10), delivered('b', 10)] })).id).toBe('b');
  });

  it('받은 시각이 없는 옛 기록은 말풍선과 같이 보낸 시각으로 줄 선다', () => {
    const legacy = { id: 'legacy', text: 'legacy message', timestamp: 50 } as unknown as LiveFollowUpMessage;
    expect(latestTurnInput(turn({ followUps: [legacy, delivered('f1', 30)] })).id).toBe('legacy');
  });

  it('첨부는 그 입력의 것 — 덧말에 없으면 처음 프롬프트의 첨부를 끌어오지 않는다', () => {
    expect(latestTurnInput(turn({ attachments: ['C:/work/a.png'], followUps: [delivered('f1', 10)] })).attachments).toBeUndefined();
    const withImage = delivered('f2', 20, { attachments: ['C:/work/b.png'] });
    expect(latestTurnInput(turn({ attachments: ['C:/work/a.png'], followUps: [withImage] })).attachments).toEqual(['C:/work/b.png']);
  });
});

describe('resolveViewedInput — 잰 말풍선 → 대상 턴과 그 입력', () => {
  const commands = [turn({ followUps: [delivered('f1', 10)] }), turn({ id: 'next', text: 'Next task', timestamp: 60, startedAt: 61 })];

  it('턴 명령 말풍선이면 그 턴과 처음 프롬프트', () => {
    const hit = resolveViewedInput(commands, 'cmd-base');
    expect(hit?.command).toBe(commands[0]);
    expect(hit?.input).toEqual({ id: 'base', text: 'Render the episode again' });
  });

  it('덧말 말풍선이면 그것을 실은 턴이 대상이고 줄은 그 덧말', () => {
    const hit = resolveViewedInput(commands, 'cmd-f1');
    expect(hit?.command).toBe(commands[0]);
    expect(hit?.input).toEqual({ id: 'f1', text: 'f1 message' });
  });

  it('아직 실리지 않은 [작업에 반영] 기록은 턴이 아니다 — 끝난 턴처럼 그리지 않는다', () => {
    for (const state of [undefined, { state: 'sending' as const }, { state: 'uncertain' as const, reason: 'deliveryUnknown' as const, decidedAt: 41 }]) {
      expect(resolveViewedInput([...commands, steer(state)], 'cmd-pending')).toBeNull();
    }
  });

  it('모르는 id 면 null — 부르는 쪽이 기본 대상으로 돌아간다', () => {
    expect(resolveViewedInput(commands, 'cmd-gone')).toBeNull();
  });
});

describe('isTurnInputBubble — 상태바가 입력으로 세는 말풍선', () => {
  it('턴 명령은 입력이다', () => {
    expect(isTurnInputBubble(undefined, undefined)).toBe(true);
    expect(isTurnInputBubble(false, undefined)).toBe(true);
  });

  it('덧말은 그 턴에 실린 것만 입력이다', () => {
    expect(isTurnInputBubble(true, { state: 'delivered' })).toBe(true);
    for (const state of ['waiting', 'sending', 'received', 'uncertain', 'unavailable'] as const) {
      expect(isTurnInputBubble(true, { state })).toBe(false);
    }
    expect(isTurnInputBubble(true, undefined)).toBe(false);
  });
});

describe('두 탭의 실제 항목 모양에서 같은 답', () => {
  const sub: SubAgent = { id: 'S', sessionId: 'S', parentAgentId: 'P', label: 'Session', status: 'active', createdAt: 1, lastActivityAt: 30 };
  const text = (id: string, timestamp: number, content: string): SubAgentStreamEvent => ({
    id, eventType: 'text', content, subAgentId: 'S', parentAgentId: 'P', timestamp,
  });
  const events = [text('before', 10, 'Before the message.'), text('after', 30, 'After the message.')];
  const commands = [turn({ followUps: [delivered('f1', 25)] }), steer()];
  const formatError = (): string => 'Error';

  it('Sub 탭 — 덧말을 지나면 그 덧말, 그 앞이면 처음 프롬프트, 안 실린 기록은 건너뛴다', () => {
    const items: StreamItemFull[] = mergeCardsIntoItems(buildBaseItems(events, commands), commands);
    const isInput = (it: StreamItemFull): boolean => it.kind === 'command' && isTurnInputBubble(it.isFollowUp, it.liveDelivery);
    const idOfText = (content: string): string => items.find((it) => it.kind === 'text' && it.content === content)!.id;
    const viewed = (topId: string): string | undefined => {
      const owner = owningCommandId(items, isInput, topId);
      return owner === null ? undefined : resolveViewedInput(commands, owner)?.input.id;
    };
    expect(viewed(idOfText('Before the message.'))).toBe('base');
    expect(viewed(idOfText('After the message.'))).toBe('f1');
    expect(viewed('cmd-pending')).toBe('f1');
  });

  it('메인 탭 — 같은 술어로 실린 덧말만 입력이 된다(두 보기 범위 모두)', () => {
    for (const selected of [null, 'S']) {
      const inputs = buildEntries(commands, [sub], { S: events }, selected, [], formatError)
        .filter((entry) => entry.type === 'command' && isTurnInputBubble(entry.isFollowUp, entry.command?.liveDelivery))
        .map((entry) => entry.id);
      expect(inputs).toEqual(['cmd-base', 'cmd-f1']);
    }
  });
});

describe('배선 — 상태바와 두 렌더러가 같은 판정을 쓴다', () => {
  const read = (name: string): string =>
    readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  const mainArea = mainAreaSource;
  const renderer = read('./StreamRenderer.tsx');
  const at = mainArea.indexOf('function StreamStatusBar(');
  const bar = mainArea.slice(at, mainArea.indexOf('\n}\n', at));

  it('상태바의 글·첨부·이동은 대상 턴이 아니라 그 입력을 따른다', () => {
    expect(at).toBeGreaterThanOrEqual(0);
    expect(bar).toContain('resolveViewedInput(commands, viewedId)');
    expect(bar).toContain('latestTurnInput(defaultTarget)');
    expect(bar).toContain('useAttachmentThumbs(input?.attachments)');
    expect(bar).toContain('(errorLine ?? input?.text ?? target.text)');
    expect(bar).toContain('returnToStream(inputId)');
    expect(bar).toContain('scrollToCommand(inputId)');
    expect(bar).not.toContain('scrollToCommand(target.id)');
    expect(bar).toContain('streamRef.current?.viewedInputId()');
  });

  it('두 탭의 말풍선 `data-cmd-id` 와 Sub 탭 측정이 같은 술어다', () => {
    expect(renderer).toContain('owningCommandId(items, isTurnInputItem, viewport.topId)');
    expect(renderer).toContain('data-cmd-id={isTurnInputBubble(item.isFollowUp, item.liveDelivery) ? item.id : undefined}');
    expect(mainArea).toContain('data-cmd-id={isTurnInputBubble(entry.isFollowUp, entry.command?.liveDelivery) ? entry.id : undefined}');
  });
});
