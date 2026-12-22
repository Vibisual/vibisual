import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { ConnectionBand, CONNECTION_BAND_DELAY_MS } = await import('./ConnectionBand.js');
const { markConnectionLost, registerReconnect } = await import('../../stores/connection.js');

let view: ReactTestRenderer;
let release: () => void;
const reconnect = vi.fn();
const shown = (): boolean => view.toJSON() !== null;
const lose = (lost: boolean): void => { act(() => markConnectionLost(lost)); };
const wait = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };

beforeEach(() => {
  vi.useFakeTimers();
  reconnect.mockClear();
  release = registerReconnect(reconnect);
  act(() => { view = create(<ConnectionBand />); });
});
afterEach(() => {
  act(() => { release(); view.unmount(); });
  vi.useRealTimers();
});

describe('ConnectionBand', () => {
  it('stands while the connection is lost and leaves when it is back', () => {
    expect(shown()).toBe(false);
    lose(true);
    wait(CONNECTION_BAND_DELAY_MS);
    expect(shown()).toBe(true);
    lose(false);
    expect(shown()).toBe(false);
  });

  it('does not flicker for a drop that the first retry fixes', () => {
    lose(true);
    wait(CONNECTION_BAND_DELAY_MS - 1);
    lose(false);
    wait(60_000);
    expect(shown()).toBe(false);
  });

  it('reconnects now when pressed', () => {
    lose(true);
    wait(CONNECTION_BAND_DELAY_MS);
    act(() => view.root.findByType('button').props['onClick']());
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('takes a row of its own instead of floating over the screen', () => {
    lose(true);
    wait(CONNECTION_BAND_DELAY_MS);
    const classes = String(view.root.findByProps({ role: 'status' }).props['className']);
    expect(classes).not.toMatch(/\b(fixed|absolute|sticky)\b/);
    expect(classes).toContain('shrink-0');
  });
});
