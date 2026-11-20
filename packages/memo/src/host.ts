import type { ComponentType, ReactNode } from 'react';
import type { MemoAIStatus, MemoContext, MemoTextResult } from './types.js';

/** Every core interaction is injected here; the app does not import a host package. */
export interface MemoServerHost {
  resolveProjectPath(raw: unknown): string | null;
  resolveWorkspacePath(root: string, relative: string): { abs: string; rel: string } | null;
  atomicWriteFile(filePath: string, data: string): void;
  warn(message: string): void;
  textTaskStatus(provider?: string): Promise<MemoAIStatus>;
  runTextTask(prompt: string, provider?: string): Promise<MemoTextResult>;
  resolveAppContext(project: string, itemId: string): MemoContext | null;
  getAppAIEnabled?(): boolean;
  setAppAIEnabled?(enabled: boolean): Promise<void>;
}

export interface MemoBodyClipboard {
  text: string;
  html?: string;
  markdown?: string;
  files?: File[];
}

export interface MemoContextMenuItem {
  id?: string;
  label: string;
  onClick: () => void;
  children?: MemoContextMenuItem[];
  disabled?: boolean;
  hint?: string;
  separatorBefore?: boolean;
  icon?: ReactNode;
}

export interface MemoClientHost {
  Scroll: ComponentType<{ children: ReactNode; fill?: boolean; maxHeight?: number; className?: string }>;
  useLifecycle(params: Readonly<Record<string, string>>, noteId: string | null, flush: () => Promise<boolean>): void;
  openContext(project: string, context: MemoContext): void;
  contexts(project: string): MemoContext[];
  useAIEnabled?(): boolean;
  /** onToggleTask 를 받으면 체크박스를 누를 수 있게 그리고, 그 목록 항목이 원문에서 시작하는 자리를 돌려준다. */
  Markdown?: ComponentType<{ text: string; onToggleTask?: (offset: number) => void }>;
  /**
   * Markdown 이 그린 DOM 을 그대로 고칠 수 있다(M13 (H)): 표준 태그(strong·em·del·code·ul/ol/li·blockquote·h1~h6·table·pre)로 그리고,
   * 링크는 `data-href`(주소만 적은 링크는 `data-auto`), 화면에 글자로 나오지 않는 원문은 `data-md`(그 원문)를 단 요소로 남긴다.
   * 없으면 열린 블록을 Markdown 원문 칸으로 고친다.
   */
  richEdit?: boolean;
  shortcutLabel?(combo: string): string;
  ContextMenu?: ComponentType<{
    x: number;
    y: number;
    items: MemoContextMenuItem[];
    textFieldMenu?: boolean;
    focusOnOpen?: boolean;
    onClose: () => void;
  }>;
  readBodyClipboard?(plainOnly: boolean): Promise<MemoBodyClipboard>;
  /** 미디어 경로를 응답을 통째로 싣지 않는 스트리밍 주소로 바꾼다. 없으면 경로 그대로 쓴다. */
  mediaUrl?(path: string): string;
  /** 호스트의 공용 이미지 편집창을 쓴다. `save` 는 편집본을 새 판본에서 그 첨부 자리에 끼운다(원본 파일은 남는다). 잠긴 메모에는 없다. */
  ImageEditor?: ComponentType<{ src: string; close: () => void; save?: (png: Blob) => Promise<void> }>;
}
