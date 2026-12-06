import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentReview, ReviewRequest } from '@vibisual/shared';
import ko from '../../i18n/locales/ko.json';
import { AgentReviewCard } from './AgentReviewCard.js';
import { AgentReportCard } from './AgentReportCard.js';
import { ReviewEvidenceSection } from './ReviewEvidenceSection.js';
import { resetStreamToggles } from './streamToggle.js';

const store = { ideStreamDensity: 'standard', agentFeedbacks: {}, reviewRequests: [] as ReviewRequest[] };
vi.mock('../../stores/graphStore.js', () => ({ useGraphStore: (select: (s: typeof store) => unknown) => select(store) }));
vi.mock('./CardPathText.js', () => ({ CardPathText: ({ text }: { text: string }) => text }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({
  i18n: { language: 'ko' },
  t: (key: string, values?: Record<string, unknown>): string => {
    const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], ko);
    return String(value ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''));
  },
}) }));

const original: AgentReview = {
  id: 'card', agentId: 'agent', changes: ['Updated parser'],
  checkpoints: [], note: 'All checks passed.', createdAt: 5,
};
const review: AgentReview = {
  ...original, changedFiles: ['src/parser.ts'], reportedChecks: ['pnpm test', 'pnpm e2e'],
  unverified: ['Touch interaction'],
  evidence: { checks: [
    { command: 'pnpm test', status: 'passed', source: 'shell', recordId: 'run-1', at: 1, exitCode: 0 },
    { command: 'pnpm lint', status: 'failed', source: 'shell', recordId: 'run-2', at: 2, exitCode: 2 },
    { command: 'Check navigation', status: 'interrupted', source: 'app', recordId: 'run-3', at: 3 },
    { command: 'pnpm build', status: 'unverified', source: 'shell', recordId: 'run-4', at: 4 },
  ] },
};
let view: ReactTestRenderer | undefined;
function mount(element: React.JSX.Element): void {
  act(() => { view = create(element); });
}
function text(): string {
  return JSON.stringify(view!.toJSON());
}
function openDetails(): void {
  const label = ko.ide.card.showDetails.split(' (')[0]!;
  const button = view!.root.findAllByType('button')
    .find((b) => b.findAllByType('span').some((s) => String(s.children[0]).startsWith(label)))!;
  act(() => button.props.onClick());
}
beforeEach(() => {
  store.ideStreamDensity = 'standard';
  store.reviewRequests = [];
  resetStreamToggles();
});
afterEach(() => { act(() => view?.unmount()); view = undefined; });

