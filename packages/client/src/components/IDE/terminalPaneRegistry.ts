// §4 (CMD ⑫ I) — 스킬·경로를 넣을 pane 을 고른다. 초점·전경 프로세스는 화면이 아는 휘발 값이라 스토어에 올리지 않는다.
import {
  cmdPaneTermId,
  collectCmdPaneIds,
  formatTerminalPathInsert,
  inferTerminalHostPlatform,
  resolveInsertPaneId,
  terminalInsertTarget,
} from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { getTerminalTransport } from '../../transport/terminalTransport.js';
import { clientOs } from '../../utils/platform.js';
import { forgetCmdTerminal, noteCmdTerminalWrite } from './cmdTerminalWatch.js';

const focusedPanes = new Map<string, string>();
const foregroundProcesses = new Map<string, string>();

function baseTermId(agentId: string, sessionId: string | null): string {
  return `term:${agentId}:${sessionId ?? 'main'}`;
}

export function noteTerminalFocus(agentId: string, sessionId: string | null, paneId: string): void {
  focusedPanes.set(baseTermId(agentId, sessionId), paneId);
}

/** 전경 프로세스명을 적는다 — 경로 따옴표를 셸 규칙으로 칠지 CLI 규칙으로 칠지가 여기서 갈린다. `undefined` = 모름. */
export function noteTerminalProcess(termId: string, name: string | undefined): void {
  if (name) foregroundProcesses.set(termId, name);
  else foregroundProcesses.delete(termId);
}

/** 지금 글자를 받을 터미널 — 마지막으로 초점이 있던 pane. */
export function focusedTermId(agentId: string, sessionId: string | null): string {
  const base = baseTermId(agentId, sessionId);
  const tree = sessionId
    ? useGraphStore.getState().subAgents[agentId]?.find((s) => s.id === sessionId)?.paneTree
    : null;
  return cmdPaneTermId(base, resolveInsertPaneId(focusedPanes.get(base), collectCmdPaneIds(tree)));
}

/** 글자를 그 터미널의 입력 줄에 넣는다(Enter ❌). 넣을 길이나 글자가 없으면 `false`. */
export function writeIntoTerminal(termId: string, text: string): boolean {
  const transport = getTerminalTransport();
  if (!transport || !text) return false;
  noteCmdTerminalWrite(termId, text);
  void transport.write(termId, text).catch(() => { /* 닫힌 터미널 — 종료 덮개가 말한다 */ });
  return true;
}

/** 이 터미널을 끈다(탭·pane 닫기). 끄기는 끝 신호를 내지 않으므로 감시도 여기서 함께 놓는다. */
export function closeTerminal(termId: string): void {
  forgetCmdTerminal(termId);
  void getTerminalTransport()?.kill(termId).catch(() => { /* 이미 끝난 터미널 */ });
}

/** 경로들을 받을 쪽 규칙으로 감싸 입력 줄에 넣는다. */
export function insertPathsIntoTerminal(agentId: string, termId: string, paths: readonly string[]): boolean {
  const first = paths[0];
  if (!first) return false;
  const text = formatTerminalPathInsert(paths, terminalInsertTarget({
    cliKind: useGraphStore.getState().agentConfigs[agentId]?.cliKind,
    foregroundProcess: foregroundProcesses.get(termId),
    platform: inferTerminalHostPlatform(first, clientOs()),
  }));
  return writeIntoTerminal(termId, text);
}
