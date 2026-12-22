import { describe, expect, it } from 'vitest';
import { isIngressPathAllowed } from './ingressRoutes';

describe('loopback ingress routes — session ledger and recall', () => {
  it('serves the agent ledger and recall endpoints', () => {
    expect(isIngressPathAllowed('POST', '/api/agent-ledger')).toBe(true);
    expect(isIngressPathAllowed('POST', '/api/agent-recall')).toBe(true);
  });

  it('keeps the screen-only ledger routes closed', () => {
    expect(isIngressPathAllowed('POST', '/api/insurance/ledger/edit')).toBe(false);
    expect(isIngressPathAllowed('GET', '/api/insurance/p/ledger/l')).toBe(false);
  });
});
