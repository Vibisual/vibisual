import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCapturePlaytestStore } from '../../stores/capturePlaytest.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useMediaConvert } from '../../stores/mediaConvert.js';
import { useVerifyDemoStore } from '../../stores/verifyDemo.js';
import { AppErrorBoundary } from './AppErrorBoundary.js';
import { GuardedOverlay } from './GuardedOverlay.js';
import { resetAreaFailures } from './areaFailure.js';
import { OVERLAY_GATES, type OverlayGate, type OverlayKind } from './overlayGates.js';

const discardSlot = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../Auth/claudeAccountsApi.js', () => ({ discardClaudeAccountSlotIfEmpty: discardSlot }));
vi.mock('./LayerRoot.js', () => ({ LayerRoot: ({ children, style }: { children: ReactElement; style: object }) => <div data-layer={JSON.stringify(style)}>{children}</div> }));

const graph = useGraphStore.getState;
/** 창마다 여는 법. 새 창을 표에 넣으면 여기도 채워야 타입이 통과한다. */
const OPEN: Record<OverlayKind, () => void> = {
  guide: () => graph().openGuide(),
  options: () => graph().openOptions(),
  worktreeDelete: () => useGraphStore.setState({ worktreeDeleteTarget: { nodeId: 'n', label: 'n' } }),
  trashPurge: () => useGraphStore.setState({ trashPurgeTarget: { ids: ['a'] } }),
  mediaConvert: () => useMediaConvert.getState().open({ root: '/p', relPath: 'a.mkv', absPath: '/p/a.mkv', kind: 'video' }),
  localModel: () => graph().openLocalModelWindow('agent'),
  verifyDemo: () => useVerifyDemoStore.getState().openPicker('agent', 'session', 'demo'),
  auditLog: () => graph().setAuditPopupOpen(true),
  contiBoard: () => useGraphStore.setState({ contiBoardOpen: { agentId: 'a', contiId: 'c' } }),
  specBoard: () => graph().openSpecBoard('spec'),
  labPanel: () => graph().openLabPanel('lab'),
  shelfPanel: () => graph().openShelfPanel('shelf'),
  taskEdgeEdit: () => graph().openTaskEdgeEdit('edge', 0, 0),
  playtestClips: () => { useCapturePlaytestStore.setState({ openClipId: { a: 'clip-1', b: 'clip-2' } }); },
  engineChooser: () => graph().setEngineChooser({ forced: true }),
  claudeSetup: () => graph().setSetupGate({ forced: true }),
  codexSetup: () => graph().setCodexSetupGate({ forced: true }),
  codexLogin: () => graph().setCodexLoginGate({ forced: true }),
  claudeLogin: () => graph().setLoginGate({ forced: true }),
  projectFolder: () => graph().setProjectGate({ forced: true }),
};
const KINDS = Object.keys(OVERLAY_GATES) as OverlayKind[];

let view: ReactTestRenderer;
let alwaysBroken: boolean;
beforeEach(() => {
  alwaysBroken = false;
  resetAreaFailures();
  discardSlot.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  for (const kind of KINDS) OVERLAY_GATES[kind].close();
});
afterEach(() => {
  act(() => view?.unmount());
  vi.restoreAllMocks();
});

/** 열려 있는 동안만 던지는 창 — 닫기가 여는 상태를 정말로 지우지 않으면 닫은 뒤에도 또 던진다. */
function BrokenWhileOpen({ kind }: { kind: OverlayKind }): null {
  const gate: OverlayGate = OVERLAY_GATES[kind];
  if (gate.useOpenKey() !== null || alwaysBroken) throw new Error(`${kind} failed`);
  return null;
}
const mount = (kind: OverlayKind): void => {
  act(() => { view = create(<AppErrorBoundary><p>neighbour</p><GuardedOverlay kind={kind}><BrokenWhileOpen kind={kind} /></GuardedOverlay></AppErrorBoundary>); });
};
const alerts = (): number => view.root.findAllByProps({ role: 'alert' }).length;
const press = (action: string): void => { act(() => { (view.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };
const reports = (): number => vi.mocked(console.error).mock.calls.filter(([m]) => typeof m === 'string' && m.startsWith('[AreaErrorBoundary]')).length;

describe('GuardedOverlay', () => {
  it.each(KINDS)('%s — 죽어도 이웃이 남고, [닫기]가 여는 상태를 지워 다시 뜨지 않는다', (kind) => {
    mount(kind);
    expect(alerts()).toBe(0);
    act(() => { OPEN[kind](); });
    expect(alerts()).toBe(1);
    expect(view.root.findAllByType('p').some((n) => n.children[0] === 'neighbour')).toBe(true);
    const before = reports();
    press('close');
    expect(alerts()).toBe(0);
    expect(reports()).toBe(before);
    act(() => { OPEN[kind](); });
    expect(alerts()).toBe(1);
  });

  it('닫혀 있을 때 난 오류는 화면을 가리지 않고, 다음에 열 때 다시 그려 본다', () => {
    alwaysBroken = true;
    mount('options');
    expect(alerts()).toBe(0);
    act(() => { graph().openOptions(); });
    expect(alerts()).toBe(1);
    alwaysBroken = false;
  });

  it('계정을 더하다 죽은 로그인 창을 닫으면 빈 자리를 걷고, 로그인을 미룬 것으로 치지 않는다', () => {
    useGraphStore.setState({ loginGateDismissed: true });
    mount('claudeLogin');
    act(() => { graph().setLoginGate({ forced: true, dismissed: false, accountId: 'acct-new' }); });
    press('close');
    expect(discardSlot).toHaveBeenCalledWith('acct-new');
    expect(graph().loginGateForced).toBe(false);
    expect(graph().loginGateDismissed).toBe(false);
  });
});
