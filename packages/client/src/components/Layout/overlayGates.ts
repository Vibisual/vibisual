import { discardClaudeAccountSlotIfEmpty } from '../Auth/claudeAccountsApi.js';
import { useCapturePlaytestStore } from '../../stores/capturePlaytest.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useMediaConvert } from '../../stores/mediaConvert.js';
import { useVerifyDemoStore } from '../../stores/verifyDemo.js';
import type { ZLayerName } from '../../theme/zLayers.js';

/**
 * §9 (D) — 늘 마운트되어 있으면서 스토어 값으로 뜨는 팝업·게이트가 **무엇으로 열려 있고 무엇으로 닫히는가**.
 * 복구 화면의 [닫기]가 이 `close` 를 부른다. 창마다 평소 [닫기]·[나중에]와 같은 일을 해야 다시 뜨지 않는다.
 */
export interface OverlayGate {
  /** 지금 떠 있는 까닭(대상). 닫혀 있으면 null — 그때의 오류는 화면에 알리지 않는다. */
  readonly useOpenKey: () => unknown;
  readonly close: () => void;
  readonly titleKey?: string;
  /** 복구 상자가 설 층. 기본은 팝업 층. */
  readonly layer?: ZLayerName;
}

/** 저절로 뜰 수 있는 게이트 — [나중에]를 눌렀으면(그리고 다시 부르지 않았으면) 닫힌 것이다. */
function gateKey(forced: boolean, dismissed: boolean): string | null {
  if (forced) return 'forced';
  return dismissed ? null : 'auto';
}

const LATER = { forced: false, dismissed: true } as const;
const graph = useGraphStore.getState;

export const OVERLAY_GATES = {
  guide: {
    useOpenKey: () => useGraphStore((s) => s.guideCategory),
    close: () => graph().closeGuide(),
    titleKey: 'panel.guide.title',
  },
  options: {
    useOpenKey: () => useGraphStore((s) => s.optionsCategory),
    close: () => graph().closeOptions(),
    titleKey: 'panel.options.title',
  },
  worktreeDelete: {
    useOpenKey: () => useGraphStore((s) => s.worktreeDeleteTarget),
    close: () => graph().closeWorktreeDelete(),
    titleKey: 'panel.worktreeDelete.title',
  },
  trashPurge: {
    useOpenKey: () => useGraphStore((s) => s.trashPurgeTarget),
    close: () => graph().closeTrashPurge(),
  },
  mediaConvert: {
    useOpenKey: () => useMediaConvert((s) => s.request),
    close: () => useMediaConvert.getState().close(),
  },
  localModel: {
    useOpenKey: () => useGraphStore((s) => s.localModelWindow),
    close: () => graph().closeLocalModelWindow(),
    titleKey: 'localModel.title',
  },
  verifyDemo: {
    useOpenKey: () => useVerifyDemoStore((s) => s.pickerFor ?? s.window),
    close: () => {
      useVerifyDemoStore.getState().closePicker();
      useVerifyDemoStore.getState().closeWindow();
    },
  },
  // 머리줄 안에서 뜬다 — 가두지 않으면 헤더가 함께 멈춘다.
  auditLog: {
    useOpenKey: () => useGraphStore((s) => (s.auditPopupOpen ? 'open' : null)),
    close: () => graph().setAuditPopupOpen(false),
  },
  // 아래 여섯은 캔버스 안에 선다 — 가두지 않으면 하나가 죽을 때 캔버스가 함께 멈추고, 열림이 스토어에 남아 다시 시도해도 또 죽는다.
  contiBoard: {
    useOpenKey: () => useGraphStore((s) => s.contiBoardOpen),
    close: () => graph().closeContiBoard(),
    layer: 'BOARD',
  },
  specBoard: {
    useOpenKey: () => useGraphStore((s) => s.specBoardOpenId),
    close: () => graph().closeSpecBoard(),
    titleKey: 'canvas.spec.title',
    layer: 'BOARD',
  },
  labPanel: {
    useOpenKey: () => useGraphStore((s) => s.labPanelOpenId),
    close: () => graph().closeLabPanel(),
    titleKey: 'canvas.lab.title',
    layer: 'BOARD',
  },
  shelfPanel: {
    useOpenKey: () => useGraphStore((s) => s.shelfPanelOpenId),
    close: () => graph().closeShelfPanel(),
    titleKey: 'canvas.shelf.title',
    layer: 'BOARD',
  },
  taskEdgeEdit: {
    useOpenKey: () => useGraphStore((s) => s.taskEdgeEditPopup),
    close: () => graph().closeTaskEdgeEdit(),
  },
  playtestClips: {
    useOpenKey: () => useCapturePlaytestStore((s) => (Object.values(s.openClipId).some((id) => id !== undefined) ? s.openClipId : null)),
    close: () => {
      const { openClipId, openClip } = useCapturePlaytestStore.getState();
      for (const bubbleId of Object.keys(openClipId)) openClip(bubbleId, null);
    },
  },
  engineChooser: {
    useOpenKey: () => useGraphStore((s) => gateKey(s.engineChooserForced, s.engineChooserDismissed)),
    close: () => graph().setEngineChooser(LATER),
    titleKey: 'panel.engineChooser.title',
    layer: 'GATE',
  },
  claudeSetup: {
    useOpenKey: () => useGraphStore((s) => gateKey(s.setupGateForced, s.setupGateDismissed)),
    close: () => graph().setSetupGate(LATER),
    titleKey: 'panel.setup.title',
    layer: 'GATE',
  },
  codexSetup: {
    useOpenKey: () => useGraphStore((s) => gateKey(s.codexSetupGateForced, s.codexSetupGateDismissed)),
    close: () => graph().setCodexSetupGate(LATER),
    titleKey: 'panel.codexSetup.title',
    layer: 'GATE',
  },
  codexLogin: {
    useOpenKey: () => useGraphStore((s) => gateKey(s.codexLoginGateForced, s.codexLoginGateDismissed)),
    close: () => graph().setCodexLoginGate(LATER),
    titleKey: 'panel.codexLogin.title',
    layer: 'GATE',
  },
  claudeLogin: {
    useOpenKey: () => useGraphStore((s) => gateKey(s.loginGateForced, s.loginGateDismissed)),
    close: () => {
      // 계정 추가를 접는 것은 "로그인을 미룬다"가 아니다 — `LoginWindow` 의 닫기와 같은 갈래.
      const adding = graph().loginGateAccountId;
      if (adding !== null) void discardClaudeAccountSlotIfEmpty(adding);
      graph().setLoginGate(adding === null ? LATER : { forced: false });
    },
    titleKey: 'panel.login.title',
    layer: 'GATE',
  },
  projectFolder: {
    useOpenKey: () => useGraphStore((s) => gateKey(s.projectGateForced, s.projectGateDismissed)),
    close: () => graph().setProjectGate(LATER),
    titleKey: 'panel.projectFolder.title',
    layer: 'GATE',
  },
} as const satisfies Record<string, OverlayGate>;

export type OverlayKind = keyof typeof OVERLAY_GATES;
