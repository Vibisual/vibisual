import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOKEN_SAVER_SETTINGS,
  SESSION_ROLLOVER_DEFAULT_MB,
  TOKEN_SAVER_PRESET_VALUES,
  type TokenSaverSettings,
} from '@vibisual/shared';
import { applyTokenSaverPreset, rolloverMbOf, tokenSaverDirty, tokenSaverPayload } from './tokenSaverRollover.js';

const base: TokenSaverSettings = { ...DEFAULT_TOKEN_SAVER_SETTINGS };

describe('tokenSaverRollover', () => {
  it('shows the shared default threshold when none is saved', () => {
    expect(rolloverMbOf(base)).toBe(SESSION_ROLLOVER_DEFAULT_MB);
    expect(rolloverMbOf({ ...base, sessionRolloverMB: 32 })).toBe(32);
  });

  it('marks the form dirty when only a rollover field changed', () => {
    expect(tokenSaverDirty(base, { ...base })).toBe(false);
    expect(tokenSaverDirty({ ...base, sessionRollover: true }, base)).toBe(true);
    expect(tokenSaverDirty({ ...base, sessionRolloverMB: 16 }, base)).toBe(true);
    expect(tokenSaverDirty({ ...base, sessionRolloverMB: SESSION_ROLLOVER_DEFAULT_MB }, base)).toBe(false);
  });

  it('presets never touch the two rollover fields', () => {
    const current: TokenSaverSettings = { ...base, sessionRollover: true, sessionRolloverMB: 64 };
    for (const preset of Object.values(TOKEN_SAVER_PRESET_VALUES) as TokenSaverSettings[]) {
      const next = applyTokenSaverPreset(current, { ...preset, sessionRollover: false, sessionRolloverMB: 2 });
      expect(next.sessionRollover).toBe(true);
      expect(next.sessionRolloverMB).toBe(64);
    }
    const off = applyTokenSaverPreset(base, { ...base, sessionRollover: true });
    expect(off).not.toHaveProperty('sessionRollover');
    expect(off).not.toHaveProperty('sessionRolloverMB');
  });

  it('always sends the switch as a boolean so turning it off sticks', () => {
    expect(tokenSaverPayload(base)).toMatchObject({ sessionRollover: false });
    expect(tokenSaverPayload(base)).not.toHaveProperty('sessionRolloverMB');
    expect(tokenSaverPayload({ ...base, sessionRollover: true, sessionRolloverMB: 12 }))
      .toMatchObject({ sessionRollover: true, sessionRolloverMB: 12 });
  });
});
