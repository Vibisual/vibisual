import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { AppErrorBoundary } from '../Layout/AppErrorBoundary.js';
import { resetAreaFailures } from '../Layout/areaFailure.js';
import { PermissionPromptStack, PermissionStreamCard } from './PermissionPromptStack.js';

vi.mock('react-dom', () => ({ createPortal: (children: React.ReactNode) => children }));
vi.mock('../Layout/LayerRoot.js', () => ({ LayerRoot: ({ children, style }: { children: React.ReactNode; style: object }) => <div data-layer-root="" style={style}>{children}</div> }));
// 카드가 답 단추를 짓는 자리에서 던지게 한다 — 도구 이름이 'Broken' 인 요청만.
vi.mock('../../utils/permissionChoices.js', async (load) => {
  const actual = await load<typeof import('../../utils/permissionChoices.js')>();
  return { ...actual, permissionFooterButtons: (...args: Parameters<typeof actual.permissionFooterButtons>) => {
    if (JSON.stringify(args).includes('Broken')) throw new Error('card failed');
    return actual.permissionFooterButtons(...args);
  } };
});

const request = (requestId: string, toolName: string, createdAt = 0): PermissionRequest => ({
  requestId, agentId: 'a1', subAgentId: 's1', agentLabel: 'Agent', agentColor: '#3B82F6', projectName: 'p',
  toolName, toolInput: { url: toolName }, createdAt, expiresAt: Date.now() + 60_000,
} as PermissionRequest);

let view: ReactTestRenderer;
const respond = vi.fn(async () => true);
const original = useGraphStore.getState().respondPermission;

beforeEach(() => {
  resetAreaFailures();
  respond.mockClear();
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { hash: '' }, setInterval, clearInterval }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { body: {} }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  useGraphStore.setState({ respondPermission: respond, activeProject: 'p' });
});
afterEach(() => {
  act(() => view?.unmount());
  useGraphStore.setState({ respondPermission: original, pendingPermissions: {}, activeProject: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const alerts = () => view.root.findAll((n) => typeof n.type === 'string' && n.props['role'] === 'alert');
const press = (action: string): void => { act(() => { (view.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };

describe('권한 카드 한 장의 오류 격리', () => {
  it('대화 안 카드가 죽으면 그 자리에 알리고, [닫기]는 요청을 거절한다', () => {
    act(() => { view = create(<AppErrorBoundary><p>neighbour</p><PermissionStreamCard permission={{ request: request('r1', 'Broken'), total: 1 }} /></AppErrorBoundary>); });
    expect(alerts()).toHaveLength(1);
    expect(view.root.findAllByType('p').some((n) => n.children[0] === 'neighbour')).toBe(true);
    expect(view.root.findAllByProps({ 'data-layer-root': '' })).toHaveLength(0);
    press('close');
    expect(respond).toHaveBeenCalledWith('r1', 'reject_once', 'user-cancel');
  });

  it('팝업으로 선 카드 하나가 죽어도 다른 요청의 카드는 그대로 답할 수 있다', () => {
    useGraphStore.setState({ pendingPermissions: { good: request('good', 'WebFetch', 1), bad: request('bad', 'Broken', 2) } });
    act(() => { view = create(<AppErrorBoundary><PermissionPromptStack /></AppErrorBoundary>); });
    expect(alerts()).toHaveLength(1);
    expect(JSON.stringify(view.toJSON())).toContain('WebFetch');
    press('close');
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith('bad', 'reject_once', 'user-cancel');
  });

  it('뒤에 쌓인 카드가 죽었으면 앞 카드가 비킬 때까지 덮지 않는다', () => {
    useGraphStore.setState({ pendingPermissions: { bad: request('bad', 'Broken', 1), good: request('good', 'WebFetch', 2) } });
    act(() => { view = create(<AppErrorBoundary><PermissionPromptStack /></AppErrorBoundary>); });
    expect(alerts()).toHaveLength(0);
    act(() => { useGraphStore.setState({ pendingPermissions: { bad: request('bad', 'Broken', 1) } }); });
    expect(alerts()).toHaveLength(1);
  });
});
