import { describe, expect, it } from 'vitest';
import { CLAUDE_ACCOUNT_DEFAULT_ID, claudeAccountLinkType, isClaudeAccountId, isClaudeAccountSlotDirName, newClaudeAccountId } from '@vibisual/shared';


describe('§4 Claude 계정 여러 개 — 링크 종류(세 OS)', () => {
  it.each([
    ['win32', 'junction'],
    ['darwin', 'dir'],
    ['linux', 'dir'],
  ] as const)('%s folders link as %s (Windows junctions need no admin rights)', (platform, expected) => {
    expect(claudeAccountLinkType('dir', platform)).toBe(expected);
  });

  it.each(['win32', 'darwin', 'linux'] as const)('%s files are file symlinks', (platform) => {
    expect(claudeAccountLinkType('file', platform)).toBe('file');
  });
});

describe('slot ids', () => {
  it('accepts only folder-safe ids and keeps the default id out of folder names', () => {
    expect(isClaudeAccountSlotDirName('acct-abc123')).toBe(true);
    expect(isClaudeAccountSlotDirName(CLAUDE_ACCOUNT_DEFAULT_ID)).toBe(false);
    for (const bad of ['..', '../x', 'a/b', 'a\\b', 'Upper', '', '-x', 'x'.repeat(41), 42, null]) {
      expect(isClaudeAccountSlotDirName(bad)).toBe(false);
    }
    expect(isClaudeAccountId(CLAUDE_ACCOUNT_DEFAULT_ID)).toBe(true);
    expect(isClaudeAccountId('acct-abc123')).toBe(true);
  });

  it('makes ids that are valid folder names and sort by creation time', () => {
    const a = newClaudeAccountId(1_700_000_000_000, 0.99);
    const b = newClaudeAccountId(1_700_000_100_000, 0);
    expect(isClaudeAccountSlotDirName(a)).toBe(true);
    expect(isClaudeAccountSlotDirName(b)).toBe(true);
    expect([b, a].sort()).toEqual([a, b]);
  });
});
