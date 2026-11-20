import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteRunLine, useRunSessions, type RunSession } from '../../stores/runSessions.js';
import { IDERunOutputPanel } from './IDERunOutputPanel.js';

const terminal = vi.hoisted(() => ({ create: vi.fn(), write: vi.fn(async () => {}) }));
vi.mock('../../transport/terminalTransport.js', () => ({ getTerminalTransport: () => terminal }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../stores/graphStore.js', () => ({
  useGraphStore: (select: (s: { openIDEEditorFile: () => void }) => unknown) =>
    select({ openIDEEditorFile: () => {} }),
  selectPaneProjectPath: () => null,
}));

let view: ReactTestRenderer | undefined;
let input: { value: string; isConnected: boolean };

function addRun(configId: string, status: RunSession['status'] = 'running'): string {
  const runId = `run:agent:${configId}`;
  useRunSessions.getState().upsert({
    runId, agentId: 'agent', configId, name: configId, command: 'cmd',
    debugMode: false, debugApplied: false, status, startedAt: 1,
  });
  return runId;
}

function draw(runId: string): ReactTestRenderer {
  useRunSessions.getState().openOutput(runId);
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<IDERunOutputPanel onClose={() => {}} />, {
      createNodeMock: (node) => node.type === 'input' ? input : null,
    });
  });
  view = renderer;
  return renderer;
}

async function submit(renderer: ReactTestRenderer): Promise<void> {
  const preventDefault = vi.fn();
  await act(async () => renderer.root.findByType('form').props.onSubmit({ preventDefault }));
  expect(preventDefault).toHaveBeenCalledOnce();
}

beforeEach(() => {
  vi.clearAllMocks();
  useRunSessions.setState({ sessions: {}, outputRunId: null, outputVersion: 0 });
  input = { value: '', isConnected: true };
});

afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
});

describe('run output input', () => {
  it('writes a line and Enter to the displayed run without creating a terminal', async () => {
    const firstRun = addRun('first');
    const secondRun = addRun('second');
    const renderer = draw(firstRun);

    input.value = 'echo hello';
    await submit(renderer);
    expect(input.value).toBe('');
    act(() => useRunSessions.getState().openOutput(secondRun));
    input.value = 'cd ..';
    await submit(renderer);

    expect(terminal.write.mock.calls).toEqual([[firstRun, 'echo hello\r'], [secondRun, 'cd ..\r']]);
    expect(terminal.create).not.toHaveBeenCalled();
  });

  it('keeps output visible and accepts input only while the run is active', () => {
    const runId = addRun('lifecycle', 'starting');
    noteRunLine(runId, 'C:\\workspace>');
    const renderer = draw(runId);
    expect(renderer.root.findAllByType('form')).toHaveLength(0);

    act(() => useRunSessions.getState().patch(runId, { status: 'running' }));
    expect(renderer.root.findByType('input').props['aria-label']).toBe('ide.mainArea.inputPlaceholder');

    act(() => useRunSessions.getState().patch(runId, { status: 'exited', exitCode: 0 }));
    expect(renderer.root.findAllByType('form')).toHaveLength(0);
    expect(renderer.root.findAllByType('div').some((node) => node.children.includes('C:\\workspace>'))).toBe(true);
    expect(terminal.create).not.toHaveBeenCalled();
  });

  it('rejects a submit from the previous process when a run ID is reused', async () => {
    const runId = addRun('restart');
    const renderer = draw(runId);
    const previousSubmit = renderer.root.findByType('form').props.onSubmit;
    input.value = 'echo previous';

    act(() => {
      useRunSessions.getState().patch(runId, { startedAt: 2 });
      previousSubmit({ preventDefault: vi.fn() });
    });
    expect(terminal.write).not.toHaveBeenCalled();

    input.value = 'echo current';
    await submit(renderer);
    expect(terminal.write).toHaveBeenCalledExactlyOnceWith(runId, 'echo current\r');
  });

  it('restores a command and shows an error when the terminal write fails', async () => {
    const runId = addRun('rejected-write');
    const renderer = draw(runId);
    input.value = 'echo retry';
    terminal.write.mockRejectedValueOnce(new Error('Terminal connection closed'));

    await submit(renderer);
    expect(input.value).toBe('echo retry');
    expect(renderer.root.findByProps({ role: 'alert' }).children).toEqual(['ide.mainArea.statusError']);

    await submit(renderer);
    expect(input.value).toBe('');
    expect(renderer.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
  });

  it('sends the committed line on Enter and ignores an IME Enter', async () => {
    const runId = addRun('composition');
    const renderer = draw(runId);
    const onKeyDown = renderer.root.findByType('input').props.onKeyDown;
    input.value = 'echo 한글';

    const preventImeDefault = vi.fn();
    act(() => onKeyDown({
      key: 'Enter', shiftKey: false, currentTarget: input,
      nativeEvent: { isComposing: true }, preventDefault: preventImeDefault,
    }));
    expect(preventImeDefault).toHaveBeenCalledOnce();
    expect(terminal.write).not.toHaveBeenCalled();

    const preventEnterDefault = vi.fn();
    await act(async () => onKeyDown({
      key: 'Enter', shiftKey: false, currentTarget: input,
      nativeEvent: { isComposing: false }, preventDefault: preventEnterDefault,
    }));
    expect(preventEnterDefault).toHaveBeenCalledOnce();
    expect(terminal.write).toHaveBeenCalledExactlyOnceWith(runId, 'echo 한글\r');
  });
});
