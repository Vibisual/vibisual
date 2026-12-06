import { describe, expect, it } from 'vitest';
import {
  buildLabTaskPrompt, LAB_ACCEPTANCE_COMMAND_MAX, LAB_ACCEPTANCE_CRITERIA_MAX, parseLabAcceptanceCriteria,
} from '@vibisual/shared';

describe('lab acceptance criteria', () => {
  it('gives every variant the same ordered commands and preserves the original prompt when none are configured', () => {
    const criteria = parseLabAcceptanceCriteria([' pnpm test ', 'node --test "a b.js"', 'pnpm test']);
    expect(criteria).toEqual(['pnpm test', 'node --test "a b.js"']);
    expect(buildLabTaskPrompt('Update the parser.', criteria!).split('\n').slice(-2)).toEqual(criteria);
    expect(buildLabTaskPrompt('Update the parser.', [])).toBe('Update the parser.');
  });

  it.each([
    'pnpm test', [0], [' '], ['pnpm test\npnpm build'], ['a\0b'],
    ['x'.repeat(LAB_ACCEPTANCE_COMMAND_MAX + 1)], Array(LAB_ACCEPTANCE_CRITERIA_MAX + 1).fill('pnpm test'),
  ].map((input) => ({ input })))('rejects a malformed list as a whole', ({ input }) => {
    expect(parseLabAcceptanceCriteria(input)).toBeNull();
  });
});
