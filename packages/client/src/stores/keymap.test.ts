import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_IDS } from '@vibisual/shared';
import { appNotices } from '../utils/appNotices.js';
import { useKeymapStore } from './keymap.js';

const [first, second] = [COMMAND_IDS[0]!, COMMAND_IDS[1]!];
const overrides = (): object => useKeymapStore.getState().overrides;

beforeEach(() => { useKeymapStore.getState().applyOverrides({}); });
afterEach(() => {
  vi.unstubAllGlobals();
  for (const { id } of appNotices.get()) appNotices.dismiss(id);
});

describe('a shortcut that could not be saved', () => {
  it('goes back to what it was and says why, leaving other changes alone', async () => {
    let answer: (res: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    const saving = useKeymapStore.getState().setBinding(first, null);
    expect(overrides()).toEqual({ [first]: null });
    // 저장을 기다리는 사이 다른 창이 다른 칸을 바꿨다.
    useKeymapStore.getState().applyOverrides({ [first]: null, [second]: null });
    answer(new Response('{"error":"Internal server error"}', { status: 500 }));
    await saving;
    expect(overrides()).toEqual({ [second]: null });
    expect(appNotices.get().map((n) => n.key)).toEqual(['common.requestFailed.failed']);
  });

  it('keeps every change when resetting all of them fails', async () => {
    useKeymapStore.getState().applyOverrides({ [first]: null, [second]: null });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await useKeymapStore.getState().resetAll();
    expect(overrides()).toEqual({ [first]: null, [second]: null });
    expect(appNotices.get().map((n) => n.key)).toEqual(['common.requestFailed.offline']);
  });

  it('takes the server answer when it is saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ overrides: { [first]: null } }))));
    await useKeymapStore.getState().setBinding(first, null);
    expect(overrides()).toEqual({ [first]: null });
    expect(appNotices.get()).toEqual([]);
  });
});
