import { describe, expect, it, vi } from 'vitest';
import { AccountReconnectWatch, authIdentity, isAccountReconnect } from './accountReconnect.js';

describe('account reconnect', () => {
  it('first known state after boot never clears', () => {
    expect(isAccountReconnect(undefined, { loggedIn: true, identity: 'a' })).toBe(false);
  });

  it('logged out then logged in is a reconnect', () => {
    const hit = vi.fn();
    const watch = new AccountReconnectWatch(hit);
    watch.observe({ loggedIn: true }, 'claude.ai|a@x.com');
    watch.observe({ loggedIn: false }, '');
    expect(watch.observe({ loggedIn: true }, 'claude.ai|a@x.com')).toBe(true);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('unknown probes are not a logout', () => {
    const hit = vi.fn();
    const watch = new AccountReconnectWatch(hit);
    watch.observe({ loggedIn: true }, 'id');
    watch.observe({ loggedIn: false, error: 'timeout' }, '');
    watch.observe({ loggedIn: true }, 'id');
    expect(hit).not.toHaveBeenCalled();
  });

  it('identity change while logged in is a reconnect, unknown identity is not', () => {
    expect(isAccountReconnect({ loggedIn: true, identity: 'chatgpt|a' }, { loggedIn: true, identity: 'chatgpt|b' })).toBe(true);
    expect(isAccountReconnect({ loggedIn: true, identity: '' }, { loggedIn: true, identity: 'chatgpt|b' })).toBe(false);
    expect(authIdentity([undefined, undefined])).toBe('');
    expect(authIdentity(['apiKey', undefined])).toBe('apiKey|');
  });
});
