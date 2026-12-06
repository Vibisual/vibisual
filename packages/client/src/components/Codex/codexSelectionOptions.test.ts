import { describe, expect, it } from 'vitest';
import { codexEffortOptionsFor, codexModelOptionsFor } from './codexSelectionOptions.js';

const current = { slug: 'gpt-6.2-sol', displayName: 'Sol', reasoningLevels: ['low', 'max', 'ultra'] };

describe('Codex refreshed selection options', () => {
  it('keeps a saved model visible after retirement, hidden filtering or an outage', () => {
    for (const models of [[current], []]) {
      const choices = codexModelOptionsFor(models, 'saved-model', 'retained');
      expect(choices[0]).toEqual({ value: 'saved-model', label: 'saved-model', description: 'retained' });
    }
  });

  it('uses refreshed metadata without duplicating or selecting an entry', () => {
    expect(codexModelOptionsFor([current], current.slug, 'retained')).toEqual([
      { value: current.slug, label: current.slug, description: current.displayName },
    ]);
    const previous = { ...current, slug: 'gpt-6.1-sol' };
    expect(codexModelOptionsFor([current, previous], '', 'retained').map((option) => option.label))
      .toEqual([current.slug, previous.slug]);
  });

  it('preserves saved efforts and accepts future efforts reported by Codex', () => {
    expect(codexEffortOptionsFor(current.reasoningLevels, 'ultra').map((option) => option.value)).toEqual(['low', 'max', 'ultra']);
    expect(codexEffortOptionsFor(['low'], 'ultra').map((option) => option.value)).toEqual(['ultra', 'low']);
    expect(codexEffortOptionsFor([], 'custom-effort').map((option) => option.value)).toEqual(['custom-effort']);
  });
});