describe('review card execution evidence', () => {
  it('keeps the evidence folded and shows only a command whose last run failed', () => {
    mount(<AgentReviewCard review={review} />);
    expect(text()).toContain('pnpm lint');
    expect(text()).toContain('종료 코드 2');
    for (const folded of ['src/parser.ts', 'Touch interaction', '종료 코드 0', 'pnpm e2e', ko.ide.review.evidence.recordedChecks]) {
      expect(text()).not.toContain(folded);
    }
    expect(view!.root.findAllByProps({ 'aria-label': ko.ide.review.prSummary.copy })).toHaveLength(0);
  });

  it('does not flag a failure the agent fixed and ran again', () => {
    const fixed: AgentReview = { ...original, evidence: { checks: [
      { command: 'pnpm test', status: 'failed', source: 'shell', recordId: 'run-1', at: 1, exitCode: 1 },
      { command: 'pnpm test', status: 'passed', source: 'shell', recordId: 'run-2', at: 2, exitCode: 0 },
    ] } };
    store.ideStreamDensity = 'compact';
    mount(<AgentReviewCard review={fixed} />);
    expect(view!.root.findByProps({ title: ko.ide.streamRenderer.clickToExpand })).toBeDefined();
    expect(text()).toContain('Updated parser');
    expect(text()).not.toContain('종료 코드');
    act(() => view!.update(<AgentReviewCard review={review} />));
    expect(view!.root.findAllByProps({ title: ko.ide.streamRenderer.clickToExpand })).toHaveLength(0);
    expect(text()).toContain('종료 코드 2');
  });

  it('shows each recorded outcome beside its command, source, time and available exit code', () => {
    mount(<AgentReviewCard review={review} />);
    openDetails();
    expect(view!.root.findAllByProps({ 'aria-label': ko.ide.review.prSummary.copy })).toHaveLength(1);
    const rows = view!.root.findAllByType('li');
    for (const [command, status, source, code] of [
      ['pnpm test', '통과', '셸 실행 기록', '종료 코드 0'],
      ['pnpm lint', '실패', '셸 실행 기록', '종료 코드 2'],
      ['Check navigation', '중단됨', '앱 검증 기록'],
      ['pnpm build', '미검증', '셸 실행 기록'],
    ] as const) {
      const row = rows.find((r) => r.findAllByType('code')[0]?.children[0] === command)!;
      const labels = row.findAllByType('span').map((s) => s.children.join(''));
      expect(labels).toContain(status);
      expect(labels).toContain(source);
      if (code) expect(labels).toContain(code);
      expect(row.findByType('time').props.dateTime).toMatch(/^1970-/);
    }
    expect(text()).toContain('src/parser.ts');
    expect(text()).toContain('Touch interaction');
    expect(text()).toContain('Agent 설명');
    expect(text()).toContain('All checks passed.');
    const unrecorded = rows.find((row) => row.findAllByType('code')[0]?.children[0] === 'pnpm e2e')!;
    expect(unrecorded.findByType('span').children).toEqual(['Agent 신고만 있음 · 미검증']);
  });

  it('reopens a compact legacy card with its original note and no recorded pass', () => {
    const legacy: AgentReview = JSON.parse(JSON.stringify(original));
    store.ideStreamDensity = 'compact';
    mount(<AgentReviewCard review={legacy} />);
    expect(text()).toContain('Updated parser');
    expect(text()).not.toContain('All checks passed.');
    act(() => view!.root.findByProps({ title: ko.ide.streamRenderer.clickToExpand }).props.onClick());
    act(() => view!.unmount());
    mount(<AgentReviewCard review={legacy} />);
    expect(text()).toContain('All checks passed.');
    openDetails();
    expect(text()).toContain('기록된 파일 목록이 없습니다.');
    expect(text()).toContain('미검증 · 실행 기록 없음');
    expect(view!.root.findAllByType('time')).toHaveLength(0);
  });

  it('keeps an unexecuted reported check visible even when the note claims success', () => {
    mount(<AgentReviewCard review={{ ...original, reportedChecks: ['pnpm test'], evidence: { checks: [] } }} />);
    openDetails();
    expect(text()).toContain('All checks passed.');
    expect(text()).toContain('미검증 · 실행 기록 없음');
    expect(text()).toContain('pnpm test');
    expect(text()).toContain('Agent 신고만 있음 · 미검증');
    expect(view!.root.findAllByType('time')).toHaveLength(0);
  });

  it('lists an incomplete record under unverified items even without a timestamp or an agent report', () => {
    const incomplete = JSON.parse('{"command":"pnpm build","status":"unverified","source":"shell","recordId":"run-5"}');
    mount(<AgentReviewCard review={{ ...original, evidence: { checks: [incomplete] } }} />);
    openDetails();
    const section = view!.root.findAllByType('h4').find((h) => h.children[0] === ko.ide.review.evidence.unverifiedItems)!.parent!;
    expect(section.findByType('code').children).toEqual(['pnpm build']);
    expect(view!.root.findAllByType('time')).toHaveLength(0);
    expect(text()).not.toContain(ko.ide.review.evidence.noneReported);
  });

  it('keeps Git changes, verification and decisions together on a merged report card', () => {
    store.reviewRequests = [{
      id: 'lane', agentId: 'agent', projectName: 'project', worktreePath: '/project',
      files: [{ path: 'from-git.ts', changeType: 'added', additions: 1, deletions: 0 }],
      diff: '', status: 'pending', decisions: [], createdAt: 5, updatedAt: 5,
    }];
    const linked = { ...review, reviewRequestId: 'lane' };
    mount(<AgentReportCard report={{ id: 'report', agentId: 'agent', createdAt: 5, did: [], userActions: [] }} review={linked} />);
    expect(text()).toContain('Git에서 확인한 변경 파일');
    expect(text()).toContain('from-git.ts');
    expect(text()).toContain(ko.ide.reviewLane.approveTitle);
    expect(text()).not.toContain('Agent가 신고한 변경 파일');
    openDetails();
    expect(text()).toContain('Agent가 신고한 변경 파일');
    expect(text()).toContain('src/parser.ts');
    expect(text()).toContain('종료 코드 0');
    expect(text()).toContain(ko.ide.reviewLane.approveTitle);
    act(() => view!.update(<ReviewEvidenceSection review={linked} readOnly />));
    expect(text()).toContain('from-git.ts');
    expect(text()).toContain('종료 코드 0');
    expect(text()).not.toContain(ko.ide.reviewLane.approveTitle);
  });
});
