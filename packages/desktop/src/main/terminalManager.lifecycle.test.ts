import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CMD_PREFILL_DELAY_MS, DEFAULT_AGENT_CONFIG } from '@vibisual/shared';
import { conptyBuild, createTerminal, killAllTerminals, killTerminal, resizeTerminal, terminalController, writeTerminal, type TermSink } from './terminalManager';

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), killTree: vi.fn(), diagnostic: vi.fn(), adopt: vi.fn(), rootExited: vi.fn() }));
vi.mock('node-pty', () => ({ spawn: mocks.spawn }));
vi.mock('node:fs', () => ({ existsSync: () => true, statSync: () => ({ mode: 0o755 }), chmodSync: vi.fn() }));
vi.mock('@vibisual/server', () => ({
  getClaudeBin: () => ({ binPath: 'test-claude' }), buildInteractiveCliPrefill: () => ({ managed: false, prefill: 'test-claude' }),
  findManagedBin: () => null, codexBinOverride: () => null,
  buildBashTimeoutEnv: () => ({}), buildAgentTokenSaverEnv: () => ({}), prepareInteractiveRulesDir: () => null,
  buildInteractivePluginBlockForAgent: () => '', getCmdResumeSession: () => null, parseCmdTermId: () => null,
  buildCmdIdentityEnv: () => ({}), noteCmdTermKind: () => undefined, prepareCodexCmdLaunch: () => null,
  recordDiagnostic: mocks.diagnostic, killTree: mocks.killTree,
  processGuard: { adopt: mocks.adopt, rootExited: mocks.rootExited },
}));

class Terminal extends EventEmitter {
  readonly _agent = { inSocket: new EventEmitter() };
  readonly pid = 1234;
  readonly write = vi.fn();
  readonly resize = vi.fn();
  readonly kill = vi.fn();
  onData(callback: (data: string) => void) { this.on('data', callback); return { dispose: () => this.off('data', callback) }; }
  onExit(callback: (event: { exitCode: number }) => void) { this.on('exit', callback); return { dispose: () => this.off('exit', callback) }; }
}
function create(termId: string, launch: { command?: string; autoRun?: boolean } = { command: 'echo test', autoRun: false }) {
  const terminal = new Terminal(); mocks.spawn.mockReturnValueOnce(terminal);
  const sink: TermSink = { id: 'test', isAlive: () => true, sendData: vi.fn(), sendExit: vi.fn() };
  expect(createTerminal(sink, { termId, cwd: process.cwd(), config: DEFAULT_AGENT_CONFIG, ...launch })).toMatchObject({ ok: true });
  return { terminal, sink };
}
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => { killAllTerminals(); vi.useRealTimers(); });

describe('conptyBuild', () => {
  it('names the build only where node-pty runs on ConPTY', () => {
    expect(conptyBuild('win32', '10.0.26300')).toBe(26300);
    expect(conptyBuild('win32', '10.0.17763')).toBeUndefined();
    expect(conptyBuild('win32', 'garbled')).toBeUndefined();
    for (const os of ['darwin', 'linux'] as const) expect(conptyBuild(os, '25.1.0')).toBeUndefined();
  });
});

