import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { PREVIEW_BACKGROUND_CHANNEL } from './previewBackgroundChannel';
import { registerPreviewBackgroundExecution } from './previewBackgroundExecution';

const rendererFile = '/installed/renderer/index.html';
const rendererUrl = 'file:///installed/renderer/index.html#overlay';

function contents(id: number, throttled = true) {
  const emitter = new EventEmitter();
  const ipc = { handle: vi.fn() };
  const frame = { url: rendererUrl };
  const page = Object.assign(emitter, {
    id, ipc, mainFrame: frame,
    getBackgroundThrottling: () => throttled,
    setBackgroundThrottling: vi.fn((value: boolean) => { throttled = value; }),
    isDestroyed: vi.fn(() => false),
  });
  return { page, wc: page as unknown as WebContents };
}

function fixture(throttled = true, platform: NodeJS.Platform = 'linux', file = rendererFile, url = rendererUrl) {
  const host = contents(1, throttled);
  host.page.mainFrame.url = url;
  registerPreviewBackgroundExecution(host.wc, file, platform);
  const invoke = host.page.ipc.handle.mock.calls.find(([name]) => name === PREVIEW_BACKGROUND_CHANNEL)?.[1] as
    (event: { sender: WebContents; senderFrame: { url: string } | null }, target: unknown, enabled: unknown) => boolean;
  const event = { sender: host.wc, senderFrame: host.page.mainFrame };
  const toggle = (target: unknown, enabled: unknown): boolean => invoke(event, target, enabled);
  return { host, event, invoke, toggle };
}

describe('preview background execution', () => {
  it.each([
    ['win32', 'C:\\Program Files\\Vibisual\\index.html', 'file:///C:/Program%20Files/Vibisual/index.html'],
    ['darwin', '/Applications/Vibisual App/index.html', 'file:///Applications/Vibisual%20App/index.html'],
    ['linux', '/opt/Vibisual App/index.html', 'file:///opt/Vibisual%20App/index.html'],
  ] as const)('accepts the packaged preview host on %s', (platform, file, url) => {
    const { toggle } = fixture(true, platform, file, url);
    expect(toggle('local', true)).toBe(true);
  });

  it('keeps the guest and host running until their own last panel releases them', () => {
    const { host, toggle } = fixture();
    const guest = contents(2);
    host.page.emit('did-attach-webview', {}, guest.wc);
    expect(toggle(guest.page.id, true)).toBe(true);
    expect(toggle(guest.page.id, true)).toBe(true);
    expect(guest.page.setBackgroundThrottling.mock.calls).toEqual([[false]]);
    expect(toggle('local-a', true)).toBe(true);
    expect(toggle('local-b', true)).toBe(true);
    toggle(guest.page.id, false);
    toggle('local-a', false);
    expect(guest.page.setBackgroundThrottling.mock.calls).toEqual([[false], [true]]);
    expect(host.page.setBackgroundThrottling.mock.calls).toEqual([[false]]);
    toggle('local-b', false);
    expect(host.page.setBackgroundThrottling.mock.calls).toEqual([[false], [true]]);
  });

  it('checks the owning window, its packaged main document and its attached guest', () => {
    const { event, host, invoke, toggle } = fixture();
    const other = contents(9);
    expect(toggle(other.page.id, true)).toBe(false);
    expect(invoke({ ...event, sender: other.wc }, 'local', true)).toBe(false);
    expect(invoke({ ...event, senderFrame: { ...event.senderFrame } }, 'local', true)).toBe(false);
    expect(toggle('', true)).toBe(false);
    expect(toggle('local', 1)).toBe(false);
    event.senderFrame.url = 'https://example.org/';
    expect(toggle('local', true)).toBe(false);
    expect(host.page.setBackgroundThrottling).not.toHaveBeenCalled();
  });

  it('releases a guest that closes before its renderer cleanup', () => {
    const { host, toggle } = fixture();
    const guest = contents(3);
    host.page.emit('did-attach-webview', {}, guest.wc);
    toggle(guest.page.id, true);
    guest.page.isDestroyed.mockReturnValue(true);
    guest.page.emit('destroyed');
    expect(toggle(guest.page.id, true)).toBe(false);
    expect(host.page.setBackgroundThrottling.mock.calls).toEqual([[false], [true]]);
    expect(guest.page.setBackgroundThrottling.mock.calls).toEqual([[false]]);
  });

  it.each(['did-navigate', 'render-process-gone'])('cleans the old document on %s and retains the original scheduling preference', (name) => {
    const { host, toggle } = fixture(false);
    const guest = contents(4);
    host.page.emit('did-attach-webview', {}, guest.wc);
    toggle(guest.page.id, true);
    toggle('local', true);
    host.page.emit(name);
    expect(guest.page.setBackgroundThrottling.mock.calls).toEqual([[false], [true]]);
    expect(host.page.setBackgroundThrottling).not.toHaveBeenCalled();
  });
});
