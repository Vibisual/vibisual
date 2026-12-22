import { describe, expect, it } from 'vitest';
import {
  detachedIDEAgentIds,
  inlinePermissionsFor,
  isPermissionPopupWhenAway,
  pickPermissionViewer,
  resolvePermissionPlacement,
  type PermissionViewer,
} from './permissionPlacement.js';

const NONE: ReadonlySet<string> = new Set();
const viewer = (key: string, agentId: string, sessionId: string | null): PermissionViewer => ({ key, agentId, sessionId });

describe('isPermissionPopupWhenAway', () => {
  it('is on unless explicitly turned off', () => {
    expect(isPermissionPopupWhenAway(null)).toBe(true);
    expect(isPermissionPopupWhenAway({})).toBe(true);
    expect(isPermissionPopupWhenAway({ permissions: {} })).toBe(true);
    expect(isPermissionPopupWhenAway({ permissions: { popupWhenAway: true } })).toBe(true);
    expect(isPermissionPopupWhenAway({ permissions: { popupWhenAway: false } })).toBe(false);
  });
});

describe('resolvePermissionPlacement', () => {
  const request = { agentId: 'a1', subAgentId: 's1' };

  it('stands inside the IDE cell that shows the same session', () => {
    expect(resolvePermissionPlacement(request, [viewer('k', 'a1', 's1')], NONE, true)).toEqual({ kind: 'inline', viewerKey: 'k' });
  });

  it('counts the merged main tab as watching every session of the agent', () => {
    expect(resolvePermissionPlacement(request, [viewer('k', 'a1', null)], NONE, true)).toEqual({ kind: 'inline', viewerKey: 'k' });
  });

  it('pops up when another session or another agent is on screen', () => {
    expect(resolvePermissionPlacement(request, [viewer('k', 'a1', 's2')], NONE, true)).toEqual({ kind: 'popup' });
    expect(resolvePermissionPlacement(request, [viewer('k', 'a2', 's1')], NONE, true)).toEqual({ kind: 'popup' });
    expect(resolvePermissionPlacement(request, [], NONE, true)).toEqual({ kind: 'popup' });
  });

  it('holds the card for the IDE when the popup is turned off', () => {
    expect(resolvePermissionPlacement(request, [viewer('k', 'a1', 's2')], NONE, false)).toEqual({ kind: 'held' });
    expect(resolvePermissionPlacement(request, [viewer('k', 'a1', 's1')], NONE, false)).toEqual({ kind: 'inline', viewerKey: 'k' });
  });

  it('leaves the card to a detached IDE window that holds the agent', () => {
    expect(resolvePermissionPlacement(request, [], new Set(['a1']), true)).toEqual({ kind: 'elsewhere' });
    expect(resolvePermissionPlacement(request, [viewer('k', 'a1', 's1')], new Set(['a1']), true)).toEqual({ kind: 'inline', viewerKey: 'k' });
  });

  it('treats a request without a session as visible in any cell of that agent', () => {
    expect(resolvePermissionPlacement({ agentId: 'a1' }, [viewer('k', 'a1', 's9')], NONE, true)).toEqual({ kind: 'inline', viewerKey: 'k' });
  });
});

describe('detachedIDEAgentIds', () => {
  const windows = [{ agentId: 'a1', expanded: true }, { agentId: 'a2', expanded: false }, { agentId: 'a3', expanded: true }];

  it('counts only windows expanded into an IDE', () => {
    expect([...detachedIDEAgentIds(windows)]).toEqual(['a1', 'a3']);
  });

  it('leaves out the window that is asking, so a request it is not showing still pops up there', () => {
    const own = detachedIDEAgentIds(windows, 'a1');
    expect([...own]).toEqual(['a3']);
    expect(resolvePermissionPlacement({ agentId: 'a1', subAgentId: 's1' }, [viewer('k', 'a1', 's2')], own, true)).toEqual({ kind: 'popup' });
  });
});

describe('pickPermissionViewer', () => {
  it('prefers the exact session cell over the main tab so split cells do not both show it', () => {
    const viewers = [viewer('main', 'a1', null), viewer('exact', 'a1', 's1')];
    expect(pickPermissionViewer({ agentId: 'a1', subAgentId: 's1' }, viewers)?.key).toBe('exact');
    expect(pickPermissionViewer({ agentId: 'a1', subAgentId: 's2' }, viewers)?.key).toBe('main');
  });
});

describe('inlinePermissionsFor', () => {
  it('lists only the requests owned by that cell, oldest first', () => {
    const viewers = [viewer('main', 'a1', null), viewer('exact', 'a1', 's1')];
    const requests = [
      { agentId: 'a1', subAgentId: 's1', createdAt: 30, requestId: 'c' },
      { agentId: 'a1', subAgentId: 's2', createdAt: 20, requestId: 'b' },
      { agentId: 'a1', subAgentId: 's1', createdAt: 10, requestId: 'a' },
      { agentId: 'a2', subAgentId: 's1', createdAt: 5, requestId: 'x' },
    ];
    expect(inlinePermissionsFor(requests, viewers, 'exact').map((r) => r.requestId)).toEqual(['a', 'c']);
    expect(inlinePermissionsFor(requests, viewers, 'main').map((r) => r.requestId)).toEqual(['b']);
  });
});
