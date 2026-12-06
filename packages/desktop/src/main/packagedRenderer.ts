import { fileURLToPath } from 'node:url';
import { pathKey } from '@vibisual/shared';

interface RendererSender {
  sender: { isDestroyed(): boolean; mainFrame: { url: string } };
  senderFrame: { url: string } | null;
}

export function isPackagedRenderer(event: RendererSender, rendererFile: string, platform: NodeJS.Platform): boolean {
  try {
    if (event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
    return pathKey(fileURLToPath(event.senderFrame.url, { windows: platform === 'win32' }), platform) === pathKey(rendererFile, platform);
  } catch { return false; }
}
