import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';
import { createLayoutBoundsState, type LayoutBoundsState } from './layoutBoundsState.js';

const initial = { work: { hw: 600, hh: 500 }, other: { hw: 800, hh: 600 } };
const fetchMock = vi.fn<typeof fetch>();
let read: () => LayoutBoundsState;

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response('{}'));
  vi.stubGlobal('fetch', fetchMock);
  read = createStore<LayoutBoundsState>()(createLayoutBoundsState).getState;
  read().applyLayoutBoundsByProject(initial);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function deferSave(): (response: Response) => void {
  let resolve: (response: Response) => void = () => undefined;
  fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  return resolve;
}

it('keeps and saves the dragged size when a snapshot arrives before release', async () => {
  const store = read();
  const updates = { ...initial, other: { hw: 810, hh: 610 } };
  const dragged = { hw: 680, hh: 510 };
  store.setLayoutBoundsSize('work', dragged.hw, dragged.hh);
  const preview = read().layoutBoundsByProject.work;
  store.applyLayoutBoundsByProject(updates);
  expect(read().layoutBoundsByProject.work).toBe(preview);
  expect(fetchMock).not.toHaveBeenCalled();

  const reply = deferSave();
  const saved = store.flushLayoutBoundsSize('work');
  expect(fetchMock).toHaveBeenCalledWith('/api/layout-bounds/work', expect.objectContaining({
    body: JSON.stringify(dragged),
  }));
  store.applyLayoutBoundsByProject(updates);
  expect(read().layoutBoundsByProject).toEqual({ ...updates, work: dragged });
  reply(new Response('{}'));
  await saved;

  store.applyLayoutBoundsByProject(updates);
  expect(read().layoutBoundsByProject.work).toBe(preview);
  store.applyLayoutBoundsByProject({ ...updates, work: dragged });
  expect(read().layoutBoundsByProject.work).toBe(preview);
  store.applyLayoutBoundsByProject({ ...updates, work: { hw: 700, hh: 550 } });
  expect(read().layoutBoundsByProject.work).toEqual({ hw: 700, hh: 550 });
});

it('saves consecutive resizes in release order even when the first response is delayed', async () => {
  const store = read();
  const replyFirst = deferSave();
  const larger = { hw: 680, hh: 530 };
  store.setLayoutBoundsSize('work', larger.hw, larger.hh);
  const first = store.flushLayoutBoundsSize('work');

  const replySecond = deferSave();
  store.setLayoutBoundsSize('work', initial.work.hw, initial.work.hh);
  const second = store.flushLayoutBoundsSize('work');
  expect(fetchMock).toHaveBeenCalledTimes(1);

  replyFirst(new Response('{}'));
  await first;
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls.map(([, init]) => init?.body)).toEqual([JSON.stringify(larger), JSON.stringify(initial.work)]);
  store.applyLayoutBoundsByProject({ ...initial, work: larger });
  expect(read().layoutBoundsByProject.work).toEqual(initial.work);

  replySecond(new Response('{}'));
  await second;
  store.applyLayoutBoundsByProject({ ...initial, work: larger });
  expect(read().layoutBoundsByProject.work).toEqual(initial.work);
  store.applyLayoutBoundsByProject(initial);
  expect(read().layoutBoundsByProject.work).toEqual(initial.work);
});

it('returns to the latest server bounds if saving fails', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const store = read();
  const reply = deferSave();
  store.setLayoutBoundsSize('work', 680, 510);
  const saved = store.flushLayoutBoundsSize('work');
  const latest = { ...initial, work: { hw: 650, hh: 510 } };
  store.applyLayoutBoundsByProject(latest);
  reply(new Response('{}', { status: 409 }));
  await saved;

  expect(read().layoutBoundsByProject).toEqual(latest);
});

it('does not send a request when the handle is released at the original size', async () => {
  const store = read();
  store.setLayoutBoundsSize('work', initial.work.hw, initial.work.hh);
  await store.flushLayoutBoundsSize('work');
  expect(fetchMock).not.toHaveBeenCalled();
});
