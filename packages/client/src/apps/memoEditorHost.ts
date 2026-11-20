import { IDEContextMenu } from '../components/IDE/IDEContextMenu.js';
import { readBodyClipboard } from '../hooks/textFieldClipboard.js';

export const memoEditorHost = { ContextMenu: IDEContextMenu, readBodyClipboard };
