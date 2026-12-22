import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PermissionRequest } from '@vibisual/shared';
import { PermissionStreamCard } from './PermissionPromptStack.js';

const request: PermissionRequest = {
  requestId: 'r1', agentId: 'a1', subAgentId: 's1', agentLabel: 'Agent', agentColor: '#3B82F6', projectName: 'p',
  toolName: 'WebFetch', toolInput: { url: 'https://example.com' }, createdAt: 0, expiresAt: 60_000,
};

describe('PermissionStreamCard', () => {
  it('renders as a stream item, not as a layer over the window', () => {
    const html = renderToStaticMarkup(<PermissionStreamCard permission={{ request, total: 2 }} />);
    expect(html).toContain('WebFetch');
    expect(html).toContain('https://example.com');
    expect(html).toContain('1 / 2');
    expect(html).not.toContain('fixed inset-0');
  });

  it('omits the counter when nothing else is waiting', () => {
    expect(renderToStaticMarkup(<PermissionStreamCard permission={{ request, total: 1 }} />)).not.toContain('1 / 1');
  });
});
