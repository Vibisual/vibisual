import { describe, expect, it } from 'vitest';
import { CLAUDE_ACCOUNT_LOGIN_ENV } from '@vibisual/shared';
import { buildClaudeLoginCommand, claudeLoginPlatform, isClaudeLoginEmailValid } from './claudeLoginCommand.js';

type Platform = 'win32' | 'darwin' | 'linux';
const binOn = (platform: Platform): string => platform === 'win32' ? 'C:\\engine\\claude.exe' : '/engine/claude';
const refOn = (platform: Platform, key: string): string => platform === 'win32' ? `"%${key}%"` : `"$${key}"`;

describe('Claude sign-in passes user data outside shell syntax', () => {
  it.each(['win32', 'darwin', 'linux'] as const)('%s preserves special characters in the binary path and email', (platform) => {
    const bin = platform === 'win32' ? 'C:\\Tools\\R&D %DEMO%\\claude.cmd' : '/opt/R&D $DEMO/it\'s claude';
    const email = "r&d+$DEMO%DEMO%'test@example.invalid";
    const result = buildClaudeLoginCommand(bin, 'claudeai', email, platform);
    expect(result.env).toEqual({ VIBISUAL_CLAUDE_LOGIN_BIN: bin, VIBISUAL_CLAUDE_LOGIN_EMAIL: email });
    expect(result.command).not.toContain(bin);
    expect(result.command).not.toContain(email);
    expect(result.command).toBe(`${refOn(platform, 'VIBISUAL_CLAUDE_LOGIN_BIN')} auth login --claudeai --email ${refOn(platform, 'VIBISUAL_CLAUDE_LOGIN_EMAIL')} && exit || exit`);
  });

  it.each(['win32', 'darwin', 'linux'] as const)('%s keeps Console mode and omits a blank optional email', (platform) => {
    const result = buildClaudeLoginCommand(binOn(platform), 'console', '  ', platform);
    expect(result.command).toBe(`${refOn(platform, 'VIBISUAL_CLAUDE_LOGIN_BIN')} auth login --console && exit || exit`);
    expect(result.env).toEqual({ VIBISUAL_CLAUDE_LOGIN_BIN: binOn(platform) });
  });

  it.each(['', 'claude', 'claude.cmd', './claude', 'bin\\claude.exe'])('refuses anything but an absolute engine path, so PATH never picks another install: %s', (bin) => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      expect(() => buildClaudeLoginCommand(bin, 'claudeai', '', platform)).toThrow('invalid-binary-path');
    }
  });

  it('reads the host OS off the engine path, without inspecting the browser OS', () => {
    expect(claudeLoginPlatform('C:\\Tools\\claude.exe')).toBe('win32');
    expect(claudeLoginPlatform('\\\\server\\tools\\claude.exe')).toBe('win32');
    expect(claudeLoginPlatform('/engine/claude')).toBe('linux');
  });

  it.each(['', 'r&d@example.invalid', "o'connor@example.invalid", 'a+b@example.invalid', 'user@localhost'])(
    'accepts optional/HTML email input %s', (email) => expect(isClaudeLoginEmailValid(email)).toBe(true),
  );

  it.each(['not-an-email', 'a"&echo@example.invalid', 'a\nb@example.invalid', 'a\u0000b@example.invalid', 'a b@example.invalid'])(
    'rejects malformed input before constructing any shell command: %s', (email) => {
      expect(isClaudeLoginEmailValid(email)).toBe(false);
      expect(() => buildClaudeLoginCommand(binOn('win32'), 'claudeai', email, 'win32')).toThrow('invalid-email');
    },
  );

  it('rejects a malformed Windows probe path instead of breaking cmd quoting', () => {
    expect(() => buildClaudeLoginCommand('C:\\bad"&path\\claude.exe', 'claudeai', '', 'win32')).toThrow('invalid-binary-path');
    expect(() => buildClaudeLoginCommand('/opt/bad\npath/claude', 'claudeai', '', 'linux')).toThrow('invalid-binary-path');
  });

  it.each(['win32', 'darwin', 'linux'] as const)('%s sends only the slot id for a saved account, never a path', (platform) => {
    const bin = binOn(platform);
    const result = buildClaudeLoginCommand(bin, 'claudeai', '', platform, 'acct-abc123');
    expect(result.env).toEqual({ VIBISUAL_CLAUDE_LOGIN_BIN: bin, [CLAUDE_ACCOUNT_LOGIN_ENV]: 'acct-abc123' });
    expect(result.command).toBe(`${refOn(platform, 'VIBISUAL_CLAUDE_LOGIN_BIN')} auth login --claudeai && exit || exit`);
    expect(buildClaudeLoginCommand(bin, 'claudeai', '', platform, 'default').env).toEqual({ VIBISUAL_CLAUDE_LOGIN_BIN: bin });
    expect(() => buildClaudeLoginCommand(bin, 'claudeai', '', platform, '../etc')).toThrow('invalid-account');
  });
});
