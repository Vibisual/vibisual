import { join } from 'node:path';
import type { WebContents } from 'electron';
import { isPackagedRenderer } from './packagedRenderer';
import { PREVIEW_BACKGROUND_CHANNEL } from './previewBackgroundChannel';

/** Local frames share the host renderer. Webviews also need their own renderer timers. */
export function registerPreviewBackgroundExecution(
  host: WebContents,
  rendererFile: string = join(__dirname, '../renderer/index.html'),
  platform: NodeJS.Platform = process.platform,
): void {
  const guests = new Map<number, WebContents>();
  const active = new Set<number | string>();
  const previous = new Map<WebContents, boolean>();

  const keepRunning = (contents: WebContents): void => {
    if (previous.has(contents)) return;
    const throttled = contents.getBackgroundThrottling();
    previous.set(contents, throttled);
    if (throttled) contents.setBackgroundThrottling(false);
  };
  const restore = (contents: WebContents): void => {
    const throttled = previous.get(contents);
    previous.delete(contents);
    if (throttled && !contents.isDestroyed()) contents.setBackgroundThrottling(true);
  };
  const release = (target: number | string): void => {
    if (!active.delete(target)) return;
    const guest = typeof target === 'number' ? guests.get(target) : undefined;
    if (guest) restore(guest);
    if (!active.size) restore(host);
  };
  const reset = (): void => {
    active.clear();
    for (const contents of previous.keys()) restore(contents);
  };

  host.on('did-attach-webview', (_event, guest) => {
    const id = guest.id;
    guests.set(id, guest);
    guest.once('destroyed', () => {
      release(id);
      guests.delete(id);
    });
  });
  // A host reload or renderer crash may skip the panel's unmount cleanup.
  host.on('did-navigate', reset);
  host.on('render-process-gone', reset);
  host.once('destroyed', reset);
  host.ipc.handle(PREVIEW_BACKGROUND_CHANNEL, (event, target: unknown, enabled: unknown): boolean => {
    if (event.sender !== host || !isPackagedRenderer(event, rendererFile, platform) || typeof enabled !== 'boolean') return false;
    const guest = typeof target === 'number' ? guests.get(target) : undefined;
    if (typeof target === 'number') {
      if (!guest || guest.isDestroyed()) return false;
    } else if (typeof target !== 'string' || !target.trim()) return false;

    if (enabled) {
      keepRunning(host);
      if (guest) keepRunning(guest);
      active.add(target);
    } else {
      release(target);
    }
    return true;
  });
}
