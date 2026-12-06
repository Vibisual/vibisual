import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LabRun, LabVariant } from '@vibisual/shared';
import { LAB_ACCEPTANCE_COMMAND_MAX } from '@vibisual/shared';
import i18n from '../../i18n/index.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { LabNode } from '../BubbleMap/LabNode.js';
import { LabPanel } from './LabPanel.js';

vi.mock('../BubbleMap/useCanvasNodeSelection.js', () => ({ useCanvasNodeSelection: () => ({}) }));

const variants: LabVariant[] = [
  { id: 'failed', label: 'Failed check', config: {}, result: { status: 'success', costUsd: 0.01, acceptance: {
    status: 'failed', criteria: ['pnpm test'], checks: [
      { command: 'pnpm test', status: 'failed', source: 'shell', recordId: '1', at: 1, exitCode: 1 },
    ],
  } } },
  { id: 'unchecked', label: 'Missing checks', config: {}, result: { status: 'success', acceptance: {
    status: 'unverified', criteria: ['pnpm lint'], checks: [], missingCriteria: ['pnpm lint'],
  } } },
  { id: 'stop', label: 'Stopped early', config: {}, result: { status: 'stopped', acceptance: {
    status: 'unverified', criteria: [], checks: [],
  } } },
  { id: 'legacy', label: 'Past default', config: { model: 'next-model' }, result: { status: 'success', costUsd: 0, additions: 0, summary: 'All checks passed' } },
  { id: 'passed', label: 'Verified variant', config: { model: 'next-model' }, result: { status: 'success', costUsd: 0.25, testedConfig: { model: 'tested-model' }, acceptance: {
    status: 'passed', criteria: ['pnpm test'], checks: [
      { command: 'pnpm test', status: 'passed', source: 'shell', recordId: '2', at: 2, exitCode: 0 },
    ],
  } } },
];
const run: LabRun = {
  id: 'lab', projectName: 'project', title: 'Lab', task: 'Update parser', variants, status: 'done',
  acceptanceCriteria: ['pnpm build'], promotedVariantId: 'legacy', x: 0, y: 0, width: 180, height: 140,
  createdAt: 1, updatedAt: 2,
};
let view: ReactTestRenderer;
const initial = useGraphStore.getState();
beforeEach(() => {
  vi.stubGlobal('document', Object.assign(new EventTarget(), { documentElement: {} }));
  useGraphStore.setState({ labRuns: [run], labPanelOpenId: run.id });
  void i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => view?.unmount());
  useGraphStore.setState(initial, true);
  vi.unstubAllGlobals();
});
function panel(): void {
  act(() => { view = create(<LabPanel />); });
}

it('shows separate run and acceptance outcomes with the checks saved for each variant', () => {
  panel();
  expect(view.root.findAllByType('th').map((th) => th.children[0])).toEqual(expect.arrayContaining(['Run status', 'Acceptance criteria']));
  const rows = view.root.findByType('tbody').findAllByType('tr');
  for (const [i, [execution, acceptance, canPromote]] of [
    ['Exited normally', 'Not met', false], ['Exited normally', 'Unverified', false],
    ['Stopped', 'Unverified', false], ['Exited normally', 'Unverified · No execution record', false],
    ['Exited normally', 'Met', true],
  ].entries()) {
    const cells = rows[i]!.findAllByType('td');
    expect(cells[4]!.findByType('span').children).toEqual([execution]);
    expect(cells[5]!.findAllByType('summary')[0]?.children ?? cells[5]!.findByType('span').children).toEqual([acceptance]);
    expect(rows[i]!.findAllByType('button').find((b) => b.children[0] === i18n.t('canvas.lab.promote'))!.props.disabled).toBe(!canPromote);
    expect(rows[i]!.findAllByType('code').some((node) => node.children[0] === 'pnpm build')).toBe(false);
  }
  expect(rows[0]!.findAllByType('span').some((s) => s.children[0] === i18n.t('ide.runningSubagents.exitCode', { code: 1 }))).toBe(true);
  expect(rows[1]!.findAllByType('li')[0]!.findByType('code').children).toEqual(['pnpm lint']);
  expect(rows[1]!.findAllByType('li')[0]!.findByType('span').children).toEqual(['Unverified · No execution record']);
  expect(rows[3]!.findAllByType('span').some((s) => s.children.includes('Default'))).toBe(true);
  expect(rows[3]!.findAllByType('code')).toHaveLength(0);
  expect(rows[3]!.findAllByType('td')[1]!.children).toEqual(['—']);
  expect(rows[3]!.findAllByType('td')[8]!.children).toEqual(['+0 / —']);
  expect(rows[4]!.findAllByType('td')[1]!.children).toEqual(['tested-model']);
});

