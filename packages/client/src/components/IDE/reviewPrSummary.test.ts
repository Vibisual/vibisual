import type { AgentReview } from '@vibisual/shared';
import { describe, expect, it } from 'vitest';
import ko from '../../i18n/locales/ko.json';
import { formatReviewPrSummary, type ReviewPrContext } from './reviewPrSummary.js';

const t = (key: string, options?: { code: number }): string => {
  const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], ko);
  if (typeof value !== 'string') throw new Error(key);
  return options ? value.replace('{{code}}', String(options.code)) : value;
};
const card: AgentReview = { id: 'r', agentId: 'a', changes: [], checkpoints: [], createdAt: 1 };
const context: ReviewPrContext = { root: '/repo', platform: 'linux' };

describe('PR summary clipboard Markdown', () => {
  it('keeps observed pass and failure separate from missed, interrupted and pending checks', () => {
    const actual = formatReviewPrSummary({
      ...card, purpose: 'Allow offline review', changedFiles: ['src/review.ts'],
      reportedChecks: ['pnpm test', 'pnpm e2e'], unverified: ['Touch interaction'],
      evidence: { checks: [
        { command: 'pnpm test', status: 'passed', at: 1, recordId: '1', source: 'shell' },
        { command: 'pnpm lint', status: 'failed', at: 2, recordId: '2', source: 'shell', exitCode: 1 },
        { command: 'pnpm build', status: 'interrupted', at: 3, recordId: '3', source: 'shell' },
        { command: 'pnpm check', status: 'unverified', at: 4, recordId: '4', source: 'shell' },
      ] },
    }, context, t);
    expect(actual).toBe([
      '## 변경 목적', '- Allow offline review', '## 주요 변경 파일', '- `src/review.ts`',
      '## 확인된 테스트 결과', '- `pnpm test` — 통과\n- `pnpm lint` — 실패 (종료 코드 1)', '## 미검증 항목',
      '- `pnpm build` — 중단됨\n- `pnpm check` — 미검증\n- `pnpm e2e`\n- Touch interaction',
    ].join('\n\n'));
  });

  it('can copy a legacy card without reproducing its conversation or asserting a test result', () => {
    const actual = formatReviewPrSummary({
      ...card, instruction: 'private user instruction', changes: ['private change narrative'], note: 'private all tests passed',
      checkpoints: ['private next step'], reportedChecks: ['pnpm test'],
    }, context, t);
    expect(actual).not.toContain('private');
    expect(actual).not.toContain('통과');
    expect(actual).toContain('## 확인된 테스트 결과\n\n- 미검증');
    expect(actual).toContain('검수 포인트 (1)');
  });

  it.each([
    ['win32', 'C:\\Work\\Repo', ['c:\\work\\repo\\src\\One.ts', 'D:\\other.txt']],
    ['win32', '\\\\srv\\share\\repo', ['\\\\srv\\share\\repo\\src\\One.ts', '\\\\srv\\share\\other.txt']],
    ['darwin', '/Srv/dev/Repo', ['/srv/dev/repo/src/One.ts', '/Srv/dev/other.txt']],
    ['linux', '/Repo', ['/Repo/src/One.ts', '/repo/src/other.txt']],
  ] as const)('exports only repository-relative file names for %s at %s', (platform, root, [inside, outside]) => {
    const actual = formatReviewPrSummary({
      ...card, changedFiles: [inside, './src/One.ts', outside, '../outside', 'src/../../outside',
        '~/secret', '%USERPROFILE%/file', 'C:relative.txt', '/elsewhere', 'https://example.invalid/x', './', 'TOKEN=private'],
    }, { platform, root, laneFiles: ['src/One.ts', 'src/공백 문서.md'] }, t);
    const section = actual.split('## 주요 변경 파일\n\n')[1]!.split('\n\n')[0];
    expect(section).toBe('- `src/One.ts`\n- `src/공백 문서.md`');
  });

  it('keeps files distinct on Linux and drops absolute paths when the repository root is unknown', () => {
    const actual = formatReviewPrSummary({ ...card, changedFiles: ['A', 'a', '/srv/dev/file'] }, { platform: 'linux' }, t);
    expect(actual).toContain('- `A`\n- `a`');
    expect(actual).not.toContain('/srv');
  });

  it('omits a private instruction repeated in a public field and keeps workspace selectors out of commands', () => {
    const actual = formatReviewPrSummary({
      ...card, instruction: 'Please use the internal preview', purpose: 'Please use the internal preview',
      reportedChecks: ['pnpm --filter secret-workspace exec vitest run'],
    }, context, t);
    expect(actual).not.toMatch(/internal preview|secret-workspace/);
    expect(actual).toContain('`pnpm … exec vitest run`');
  });

  it('omits environment assignments, command arguments, transcripts, absolute paths and application check values', () => {
    const actual = formatReviewPrSummary({
      ...card, purpose: 'fix Foo=private value', unverified: [
        'TOKEN: private', 'setx EnvToken "private value"', '$env:password = private', 'export lower=private',
        'User: private', 'path /home/private', 'C:/private/path', 'line\nprivate', 'Authorization: Bearer private',
      ], reportedChecks: ['pnpm test --tag private', 'curl private'],
      evidence: { checks: [{ command: 'value #token = private', status: 'passed', source: 'app', at: 1, recordId: 'private' }] },
    }, context, t);
    expect(actual.toLowerCase()).not.toMatch(/private|secret|curl|envtoken|bearer/);
    expect(actual).toContain('앱 검증 기록 — 통과');
    expect(actual).toContain('`pnpm test …`');
  });
});
