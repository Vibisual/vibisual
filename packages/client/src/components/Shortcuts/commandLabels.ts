import { COMMANDS, type CommandId, type CommandScope } from '@vibisual/shared';

/**
 * 명령 이름 영어 원문(`t()` 의 `defaultValue` — 번역 없는 로케일에서도 빈 칸 ❌).
 * **문구에 `Ctrl+` 를 박지 않는다** — 키는 `KeyCap` 이 그린다(재매핑·mac).
 */

/** 명령 이름(영어 원문). */
export const COMMAND_LABEL_EN: Record<CommandId, string> = {
  'global.shortcutOverlay': 'Show keyboard shortcuts',
  'global.commandPalette': 'Find a command',
  'global.projectImmersion': 'Project immersive mode',
  'global.reopenClosedTab': 'Reopen closed tab',
  'global.projectNext': 'Next project',
  'global.projectPrev': 'Previous project',
  'global.toggleDebug': 'Show or hide the debug panel',
  'global.toggleDebugAlt': 'Show or hide the debug panel (alternate)',
  'canvas.copy': 'Copy selection',
  'canvas.paste': 'Paste',
  'canvas.undo': 'Undo on the canvas',
  'canvas.redo': 'Redo on the canvas',
  'canvas.redoAlt': 'Redo on the canvas (alternate)',
  'canvas.createAgent': 'Create agent',
  'canvas.createCommentBox': 'Add a comment box',
  'canvas.deleteSelection': 'Delete selection',
  'bookmark.assign': 'Assign bookmark slot',
  'bookmark.jump': 'Jump to bookmark slot',
  'ide.tabNext': 'Next session tab',
  'ide.tabPrev': 'Previous session tab',
  'ide.tabNextAlt': 'Next session tab (alternate)',
  'ide.tabPrevAlt': 'Previous session tab (alternate)',
  'ide.tabNth': 'Jump to Nth session tab',
  'ide.renameTab': 'Rename session tab',
  'ide.find': 'Find in conversation',
  'ide.textZoomIn': 'Larger conversation text',
  'ide.textZoomInAlt': 'Larger conversation text (alternate)',
  'ide.textZoomOut': 'Smaller conversation text',
  'ide.textZoomOutAlt': 'Smaller conversation text (alternate)',
  'ide.textZoomReset': 'Reset conversation text size',
  'ide.voiceToggle': 'Start or stop voice input',
  'ide.dockLeft': 'Dock window to the left',
  'ide.dockRight': 'Dock window to the right',
  'ide.dockTop': 'Dock window to the top',
  'ide.dockBottom': 'Dock window to the bottom',
  'ide.toggleMaximize': 'Maximize or restore window',
  'ide.undock': 'Undock window',
  'ide.nextWindow': 'Bring next window to the front',
  'editor.save': 'Save file',
  'editor.find': 'Find in file',
  'editor.replace': 'Replace in file',
  'editor.findNext': 'Find next',
  'editor.findPrev': 'Find previous',
  'editor.toggleMatchCase': 'Toggle match case',
  'editor.toggleWholeWord': 'Toggle match whole word',
  'editor.toggleRegex': 'Toggle regular expression',
  'editor.replaceOne': 'Replace this match',
  'editor.replaceAll': 'Replace all matches',
  'editor.goToLine': 'Go to line',
  'editor.copyLineUp': 'Copy line up',
  'editor.copyLineDown': 'Copy line down',
  'editor.moveLineUp': 'Move line up',
  'editor.moveLineDown': 'Move line down',
  'editor.deleteLine': 'Delete line',
  'editor.insertLineBelow': 'Insert line below',
  'editor.insertLineAbove': 'Insert line above',
  'editor.selectLine': 'Select line',
  'editor.indentLines': 'Indent lines',
  'editor.outdentLines': 'Outdent lines',
  'editor.toggleLineComment': 'Toggle line comment',
  'editor.toggleBlockComment': 'Toggle block comment',
  'terminal.copy': 'Copy selection',
  'terminal.paste': 'Paste',
  'terminal.copyOrPass': 'Copy selection, or send to the shell',
  'terminal.pasteAlt': 'Paste (alternate)',
  'terminal.find': 'Find in terminal',
  'terminal.composer': 'Open the input composer',
  'terminal.prevTurn': 'Previous turn',
  'terminal.nextTurn': 'Next turn',
  'terminal.selectAll': 'Select all output',
  'terminal.fontIncrease': 'Larger terminal text',
  'terminal.fontDecrease': 'Smaller terminal text',
  'terminal.fontReset': 'Reset terminal text size',
  'board.search': 'Search sessions',
  'board.searchAlt': 'Search sessions (alternate)',
  'board.next': 'Next session',
  'board.prev': 'Previous session',
  'board.reply': 'Write to the selected session',
  'board.lane': 'Show only one group',
  'board.allLanes': 'Show all groups',
};

/** 자리표를 쓰는 명령의 보충 한 줄(영어 원문). 없는 명령은 비운다. */
export const COMMAND_HINT_EN: Partial<Record<CommandId, string>> = {
  'bookmark.assign': 'Pins the current bubble or session to slot 1-10 (0 = slot 10).',
  'bookmark.jump': 'Jumps back to the bubble or session pinned to that slot.',
  'ide.tabNth': 'The last key is always the last tab, however many are open.',
  'board.lane': 'Press the same number again to show everything.',
  'terminal.copyOrPass': 'Copies when text is selected. With nothing selected the key goes to the shell, so Ctrl+C still interrupts.',
};

/** 스코프 이름(영어 원문) — 설정 화면·오버레이의 묶음 제목. */
export const SCOPE_LABEL_EN: Record<CommandScope, string> = {
  global: 'Anywhere',
  canvas: 'Canvas',
  ide: 'IDE window',
  editor: 'Code editor',
  terminal: 'Terminal',
  dialog: 'Dialogs',
  board: 'Command Center',
};

/** 스코프 설명(영어 원문) — "어디서 듣는 키인가"를 한 줄로. */
export const SCOPE_DESC_EN: Record<CommandScope, string> = {
  global: 'Works everywhere, including while typing.',
  canvas: 'Works on the bubble map.',
  ide: 'Works while an IDE window is in front.',
  editor: 'Works in the file editor.',
  terminal: 'Works in the terminal.',
  dialog: 'Works while a dialog is open.',
  board: 'Works in the Command Center window.',
};

/** 그 명령의 번역 키(없으면 식별자 그대로 — 표에 없는 값이 올 리는 없다). */
export function labelKeyOf(id: CommandId): string {
  return COMMANDS[id].labelKey;
}

/** 스코프의 번역 키. */
export function scopeLabelKey(scope: CommandScope): string {
  return `common.shortcuts.scope.${scope}`;
}

/** 스코프 설명의 번역 키. */
export function scopeDescKey(scope: CommandScope): string {
  return `common.shortcuts.scopeDesc.${scope}`;
}
