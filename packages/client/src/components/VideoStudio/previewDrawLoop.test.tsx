import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlayheadClock } from './playheadClock.js';
import { usePreviewDrawLoop, type PreviewDrawLoopOptions } from './previewDrawLoop.js';
import { createPreviewQueue } from './previewQueue.js';
import { SCRUB_SETTLE_MS } from './previewPolicy.js';
import { __resetStudioIdleForTest, isStudioBusy } from './studioIdle.js';

let view: ReactTestRenderer | undefined;
function Harness(props: PreviewDrawLoopOptions): null { usePreviewDrawLoop(props); return null; }
function setup(playing = false, stage = false) {
  const clock = createPlayheadClock();
  let mode = 'exact';
  const frames: { at: number; mode: string }[] = [];
  const queue = createPreviewQueue(async (at) => { frames.push({ at, mode }); });
  const props: PreviewDrawLoopOptions = {
    enabled: true, clock, playing, stage, syncPlay: vi.fn(), timing: () => null,
    requestDraw: (at, force) => queue.request(at, force),
    media: { setFrameMode: next => { mode = next; } }, onError: vi.fn(), redraw: [],
  };
  return { props, clock, frames };
}
beforeEach(() => { vi.useFakeTimers(); __resetStudioIdleForTest(); });
afterEach(() => { act(() => view?.unmount()); view = undefined; vi.useRealTimers(); vi.restoreAllMocks(); });

describe('preview drawing after seeking', () => {
  it('decodes the exact release frame even when its timestamp was already cached as a scrub keyframe', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { props, clock, frames } = setup();
    await act(async () => { view = create(createElement(Harness, props)); });
    await act(async () => { clock.set(5.3); });
    now = 20;
    await act(async () => { clock.set(5.6); });
    expect(frames.at(-1)).toEqual({ at: 5.6, mode: 'scrub' });
    expect(isStudioBusy()).toBe(true);
    await act(async () => { vi.advanceTimersByTime(SCRUB_SETTLE_MS); });
    expect(frames.slice(-2)).toEqual([{ at: 5.6, mode: 'scrub' }, { at: 5.6, mode: 'exact' }]);
    expect(isStudioBusy()).toBe(false);
    expect(props.onError).not.toHaveBeenCalled();
  });

  it('redraws the paused position in exact mode without requiring another clock tick', async () => {
    const { props, clock, frames } = setup(true, true);
    await act(async () => { view = create(createElement(Harness, props)); });
    await act(async () => { clock.set(3); });
    expect(frames.at(-1)).toEqual({ at: 3, mode: 'play' });
    await act(async () => { view!.update(createElement(Harness, { ...props, playing: false })); });
    expect(frames.at(-1)).toEqual({ at: 3, mode: 'exact' });
    expect(props.syncPlay).toHaveBeenLastCalledWith(null);
  });

  it('cleans up a pending settle timer and the busy flag when the preview closes', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const { props, clock, frames } = setup();
    await act(async () => { view = create(createElement(Harness, props)); });
    await act(async () => { clock.set(1); });
    await act(async () => { clock.set(2); });
    expect(isStudioBusy()).toBe(true);
    act(() => view!.unmount());
    view = undefined;
    const before = frames.length;
    await act(async () => { clock.set(4); vi.advanceTimersByTime(SCRUB_SETTLE_MS); });
    expect(frames).toHaveLength(before);
    expect(isStudioBusy()).toBe(false);
  });
});