describe('PTY failures and delayed events only affect their original session', () => {
  it('preserves the actual successful exit after node-pty reports normal output EIO', () => {
    const h = create('normal-eio');
    expect(mocks.adopt).toHaveBeenCalledWith(h.terminal.pid, null, 'pty', { reapOnExit: true });
    h.terminal.emit('error', Object.assign(new Error('read EIO'), { code: 'EIO' }));
    expect(terminalController.exists('normal-eio')).toBe(true);
    expect(h.sink.sendExit).not.toHaveBeenCalled();
    expect(h.terminal.kill).not.toHaveBeenCalled();
    h.terminal.emit('exit', { exitCode: 0 });
    expect(h.sink.sendExit).toHaveBeenCalledExactlyOnceWith('normal-eio', 0);
    expect(terminalController.exists('normal-eio')).toBe(false);
    expect(mocks.rootExited).toHaveBeenCalledExactlyOnceWith(h.terminal.pid);
  });

  it('tells the viewer that lost the terminal, but not a reattach of the same viewer', () => {
    const h = create('taken');
    const viewer = (id: string) => ({ id, isAlive: () => true, sendData: vi.fn(), sendExit: vi.fn(), sendDetached: vi.fn() });
    const first = viewer('a'); const second = viewer('b');
    const spec = { termId: 'taken', cwd: process.cwd(), config: DEFAULT_AGENT_CONFIG };
    createTerminal(first, spec); createTerminal(first, spec);
    expect(first.sendDetached).not.toHaveBeenCalled();
    createTerminal(second, spec);
    expect(first.sendDetached).toHaveBeenCalledExactlyOnceWith('taken');
    h.terminal.emit('data', 'out');
    expect(second.sendData).toHaveBeenCalledWith('taken', 'out'); expect(first.sendData).not.toHaveBeenCalledWith('taken', 'out');
  });

  it.each(['input', 'output'])('reports %s failure once and retains late error listeners', (side) => {
    const h = create('failed');
    const source = side === 'input' ? h.terminal._agent.inSocket : h.terminal;
    expect(() => source.emit('error', new Error('EPIPE'))).not.toThrow();
    expect(terminalController.exists('failed')).toBe(false);
    expect(h.sink.sendExit).toHaveBeenCalledExactlyOnceWith('failed', 1);
    expect(h.terminal.kill).toHaveBeenCalledTimes(1);
    h.terminal.emit('exit', { exitCode: 9 }); source.emit('error', new Error('late'));
    expect(h.sink.sendExit).toHaveBeenCalledTimes(1);
    vi.runAllTimers(); expect(h.terminal.write).not.toHaveBeenCalled();
  });

  it('guards synchronous renderer input failure at the same operation boundary', () => {
    const h = create('write-failed'); h.terminal.write.mockImplementation(() => { throw new Error('closed'); });
    expect(() => writeTerminal('write-failed', 'text')).not.toThrow();
    expect(h.sink.sendExit).toHaveBeenCalledExactlyOnceWith('write-failed', 1);
    expect(terminalController.write('write-failed', 'later')).toBe(false);
  });

  it('an old exit, output or input error cannot remove or notify a replacement id', () => {
    const old = create('same'); killTerminal('same'); const current = create('same');
    old.terminal.emit('exit', { exitCode: 9 }); old.terminal.emit('data', 'late');
    old.terminal._agent.inSocket.emit('error', new Error('late EOF'));
    expect(terminalController.exists('same')).toBe(true);
    expect(old.sink.sendExit).not.toHaveBeenCalled(); expect(old.sink.sendData).not.toHaveBeenCalled();
    expect(current.sink.sendExit).not.toHaveBeenCalled();
    writeTerminal('same', 'new'); expect(current.terminal.write).toHaveBeenCalledWith('new');
    current.terminal.emit('exit', { exitCode: 0 });
    expect(current.sink.sendExit).toHaveBeenCalledExactlyOnceWith('same', 0);
    expect(terminalController.exists('same')).toBe(false);
  });

  it('clears only the failed PTY while other terminals keep accepting input', () => {
    const failed = create('first'); const healthy = create('second');
    failed.terminal.emit('error', new Error('EIO'));
    expect(terminalController.write('second', 'continue')).toBe(true);
    expect(healthy.terminal.write).toHaveBeenCalledWith('continue');
    expect(healthy.terminal.kill).not.toHaveBeenCalled();
  });
});

describe('input while an automatic launch is pending', () => {
  it('sends the launch command before early input even when a resize defers it', () => {
    const termId = 'run:agent:test';
    const { terminal } = create(termId, { command: 'echo test', autoRun: true });

    vi.advanceTimersByTime(CMD_PREFILL_DELAY_MS - 1);
    writeTerminal(termId, 'early');
    resizeTerminal(termId, 90, 25);
    writeTerminal(termId, '\r');

    vi.advanceTimersByTime(CMD_PREFILL_DELAY_MS - 1);
    expect(terminal.write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(terminal.write.mock.calls).toEqual([['echo test\r'], ['early'], ['\r']]);

    writeTerminal(termId, 'later');
    expect(terminal.write).toHaveBeenLastCalledWith('later');
  });

  it('keeps other terminals responsive while an automatic launch waits', () => {
    const run = create('run:agent:automatic', { command: 'echo test' });
    const agent = create('term:agent:main', {});
    const manual = create('run:agent:manual');

    writeTerminal('run:agent:automatic', 'queued');
    writeTerminal('term:agent:main', 'immediate agent input');
    writeTerminal('run:agent:manual', 'immediate manual input');

    expect(run.terminal.write).not.toHaveBeenCalled();
    expect(agent.terminal.write).toHaveBeenCalledExactlyOnceWith('immediate agent input');
    expect(manual.terminal.write).toHaveBeenCalledExactlyOnceWith('immediate manual input');
  });

  it('discards early input when a pending launch is stopped and replaced', () => {
    const termId = 'run:agent:test';
    const previous = create(termId, { command: 'echo old' });
    writeTerminal(termId, 'old input');
    killTerminal(termId);
    const current = create(termId, { command: 'echo new' });

    vi.runAllTimers();
    expect(previous.terminal.write).not.toHaveBeenCalled();
    expect(current.terminal.write).toHaveBeenCalledExactlyOnceWith('echo new\r');
  });
});
