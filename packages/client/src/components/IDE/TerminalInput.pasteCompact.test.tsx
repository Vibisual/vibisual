import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BubbleData } from '@vibisual/shared';
import { agentSessionInputKey, useGraphStore } from '../../stores/graphStore.js';
import { TerminalInput } from './IDEMainArea.js';

vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));
vi.mock('../../hooks/useSessionRunning.js', () => ({ useSessionRunning: () => false }));
vi.mock('../../hooks/useSessionStop.js', () => ({
  useSessionStop: () => ({ stopping: false, stop: vi.fn(), outcome: { kind: 'idle' }, clearOutcome: vi.fn(), forceStop: vi.fn() }),
}));
vi.mock('../../hooks/useAvailableSkills.js', () => ({
  useAvailableSkills: () => ({ skills: [], builtins: [], loaded: true, slashCommandsEnabled: true }),
}));
vi.mock('../../hooks/useVoiceDictation.js', () => ({
  useVoiceDictation: () => ({ status: 'idle', error: null, interim: '', analyserRef: { current: null }, toggle: vi.fn(), stop: vi.fn(), dismissError: vi.fn() }),
}));
vi.mock('../../hooks/useVoiceAsr.js', () => ({ useVoiceAsr: () => ({ state: null }) }));
vi.mock('../../hooks/useMicSettings.js', () => ({ useMicSettings: () => ({ openable: false }) }));
vi.mock('./VoiceInputOverlay.js', () => ({ VoiceInputOverlay: () => null }));
vi.mock('./VoiceInstallDialog.js', () => ({ VoiceInstallDialog: () => null }));
vi.mock('./MicSettingsPopup.js', () => ({ MicSettingsPopup: () => null }));
vi.mock('./IDETerminalPanes.js', () => ({ IDETerminalPanes: () => null }));
vi.mock('./StreamRenderer.js', () => ({ StreamRenderer: () => null, StreamEndGap: () => null }));
vi.mock('./ImageAnnotator.js', () => ({ ImageLightboxView: () => null }));

/** §5.5 #17 「붙여넣기 자동 압축」 (A)(D)(E) — 입력칸 배선: 편집 명령 한 번으로 넣고, 알림·[원본으로]·[끄기]·보내기 정리. */

const agentId = 'agent-paste-compact';
const sessionId = 'session-paste-compact';
const key = agentSessionInputKey(agentId, sessionId);
const ESC = '\x1b';
const noisy = Array.from({ length: 30 }, (_, i) => `${ESC}[32m[INFO]${ESC}[0m request ${i} handled   `).join('\n');
const compacted = Array.from({ length: 30 }, (_, i) => `[INFO] request ${i} handled`).join('\n');
const originalAddCommand = useGraphStore.getState().addCommand;
const send = vi.fn();
const edits = vi.fn<(command: string, value?: string) => void>();

interface FieldMock {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  focus: () => void;
  setSelectionRange: (start: number, end: number) => void;
}

let view: ReactTestRenderer | undefined;
let field: FieldMock;

beforeEach(() => {
  edits.mockReset();
  send.mockReset();
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  useGraphStore.setState({
    agents: [{ id: agentId, path: 'custom-paste' } as BubbleData],
    agentSessionInputs: {}, agentInputDrafts: {}, attachmentPreviews: {},
    agentConfigs: {}, agentProjects: {}, completedCommands: {}, queuedCommands: {},
    ideOverlays: {}, idePasteCompact: true, addCommand: send,
  });
});

