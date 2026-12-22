import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchTerminalFrame, getWsTerminalTransport, registerTerminalWsSender } from './mobileTerminalBridge.js';

afterEach(() => registerTerminalWsSender(null));

describe('모바일 터미널 브리지', () => {
  it('빼앗김 프레임을 듣는 쪽에 알리고, 끊은 뒤에는 알리지 않는다', () => {
    const seen = vi.fn();
    const off = getWsTerminalTransport().onDetached!(seen);
    expect(dispatchTerminalFrame({ type: 'term_detached', payload: { termId: 'a' } })).toBe(true);
    off();
    dispatchTerminalFrame({ type: 'term_detached', payload: { termId: 'b' } });
    expect(seen).toHaveBeenCalledExactlyOnceWith({ termId: 'a' });
  });

  it('탭 닫기의 종료가 소켓으로 나간다', async () => {
    const send = vi.fn();
    registerTerminalWsSender(send);
    await getWsTerminalTransport().kill('a#1');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'term_kill', payload: { termId: 'a#1' } }));
  });
});
