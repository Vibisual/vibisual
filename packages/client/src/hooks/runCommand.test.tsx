import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_IDS, defaultBindingFor, matchesBinding, placeholderDigits, resolveKeymap, type CommandId } from '@vibisual/shared';
import { useKeymapStore } from '../stores/keymap.js';
import { __resetCommandRegistry, isCommandRunnable, isInvokedByName, resolveEventScopes, runCommand, useCommand } from './useCommand.js';

const os = vi.hoisted(() => ({ current: 'win32' as 'win32' | 'darwin' | 'linux' }));
vi.mock('../utils/platform.js', async (load) => ({
  ...await load<typeof import('../utils/platform.js')>(),
  clientKeyPlatform: () => os.current,
}));

class FakeElement {
  isContentEditable = false;
  isConnected = true;
  parentElement: FakeElement | null = null;
  constructor(readonly marks: readonly string[] = [], readonly tagName = 'DIV') {}
  closest(selector: string): object | null { return this.marks.includes(selector) ? {} : null; }
}
const asTarget = (el: FakeElement): EventTarget => el as unknown as EventTarget;
const body = new FakeElement();

let renderer: ReactTestRenderer | null = null;
const seen: Array<{ id: CommandId; event: KeyboardEvent }> = [];

/** 등록된 명령 전부를 듣는 화면. 처리기는 받은 이벤트를 적기만 한다. */
function mountAll(answer: (id: CommandId) => boolean = () => true): void {
  function Probe(): null {
    for (const id of COMMAND_IDS) {
      // eslint-disable-next-line react-hooks/rules-of-hooks -- 표는 상수라 차례가 바뀌지 않는다
      useCommand(id, (event) => { seen.push({ id, event }); return answer(id); });
    }
    return null;
  }
  act(() => { renderer = create(createElement(Probe)); });
}

beforeEach(() => {
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('document', { body, documentElement: new FakeElement() });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  seen.length = 0;
  __resetCommandRegistry();
  vi.unstubAllGlobals();
  os.current = 'win32';
});

describe('이름으로 명령 부르기 (§5.4 #43 (D))', () => {
  it.each(['win32', 'darwin', 'linux'] as const)('%s — 등록된 명령 전부가 제 키를 누른 것과 같은 이벤트로 처리기에 닿는다', (platform) => {
    os.current = platform;
    const resolved = resolveKeymap({}, platform);
    useKeymapStore.setState({ resolved });
    mountAll();
    for (const id of COMMAND_IDS) {
      const binding = resolved[id] as string;
      for (const digit of placeholderDigits(binding) ?? [undefined]) {
        seen.length = 0;
        expect(runCommand(id, digit === undefined ? {} : { digit }), id).toBe(true);
        expect(seen.map((s) => s.id)).toEqual([id]);
        const { event } = seen[0]!;
        expect(matchesBinding(event, binding), id).toBe(true);
        if (digit !== undefined) expect(event.code).toBe(`Digit${digit}`);
        expect(isInvokedByName(event)).toBe(true);
      }
    }
  });

  it('키를 해제한 명령도 기본 키로 부른다', () => {
    useKeymapStore.setState({ resolved: resolveKeymap({ 'canvas.copy': null }, 'win32') });
    mountAll();
    expect(runCommand('canvas.copy')).toBe(true);
    expect(matchesBinding(seen[0]!.event, defaultBindingFor('canvas.copy', 'win32'))).toBe(true);
  });

  it('듣는 곳이 없거나 모두 넘기면 실행되지 않았다고 답한다', () => {
    expect(runCommand('canvas.copy')).toBe(false);
    mountAll((id) => id !== 'canvas.copy');
    expect(runCommand('canvas.copy')).toBe(false);
    expect(runCommand('canvas.paste')).toBe(true);
  });

  it('자리표 명령은 숫자 없이는 부르지 않는다', () => {
    mountAll();
    expect(runCommand('bookmark.jump')).toBe(false);
    expect(seen).toEqual([]);
  });

  it('편집기 명령은 그 칸을, 글을 치던 자리의 캔버스 명령은 바깥 요소를 대상으로 삼는다', () => {
    mountAll();
    const editor = new FakeElement(['[data-ide-overlay]', '[data-ide-editor-pane]'], 'TEXTAREA');
    runCommand('editor.save', { origin: asTarget(editor) });
    expect(seen.at(-1)!.event.target).toBe(editor);

    const panel = new FakeElement();
    const field = new FakeElement([], 'INPUT');
    field.parentElement = panel;
    runCommand('canvas.paste', { origin: asTarget(field) });
    expect(seen.at(-1)!.event.target).toBe(panel);

    // 원래 자리가 그 명령의 범위 밖이면 문서 몸이다.
    runCommand('canvas.paste', { origin: asTarget(editor) });
    expect(seen.at(-1)!.event.target).toBe(body);
  });
});

describe('지금 쓸 수 있는가', () => {
  it('듣는 곳이 있어야 하고, 편집기·터미널 명령은 초점이 그 안에 있어야 한다', () => {
    expect(isCommandRunnable('canvas.copy', null)).toBe(false);
    mountAll();
    expect(isCommandRunnable('canvas.copy', null)).toBe(true);
    expect(isCommandRunnable('editor.save', asTarget(body))).toBe(false);
    expect(isCommandRunnable('editor.save', asTarget(new FakeElement(['[data-ide-overlay]', '[data-ide-editor-pane]'])))).toBe(true);
    expect(isCommandRunnable('terminal.copy', asTarget(new FakeElement(['[data-ide-overlay]', '.xterm'])))).toBe(true);
    expect(isCommandRunnable('terminal.copy', asTarget(new FakeElement(['[data-ide-overlay]'])))).toBe(false);
  });
});

describe('범위 — 앱 안 창과 지휘통제실', () => {
  it('앱 안 창에서 난 키는 캔버스 명령에 닿지 않는다', () => {
    expect(resolveEventScopes(asTarget(new FakeElement(['[data-app-window]'])))).toEqual(['global']);
  });

  it('지휘통제실은 보드 범위고, 그 위에 뜬 판은 모달 범위다', () => {
    expect(resolveEventScopes(asTarget(new FakeElement(['[data-shortcut-scope="board"]'])))).toEqual(['board', 'global']);
    expect(resolveEventScopes(asTarget(new FakeElement(['[data-shortcut-scope="board"]', '[data-shortcut-scope="dialog"]'])))).toEqual(['dialog', 'global']);
  });
});