afterEach(async () => {
  await act(async () => { view?.unmount(); });
  view = undefined;
  useGraphStore.setState({ addCommand: originalAddCommand });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function input(): ReactTestInstance { return view!.root.findByType('textarea'); }

/** 브라우저의 `insertText` 처럼 고른 범위를 바꾸고 input 이벤트(= onChange)를 낸다. */
async function render(): Promise<void> {
  await act(async () => {
    view = create(createElement(TerminalInput, { agentId, activeSessionId: sessionId }), {
      createNodeMock: (element) => {
        if (element.type !== 'textarea') return null;
        const doc = {
          activeElement: null as unknown,
          defaultView: { requestAnimationFrame: vi.fn() },
          execCommand: (command: string, _ui: boolean, value?: string): boolean => {
            edits(command, value);
            if (command !== 'insertText' || value === undefined) return false;
            const next = field.value.slice(0, field.selectionStart) + value + field.value.slice(field.selectionEnd);
            field.value = next;
            field.selectionStart = field.selectionEnd = field.selectionStart + value.length;
            input().props.onChange({ target: { value: next } });
            return true;
          },
        };
        field = {
          value: element.props.value as string, isConnected: true, selectionStart: 0, selectionEnd: 0,
          disabled: false, readOnly: false, style: {}, scrollHeight: 28, ownerDocument: doc,
          focus: () => { doc.activeElement = field; },
          setSelectionRange: (start: number, end: number) => { field.selectionStart = start; field.selectionEnd = end; },
        } as FieldMock;
        return field;
      },
    });
  });
}

async function paste(raw: string): Promise<ReturnType<typeof vi.fn>> {
  const preventDefault = vi.fn();
  await act(async () => {
    input().props.onPaste({
      currentTarget: field, preventDefault,
      clipboardData: { items: [], getData: (type: string) => (type === 'text/plain' ? raw : '') },
    });
  });
  return preventDefault;
}

function notice(): ReactTestInstance | undefined {
  return view!.root.findAll((node) => typeof node.type === 'string' && node.props['data-paste-compact-notice'] !== undefined)[0];
}
function button(label: string): ReactTestInstance | undefined {
  return view!.root.findAllByType('button').find((b) => b.children.includes(label));
}
function draftText(): string | undefined { return useGraphStore.getState().agentSessionInputs[key]?.text; }
function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');
}

describe('TerminalInput paste compaction', () => {
  it('inserts the compacted text with one edit command and shows the saving', async () => {
    await render();
    const preventDefault = await paste(noisy);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(edits).toHaveBeenCalledWith('insertText', compacted);
    expect(draftText()).toBe(compacted);
    expect(notice()).toBeDefined();
    expect(textOf(notice()!)).toContain('ide.mainArea.pasteCompact.notice');
    expect(textOf(notice()!)).toContain('ide.mainArea.pasteCompact.statEscapes');
  });

  it('puts back exactly what was pasted from [Restore original]', async () => {
    await render();
    await paste(noisy);
    await act(async () => { button('ide.mainArea.pasteCompact.restore')!.props.onClick(); });
    expect(edits).toHaveBeenLastCalledWith('insertText', noisy);
    expect(draftText()).toBe(noisy);
    expect(notice()).toBeUndefined();
  });

  it('lets a short paste through to the browser untouched', async () => {
    await render();
    const preventDefault = await paste('just a short line');
    expect(preventDefault).not.toHaveBeenCalled();
    expect(edits).not.toHaveBeenCalled();
    expect(notice()).toBeUndefined();
  });

  it('lets every paste through when the switch is off', async () => {
    useGraphStore.setState({ idePasteCompact: false });
    await render();
    const preventDefault = await paste(noisy);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(edits).not.toHaveBeenCalled();
  });

  it('turns the switch off from the notice and keeps [Restore original] available', async () => {
    await render();
    await paste(noisy);
    await act(async () => { button('ide.mainArea.pasteCompact.turnOff')!.props.onClick(); });
    expect(useGraphStore.getState().idePasteCompact).toBe(false);
    expect(button('ide.mainArea.pasteCompact.turnOff')).toBeUndefined();
    expect(button('ide.mainArea.pasteCompact.restore')).toBeDefined();
  });

  it('drops the notice once the compacted text is edited away', async () => {
    await render();
    await paste(noisy);
    await act(async () => { input().props.onChange({ target: { value: 'something else' } }); });
    expect(notice()).toBeUndefined();
  });

  it('drops the notice when the prompt is sent', async () => {
    await render();
    await paste(noisy);
    await act(async () => { button('ide.mainArea.run')!.props.onClick(); });
    expect(send).toHaveBeenCalledWith(agentId, compacted, sessionId, []);
    expect(notice()).toBeUndefined();
  });
});
