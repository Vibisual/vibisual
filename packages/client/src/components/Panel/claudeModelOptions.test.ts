import { expect, it } from 'vitest';
import type { ModelRegistry } from '@vibisual/shared';
import type { TranslateFn } from '../../formatSince.js';
import { claudeModelOptions } from './claudeModelOptions.js';

const t: TranslateFn = (key, values) => values?.id ? `Latest (${values.id})` : key;
const registry: ModelRegistry = {
  updatedAt: 1, sourceMix: 'api-merged',
  entries: [
    { id: 'claude-opus-4-7', family: 'opus', source: 'api', displayName: 'Opus' },
    { id: 'claude-opus-4-8', family: 'opus', source: 'api', displayName: 'Opus', isLatestOfFamily: true },
    { id: 'claude-sonnet-4-6', family: 'sonnet', source: 'seed', isLatestOfFamily: true },
  ],
};

it('labels each family with its model ID alone — no "Latest" wrapper — and a pin with the pinned ID', () => {
  const choices = claudeModelOptions(t, registry, 'opus', 'claude-opus-4-7-20260101');
  expect(choices.find((o) => o.value === 'opus')?.label).toBe('claude-opus-4-7-20260101');
  expect(choices.find((o) => o.value === 'sonnet')?.label).toBe('claude-sonnet-4-6');
  expect(claudeModelOptions(t, registry).find((o) => o.value === 'opus')?.label).toBe('claude-opus-4-8');
});

it('keeps a saved ID visible with no catalog and identifies unresolved latest aliases', () => {
  const choices = claudeModelOptions(t, null, 'retired-family', 'custom-version-id');
  expect(choices.find((o) => o.value === 'retired-family')?.label).toBe('custom-version-id');
  expect(choices.find((o) => o.value === 'sonnet')?.label).toBe('sonnet');
  expect(claudeModelOptions(t, null, 'claude-custom-4')[0]?.label).toBe('claude-custom-4');
});
