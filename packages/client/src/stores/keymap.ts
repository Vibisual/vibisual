import { create } from 'zustand';
import {
  COMMANDS,
  COMMAND_IDS,
  defaultKeymap,
  normalizeKeymapOverrides,
  resolveKeymap,
  type CommandId,
  type KeymapOverrides,
} from '@vibisual/shared';
import { clientKeyPlatform } from '../utils/platform.js';
import { requestNotify } from '../utils/apiRequest.js';

/**
 * §6 — **지금 도는 단축키.** 정본 표는 `shared/keymap.ts` 의 `COMMANDS`, 여기는 **사용자가 바꾼 것만**(`overrides`) — 기본값을 담지 않아야
 * 판올림에서 기본 바인딩을 고치면 안 건드린 칸이 따라간다. `graphStore` 밖(기계의 값 · 저쪽은 스냅샷마다 `set()` 수십 번).
 * 영속은 서버, 다른 창은 WS `keymap_updated`.
 */

interface KeymapState {
  /** 사용자가 바꾼 것만. `null` = 해제(키보드에서 내림). */
  overrides: KeymapOverrides;
  /** 기본값 + 덮어쓰기 = 지금 도는 바인딩. **디스패처가 매 키 입력마다 읽는 값이다.** */
  resolved: Record<CommandId, string | null>;
  /** 서버에서 한 번이라도 받아 왔는가(설정 화면이 "아직 로딩 중"을 구분한다). */
  loaded: boolean;

  /** 서버·WS 에서 온 덮어쓰기를 반영. */
  applyOverrides: (raw: unknown) => void;
  /** 최초 1회 서버에서 읽어 온다. */
  fetchKeymap: () => Promise<void>;
  /** 바인딩 하나를 바꾼다(`null` = 해제). 화면을 먼저 옮기고 저장은 뒤따른다. */
  setBinding: (id: CommandId, binding: string | null) => Promise<void>;
  /** 그 명령만 기본값으로. */
  resetBinding: (id: CommandId) => Promise<void>;
  /** 전부 기본값으로. */
  resetAll: () => Promise<void>;
}

/** 두 덮어쓰기가 같은가(불필요한 리렌더·저장을 막는다). */
function sameOverrides(a: KeymapOverrides, b: KeymapOverrides): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

type SavedKeymap = { overrides?: unknown } | undefined;

/** 저장 실패 — 그 요청이 바꾼 칸만 앞 값으로 되돌린다. 통째로 되돌리면 그 사이 바꾼 다른 칸까지 지워진다. */
function restoreBinding(id: CommandId, before: KeymapOverrides, get: () => KeymapState): void {
  const next: KeymapOverrides = { ...get().overrides };
  const was = before[id];
  if (was === undefined) delete next[id];
  else next[id] = was;
  get().applyOverrides(next);
}

export const useKeymapStore = create<KeymapState>((set, get) => ({
  overrides: {},
  resolved: resolveKeymap({}, clientKeyPlatform()),
  loaded: false,

  applyOverrides: (raw) => {
    const overrides = normalizeKeymapOverrides(raw, clientKeyPlatform());
    // 같은 값이면 통지하지 않는다 — `resolved` 는 디스패처가 매 키 입력마다 읽는 참조라
    // 무의미하게 갈아끼우면 그것을 구독하는 힌트 전부가 함께 다시 그려진다.
    if (get().loaded && sameOverrides(get().overrides, overrides)) return;
    set({ overrides, resolved: resolveKeymap(overrides, clientKeyPlatform()), loaded: true });
  },

  fetchKeymap: async () => {
    try {
      const r = await fetch('/api/keymap');
      const data = await r.json() as { overrides?: unknown };
      get().applyOverrides(data?.overrides ?? {});
    } catch {
      // 못 읽으면 기본 바인딩 그대로 — 단축키가 통째로 죽는 것보다 낫다.
      set({ loaded: true });
    }
  },

  setBinding: async (id, binding) => {
    // 화면을 기다리게 하지 않는다. 저장이 실패하면 그 칸만 앞 값으로 되돌리고 까닭은 알림이 말한다.
    const before = get().overrides;
    const next: KeymapOverrides = { ...get().overrides, [id]: binding };
    set({ overrides: next, resolved: resolveKeymap(next, clientKeyPlatform()) });
    const saved = await requestNotify<SavedKeymap>('/api/keymap', 'PUT', { overrides: { [id]: binding } });
    if (!saved.ok) restoreBinding(id, before, get);
    else if (saved.data?.overrides) get().applyOverrides(saved.data.overrides);
  },

  resetBinding: async (id) => {
    const before = get().overrides;
    const next = { ...before };
    delete next[id];
    set({ overrides: next, resolved: resolveKeymap(next, clientKeyPlatform()) });
    const saved = await requestNotify<SavedKeymap>('/api/keymap', 'PUT', { reset: [id] });
    if (!saved.ok) restoreBinding(id, before, get);
    else if (saved.data?.overrides) get().applyOverrides(saved.data.overrides);
  },

  resetAll: async () => {
    const before = get().overrides;
    set({ overrides: {}, resolved: resolveKeymap({}, clientKeyPlatform()) });
    const saved = await requestNotify<SavedKeymap>('/api/keymap', 'DELETE');
    if (!saved.ok) get().applyOverrides({ ...before, ...get().overrides });
    else if (saved.data?.overrides) get().applyOverrides(saved.data.overrides);
  },
}));

/**
 * 지금 그 명령에 배정된 바인딩. 없으면(해제) `null`.
 *
 * ⚠ **선택자는 문자열 하나를 돌려준다** — `resolved` 객체째 구독하면 아무 명령이나 바뀔 때마다
 * 모든 힌트가 다시 그려진다(§9 "버블은 자기 키만 구독"과 같은 규율).
 */
export function selectBinding(id: CommandId) {
  return (s: KeymapState): string | null => s.resolved[id];
}

/** 그 명령이 기본값에서 바뀌었는가(설정 화면의 "변경한 것만 보기"). */
export function isRemapped(overrides: KeymapOverrides, id: CommandId): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, id);
}

/** 내보내기용 — 사용자가 바꾼 것만 담은 한 장(기기를 옮겨도 손이 안 바뀐다). */
export function exportKeymap(overrides: KeymapOverrides): string {
  return JSON.stringify({ version: 1, keymap: overrides }, null, 2);
}

/** 가져오기 — 모르는 명령·못 읽는 바인딩은 shared 정규화가 버린다. 못 읽으면 `null`. */
export function parseKeymapImport(text: string): KeymapOverrides | null {
  try {
    const parsed = JSON.parse(text) as { keymap?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return null;
    // 통째로 `{ "canvas.copy": "Ctrl+X" }` 형태로 붙여 넣는 사람도 있다 — 둘 다 받는다.
    const raw = parsed.keymap ?? parsed;
    return normalizeKeymapOverrides(raw, clientKeyPlatform());
  } catch {
    return null;
  }
}

/** 표를 그리는 쪽이 쓰는 목록(스코프 순 → 표 순서). */
export function commandsInScopeOrder(): CommandId[] {
  return [...COMMAND_IDS].sort((a, b) => {
    const sa = COMMANDS[a].scope;
    const sb = COMMANDS[b].scope;
    if (sa === sb) return COMMAND_IDS.indexOf(a) - COMMAND_IDS.indexOf(b);
    return 0;
  });
}

/** 기본 바인딩(설정 화면의 "되돌리기" 미리보기). */
export const DEFAULT_KEYMAP = defaultKeymap(clientKeyPlatform());
