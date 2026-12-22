import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it } from 'vitest';
import { MODAL_EDGE_ATTR } from '../../utils/modalFocus.js';
import { LayerRoot } from './LayerRoot.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let view: ReactTestRenderer | null = null;
afterEach(() => { act(() => view?.unmount()); view = null; });

function render(node: React.JSX.Element): ReactTestRenderer {
  act(() => { view = create(node); });
  return view!;
}

describe('LayerRoot', () => {
  it('모달이 아니면 받은 것만 그린다 — 역할도 끝자리도 붙지 않는다', () => {
    const root = render(<LayerRoot className="fixed inset-0 z-menu" data-x="1"><button type="button">a</button></LayerRoot>).root.findByProps({ 'data-x': '1' });
    expect(root.props).toMatchObject({ className: 'fixed inset-0 z-menu' });
    for (const name of ['role', 'aria-modal', 'aria-label', 'data-shortcut-scope', 'tabIndex']) expect(root.props).not.toHaveProperty(name);
    expect(root.findAll((node) => node.props[MODAL_EDGE_ATTR] !== undefined)).toHaveLength(0);
  });

  it('모달이면 역할·이름·대화상자 단축키 범위가 붙고, 내용의 앞뒤에 끝자리가 선다', () => {
    const root = render(<LayerRoot modal={{ label: 'Settings' }} className="fixed inset-0 z-dialog"><button type="button">a</button></LayerRoot>).root.findByProps({ role: 'dialog' });
    expect(root.props).toMatchObject({ 'aria-modal': true, 'aria-label': 'Settings', 'data-shortcut-scope': 'dialog', tabIndex: -1 });
    expect(root.props.className).toBe('fixed inset-0 z-dialog outline-none');
    const children = root.children.map((child) => (typeof child === 'string' ? child : child.type));
    expect(children).toEqual(['div', 'button', 'div']);
    expect(root.findAll((node) => node.props[MODAL_EDGE_ATTR] !== undefined)).toHaveLength(2);
  });

  it('제목 줄로 이름을 대신하고, 확인만 묻는 창은 `alertdialog` 로 알린다', () => {
    const root = render(<LayerRoot modal={{ role: 'alertdialog', labelledBy: 't', describedBy: 'd' }}><h2 id="t">Delete?</h2><p id="d">Gone.</p></LayerRoot>).root.findByProps({ role: 'alertdialog' });
    expect(root.props).toMatchObject({ 'aria-labelledby': 't', 'aria-describedby': 'd' });
    expect(root.props['aria-label']).toBeUndefined();
  });
});