it('shows the cheapest qualifying variant even if a failed check or a legacy run cost less', () => {
  const props = {
    id: 'lab', type: 'labNode', selected: false, dragging: false, draggable: true, selectable: true,
    deletable: true, isConnectable: true, positionAbsoluteX: 0, positionAbsoluteY: 0, zIndex: 0,
    data: { ...run, labRunId: run.id },
  };
  act(() => { view = create(<LabNode {...props} />); });
  expect(view.root.findAllByType('span').some((s) => s.children.includes('Verified variant'))).toBe(true);
  act(() => { view.update(<LabNode {...props} data={{ ...props.data, variants: variants.slice(0, -1) }} />); });
  expect(view.root.findAllByType('button').some((b) => b.children[0] === 'Run all (4)')).toBe(true);
});

it('waits for edits to be saved before starting and sends the updated criteria once', async () => {
  let release!: (value: Response) => void;
  const fetch = vi.fn((url: string) => url.endsWith('/start')
    ? Promise.resolve(Response.json({ ok: true, data: run }))
    : new Promise<Response>((resolve) => { release = resolve; }));
  vi.stubGlobal('fetch', fetch);
  panel();
  const editor = view.root.findAllByType('textarea')[1]!;
  act(() => editor.props.onChange({ target: { value: 'pnpm lint\npnpm test' } }));
  const start = view.root.findAllByType('button').find((b) => b.children.includes('Run all'))!;
  await act(async () => { editor.props.onBlur(); start.props.onClick(); });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/lab-runs\/lab$/), expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ acceptanceCriteria: ['pnpm lint', 'pnpm test'] }),
  }));
  await act(async () => { release(Response.json({ ok: true, data: { ...run, acceptanceCriteria: ['pnpm lint', 'pnpm test'] } })); });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/lab-runs\/lab\/start$/), expect.objectContaining({ method: 'POST' }));
});

it('keeps invalid criteria out of a run and lets Escape close the lab', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  panel();
  const editor = view.root.findAllByType('textarea')[1]!;
  act(() => editor.props.onChange({ target: { value: 'x'.repeat(LAB_ACCEPTANCE_COMMAND_MAX + 1) } }));
  expect(view.root.findAllByType('button').find((b) => b.children.includes('Run all'))!.props.disabled).toBe(true);
  act(() => { document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); });
  expect(useGraphStore.getState().labPanelOpenId).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps an unsaved edit visible after a failed save and does not launch with the old criteria', async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  panel();
  const editor = view.root.findAllByType('textarea')[1]!;
  act(() => editor.props.onChange({ target: { value: 'pnpm test' } }));
  await act(async () => { view.root.findAllByType('button').find((b) => b.children.includes('Run all'))!.props.onClick(); });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/lab-runs\/lab$/), expect.objectContaining({ method: 'PATCH' }));
  expect(editor.props.value).toBe('pnpm test');
  expect(view.root.findByProps({ role: 'alert' }).children).toEqual([i18n.t('panel.options.saveFailed')]);
  await act(async () => { view.root.findByProps({ 'aria-label': i18n.t('common.close') }).props.onClick(); });
  expect(useGraphStore.getState().labPanelOpenId).toBeNull();
});
