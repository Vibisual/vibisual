import { describe, expect, it } from 'vitest';
import type { SubAgent } from '@vibisual/shared';
import { cmdAttentionText, cmdBlockedText, cmdBubbleSignature } from './cmdSessionSignals.js';

// §4 (CMD 2차 ⑪) — 탭·버블·머리줄이 함께 쓰는 문구와, 버블 선택자가 돌려주는 안정된 글자.

const t = (key: string): string => key;
const sub = (over: Partial<SubAgent>): SubAgent => ({ id: 's', label: 'S', ...over } as SubAgent);

describe('cmdSessionSignals', () => {
  it('종류를 모르면 입력 대기로, 근거가 있으면 뒤에 붙인다', () => {
    expect(cmdBlockedText(t, {})).toBe('ide.terminal.blocked.input');
    expect(cmdBlockedText(t, { blockedKind: 'auth', blockedReason: 'Sign in' })).toBe('ide.terminal.blocked.auth · Sign in');
    expect(cmdAttentionText(t, { kind: 'turnEnd', at: 1 })).toBe('ide.terminal.attention.turnEnd');
  });

  it('조용한 버블은 빈 글자다', () => {
    expect(cmdBubbleSignature(undefined)).toBe('');
    expect(cmdBubbleSignature([sub({})])).toBe('');
  });

  it('먼저 막힌 세션과 가장 최근 주의를 대표로 세우고, 같은 내용이면 같은 글자다', () => {
    const subs = [
      sub({ id: 'a', blocked: true, blockedSince: 20 }),
      sub({ id: 'b', blocked: true, blockedSince: 10 }),
      sub({ id: 'c', attention: { kind: 'bell', at: 1 } }),
      sub({ id: 'd', attention: { kind: 'turnEnd', at: 2 } }),
    ];
    const sig = cmdBubbleSignature(subs);
    expect(JSON.parse(sig)).toMatchObject({ blocked: { id: 'b' }, attention: { id: 'd' } });
    expect(cmdBubbleSignature(subs.map((s) => ({ ...s, lastActivityAt: 99 }) as SubAgent))).toBe(sig);
  });
});
