import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveKeymap, type CommandId } from '@vibisual/shared';

import { __resetCommandRegistry, isCommandLive, runCommand, useCommand } from '../../hooks/useCommand.js';
import { useCommandPaletteStore } from '../../stores/commandPalette.js';
import { useKeymapStore } from '../../stores/keymap.js';
import { CommandPalette } from './CommandPalette.js';
import { CommandPaletteHost } from './CommandPaletteHost.js';

vi.mock('react-i18next', async (load) => ({ ...await load<typeof import('react-i18next')>(), useTranslation: () => ({ t: (key: string, o?: Record<string, unknown>) => String(o?.['defaultValue'] ?? o?.['name'] ?? key) }) }));
vi.mock('react-dom', async (load) => ({ ...await load<typeof import('react-dom')>(), createPortal: (node: unknown) => node }));

const ran: Array<{ id: CommandId; code: string }> = [];
let answer = true;
let renderer: ReactTestRenderer | null = null;

function Screen(): null {
  useCommand('canvas.copy', (e) => { ran.push({ id: 'canvas.copy', code: e.code }); return answer; });
  useCommand('board.lane', (e) => { ran.push({ id: 'board.lane', code: e.code }); return true; });
  return null;
}

const input = (): ReactTestInstance => renderer!.root.findByType('input');
const rows = (): ReactTestInstance[] => renderer!.root.findAll((n) => n.type === 'li' && n.props['role'] === 'option');
const type = (value: string): void => { act(() => { input().props['onChange']({ target: { value } }); }); };
function key(name: string, isComposing = false): void {
  act(() => { input().props['onKeyDown']({ key: name, nativeEvent: { isComposing }, stopPropagation: () => {}, preventDefault: () => {} }); });
}
const settle = (): void => { act(() => { vi.runOnlyPendingTimers(); }); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, setTimeout, clearTimeout, location: { hash: '#command=1' } });
  useKeymapStore.setState({ resolved: resolveKeymap({}, 'win32') });
  useCommandPaletteStore.setState({ open: true, origin: null, recent: [], idleName: null });
  act(() => { renderer = create(<><Screen /></>); });
  act(() => { renderer!.update(<><Screen /><CommandPalette shell="other" /></>); });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  ran.length = 0;
  answer = true;
  __resetCommandRegistry();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('명령 찾기 판 — 키보드만으로', () => {
  it('찾아서 Enter 로 실행한다 — 판을 닫은 다음에, 그 명령의 처리기를', () => {
    type('copy selection');
    key('Enter');
    expect(useCommandPaletteStore.getState()).toMatchObject({ open: false, recent: ['cmd:canvas.copy'] });
    // 초점이 원래 자리로 돌아간 뒤에 부른다.
    expect(ran).toEqual([]);
    settle();
    expect(ran).toEqual([{ id: 'canvas.copy', code: 'KeyC' }]);
  });

  it('한글 조합을 확정하는 Enter 로는 실행하지 않는다', () => {
    type('copy selection');
    key('Enter', true);
    expect(useCommandPaletteStore.getState().open).toBe(true);
  });

  it('듣는 화면이 없는 명령은 흐리게 서고 눌러도 실행되지 않는다', () => {
    type('save file');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.props['aria-disabled']).toBe(true);
    expect(rows()[0]!.props['onClick']).toBeUndefined();
    key('Enter');
    expect(useCommandPaletteStore.getState().open).toBe(true);
  });

  it('숫자를 고르는 명령은 두 번째 단계로 넘어가고, Esc 는 앞 단계로 돌아온다', () => {
    type('show only one');
    key('Enter');
    expect(useCommandPaletteStore.getState().open).toBe(true);
    expect(rows()).toHaveLength(5);
    key('Escape');
    expect(useCommandPaletteStore.getState().open).toBe(true);
    type('show only one');
    key('Enter');
    key('ArrowDown');
    key('Enter');
    settle();
    expect(ran).toEqual([{ id: 'board.lane', code: 'Digit2' }]);
  });

  it('할 일이 없던 명령은 이름을 남겨 아래에 알린다', () => {
    answer = false;
    type('copy selection');
    key('Enter');
    settle();
    expect(useCommandPaletteStore.getState().idleName).toBe('Copy selection');
  });
});

describe('여는 곳', () => {
  it('같은 키가 열고 닫으며, 단축키 판을 부르면 비켜선다', () => {
    useCommandPaletteStore.setState({ open: false });
    const overlay = vi.fn();
    function Other(): null { useCommand('global.shortcutOverlay', () => { overlay(); }); return null; }
    vi.stubGlobal('document', { activeElement: null, getElementById: () => null });
    act(() => { renderer!.update(<><Screen /><Other /><CommandPaletteHost /></>); });
    expect(isCommandLive('global.commandPalette')).toBe(true);
    act(() => { runCommand('global.commandPalette'); });
    expect(useCommandPaletteStore.getState().open).toBe(true);
    act(() => { runCommand('global.shortcutOverlay'); });
    expect(useCommandPaletteStore.getState().open).toBe(false);
    expect(overlay).toHaveBeenCalledTimes(1);
    act(() => { runCommand('global.commandPalette'); });
    act(() => { runCommand('global.commandPalette'); });
    expect(useCommandPaletteStore.getState().open).toBe(false);
  });
});
