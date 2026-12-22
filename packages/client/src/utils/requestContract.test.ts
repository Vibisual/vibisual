import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * §9 「누른 일이 안 되면 말한다」 (A)·(B) 의 집행 — 바꾸는 요청이 실패를 삼키지 못하게 막는다.
 * 새 요청은 `requestNotify`(알림) · `requestJson`(그 자리에 표시) · `requestQuiet`(조용히 — 주석에 까닭) 가운데 하나를 쓴다.
 * 생 `fetch` 로 바꾸는 요청을 보내는 자리는 아래 표에 개수와 까닭이 있는 것뿐이다. 표가 길어지는 것 자체가 신호다.
 */

const sources: Record<string, string> = {
  ...import.meta.glob<string>('../**/*.ts', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>('../**/*.tsx', { query: '?raw', import: 'default', eager: true }),
};

/** 자기 화면에 실패를 적는 자리 — 저장·만들기 창의 오류 칸, 카드의 오류 줄, 붙이기 실패 문구. */
const SHOWN_IN_PLACE: Readonly<Record<string, number>> = {
  'components/BubbleMap/agentCardTaskFlow.ts': 1,
  'components/BubbleMap/agentCardTaskState.ts': 1,
  'components/BubbleMap/BundleNode.tsx': 1,
  'components/CommandCenter/CommandCenterCard.tsx': 1,
  'components/IDE/autoGoalClient.ts': 1,
  'components/IDE/canvasMemoTransfer.ts': 1,
  'components/IDE/contextInventoryApi.ts': 1,
  'components/IDE/IDEConfigTrimView.tsx': 1,
  'components/IDE/IDEDebugView.tsx': 1,
  'components/IDE/IDEHooksView.tsx': 1,
  'components/IDE/TerminalInput.tsx': 1,
  'components/IDE/IDEMcpView.tsx': 2,
  'components/IDE/IDEOrchestraView.tsx': 2,
  'components/IDE/IDEPluginsView.tsx': 2,
  'components/IDE/ImageAnnotator.tsx': 1,
  'components/IDE/ReviewLaneSection.tsx': 1,
  'components/IDE/SessionSketchLayer.tsx': 1,
  'components/IDE/SessionTintLayer.tsx': 1,
  'components/IDE/skillSharingApi.ts': 1,
  'components/IDE/TeamReviewButton.tsx': 1,
  'components/IDE/terminalExtras.ts': 1,
  'components/IDE/useClaudeAutoCompact.ts': 1,
  'components/IDE/useEditorDocs.ts': 1,
  'components/IDE/useWorkspaceExplorer.ts': 1,
  'components/IDE/verificationConnection.ts': 1,
  'components/IDE/VerifyRunEvidence.tsx': 1,
  'components/IDE/workspaceImageSave.ts': 1,
  'components/Options/AccountTab.tsx': 2,
  'components/Options/BgTaskProbeSection.tsx': 1,
  'components/Options/ExternalFolderSection.tsx': 1,
  'components/Options/OptionsWindow.tsx': 2,
  'components/Options/ProcessGuardSection.tsx': 1,
  'components/Options/ProviderDefaults.tsx': 1,
  'components/Options/SessionProbeSection.tsx': 1,
  'components/Options/StorageTab.tsx': 3,
  'components/Options/TokenSaverSection.tsx': 1,
  'components/Options/WebFoldSection.tsx': 1,
  'components/Panel/AgentFeedbackSection.tsx': 1,
  'components/Panel/ApiCreditSection.tsx': 1,
  'components/Panel/CommandQueue.tsx': 1,
  'components/Panel/ContextInsurancePopup.tsx': 1,
  'components/Panel/GitStatusCard.tsx': 4,
  'components/Panel/serverControlRefusal.ts': 1,
  'components/Panel/UsagePopup.tsx': 2,
  'components/Panel/useSessionLedger.ts': 1,
  'components/Panel/WorktreeDeleteDialog.tsx': 2,
  'components/Plugins/PluginsWindow.tsx': 1,
  'components/Preview/usePreviewSnip.ts': 1,
  'hooks/useAvailableSkills.ts': 2,
  'hooks/useCanvasClipboard.ts': 1,
  'hooks/useCapturePlaytestAttach.ts': 1,
  'hooks/useLocalLlm.ts': 5,
  'hooks/useSessionStop.ts': 1,
  'hooks/useVoiceAsr.ts': 1,
  'stores/debugSessions.ts': 2,
  'stores/graph/agentCreation.ts': 2,
  'stores/graph/appThemes.ts': 4,
  'stores/graph/codexSetup.ts': 1,
  'stores/graph/commands.ts': 1,
  'stores/graph/contiBoard.ts': 1,
  'stores/graph/onboarding.ts': 2,
  'stores/graph/verification.ts': 3,
  'stores/mediaConvert.ts': 2,
};

/** 앱(스튜디오·Vibisound·3D)의 요청 묶음 — 실패를 던지고, 부른 화면이 스튜디오 알림이나 자기 오류 칸에 적는다. */
const THROWS_TO_ITS_APP: Readonly<Record<string, number>> = {
  'components/Creation/creationApi.ts': 1,
  'components/Creation/creationBlobs.ts': 2,
  'components/Creation/videoDocumentApi.ts': 3,
  'components/Vibi3D/modelDraftApi.ts': 1,
  'components/Vibi3D/useVibi3DBridge.ts': 2,
  'components/Vibi3D/vibi3dWorkflow.ts': 1,
  'components/Vibisound/soundApi.ts': 2,
  'components/Vibisound/useSoundProviders.ts': 1,
  'components/VideoStudio/studioApi.ts': 12,
  'components/VideoStudio/useStudioAgent.ts': 1,
  'components/VideoStudio/videoApi.ts': 23,
  'components/VideoStudio/videoTaskDocument.ts': 2,
};

/** 사람이 누른 일이 아니다 — 목록이 길어 POST 로 묻는 조회, 스스로 다시 보내는 저장, 창이 닫힐 때의 마지막 저장. */
const NOT_A_PRESSED_ACTION: Readonly<Record<string, number>> = {
  'components/BubbleMap/BubbleMap.tsx': 1,
  'components/BubbleMap/canvas/useCanvasPhysics.ts': 1,
  'components/IDE/useCanvasMemoReturnAvailable.ts': 1,
  'hooks/useBundleFiles.ts': 1,
  'stores/codexInventoryClient.ts': 1,
};

/** 요청을 그대로 넘기는 껍데기 — 무엇을 보낼지도, 실패를 어떻게 말할지도 부른 쪽이 정한다. */
const PASSES_THROUGH: Readonly<Record<string, number>> = {
  'components/IDE/useWorkspaceImage.ts': 1,
  'components/VideoStudio/studioMedia.ts': 1,
  'transport/index.ts': 1,
  'utils/apiRequest.ts': 1,
  'utils/workspaceMedia.ts': 4,
};

const ALLOWED: Readonly<Record<string, number>> = { ...SHOWN_IN_PLACE, ...THROWS_TO_ITS_APP, ...NOT_A_PRESSED_ACTION, ...PASSES_THROUGH };

const FETCH = /(^|\.)(fetch|apiFetch|fetchFn)$/;

/** 이 `fetch` 가 바꾸는 요청일 수 있는가 — 방식을 글자로 못 읽으면 바꾸는 것으로 친다. */
function mayChange(init: ts.Expression | undefined): boolean {
  if (!init) return false;
  if (!ts.isObjectLiteralExpression(init)) return true;
  const method = init.properties.find((p) => p.name?.getText() === 'method');
  if (!method) return init.properties.some(ts.isSpreadAssignment);
  return !(ts.isPropertyAssignment(method) && ts.isStringLiteralLike(method.initializer) && /^(GET|HEAD)$/.test(method.initializer.text));
}

/** 이 호출을 감싼 문장·함수의 앞 주석에 그 낱말이 있는가(함수 하나를 벗어나면 남의 주석이다). */
function commentedNear(node: ts.Node, text: string, word: string): boolean {
  for (let at: ts.Node | undefined = node; at && !ts.isSourceFile(at); at = at.parent) {
    const ranges = ts.getLeadingCommentRanges(text, at.getFullStart()) ?? [];
    if (ranges.some((r) => text.slice(r.pos, r.end).includes(word))) return true;
    if (ts.isFunctionDeclaration(at)) return false;
  }
  return false;
}

interface Found { rawChanges: number; silentQuiet: string[]; dropped: string[] }

function inspect(path: string, text: string): Found {
  const found: Found = { rawChanges: 0, silentQuiet: [], dropped: [] };
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const where = (node: ts.Node): string => `${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText();
      if (FETCH.test(callee) && mayChange(node.arguments[1])) found.rawChanges += 1;
      if (callee.includes('requestQuiet') && !commentedNear(node, text, '조용히')) found.silentQuiet.push(where(node));
      if (callee === 'requestJson') {
        const user = ts.isAwaitExpression(node.parent) ? node.parent.parent : node.parent;
        if (ts.isExpressionStatement(user) || ts.isVoidExpression(user)) found.dropped.push(where(node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const checked = Object.entries(sources)
  .map(([key, text]) => [key.startsWith('./') ? `utils/${key.slice(2)}` : key.replace(/^\.\.\//, ''), text] as const)
  .filter(([path, text]) => !/\.test\.|testHelpers|Fixture/.test(path) && /fetch\w*\(|request(Json|Quiet)/i.test(text))
  .map(([path, text]) => [path, path === 'utils/apiRequest.ts' ? { ...inspect(path, text), silentQuiet: [] } : inspect(path, text)] as const);

describe('바꾸는 요청은 실패를 삼키지 않는다', () => {
  it('검사기가 삼키는 자리를 알아본다', () => {
    const raw = inspect('a.ts', "void fetch('/x', { method: 'POST' }).catch(() => {}); fetch('/y'); fetch('/z', { signal }); fetch('/w', { method: 'GET' });");
    expect(raw.rawChanges).toBe(1);
    const quiet = inspect('a.ts', "function f(): void {\n  // 조용히 — 다음 박동이 다시 보낸다.\n  void requestQuiet('/x', 'POST');\n}\nfunction g(): void {\n  void requestQuiet('/y', 'POST');\n}");
    expect(quiet.silentQuiet).toEqual(['a.ts:6']);
    const dropped = inspect('a.ts', "void requestJson('/x', 'POST'); const r = await requestJson('/y', 'POST'); void requestJson('/z', 'POST').then(show);");
    expect(dropped.dropped).toEqual(['a.ts:1']);
  });

  it('훑은 파일이 비지 않았다', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(500);
    expect(checked.length).toBeGreaterThan(100);
  });

  it('생 fetch 로 바꾸는 요청을 보내는 자리는 표에 있는 것뿐이다', () => {
    const now = Object.fromEntries(checked.filter(([, f]) => f.rawChanges > 0).map(([path, f]) => [path, f.rawChanges]));
    expect(now, '새 요청은 utils/apiRequest.ts 의 requestNotify·requestJson·requestQuiet 가운데 하나를 쓸 것').toEqual({ ...ALLOWED });
  });

  it('조용히 보내는 자리마다 그 까닭이 주석에 있다', () => {
    expect(checked.flatMap(([, f]) => f.silentQuiet)).toEqual([]);
  });

  it('그 자리에 표시한다고 고른 요청의 결과를 버리지 않는다', () => {
    expect(checked.flatMap(([, f]) => f.dropped)).toEqual([]);
  });
});
