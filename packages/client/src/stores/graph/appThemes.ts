/** 앱 테마와 버블 모양. */
import type { UserDefaults } from '@vibisual/shared';
import type { AppThemeCatalog, UserDefaultsPatch } from '@vibisual/shared';
import { resolveBubbleSkin, resolveBubbleEdgeStyle } from '@vibisual/shared';
import { DEFAULT_UI_LOCALE } from '@vibisual/shared';
import { changeUiLocale } from '../../i18n/index.js';
import { requestNotify } from '../../utils/apiRequest.js';
import { structuralShare } from '../structuralShare.js';
import { API_BASE } from './storeRequests.js';
import type { UiLocale } from '@vibisual/shared';
import { type BubbleSkin, type BubbleEdgeStyle } from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

export interface AppThemeSlice {
  /** §4 — 사용자 글로벌 옵션 (Options 창 SSOT). */
  userDefaults: UserDefaults | null;
  /** §4 앱 테마 — 서버가 읽은 사용자 테마 폴더(`~/.vibisual/themes`) 목록(null = 아직). 스냅샷엔 없고 `GET /api/app-themes`·WS `app_themes_updated` 로만 온다. */
  appThemes: AppThemeCatalog | null;
  /** §4 앱 테마 — 방금 누른 테마 id(낙관). 저장값보다 먼저 본다 — 늦게 온 옛 스냅샷이 화면을 되돌리지 않게. 저장값이 같아지면 걷힌다. */
  appThemePending: string | null;
  /** Immediate canvas appearance while a partial settings write is in flight. */
  bubbleAppearancePending: Partial<{ bubbleSkin: BubbleSkin; edgeStyle: BubbleEdgeStyle }> | null;
  bubbleAppearanceSaving: boolean;
  /** 현재 UI 언어 (서버 SSOT — ProjectCheckpoint.uiLocale). */
  uiLocale: UiLocale;
  /** 서버 스냅샷 수신 시 호출 — 상태 갱신 + i18n 언어 전환. */
  applyUiLocale: (locale: UiLocale) => void;
  /** §4 — graph_snapshot 또는 user_defaults_updated 수신 시 옵션 반영. */
  applyUserDefaults: (d: UserDefaults | undefined) => void;
  /** UI에서 언어 변경 요청 — 서버 PUT /api/ui-locale 후 성공 시 applyUiLocale 호출. */
  setUiLocale: (locale: UiLocale) => Promise<void>;
  /** §4 앱 테마 — 사용자 테마 목록 반영(REST 응답 · WS `app_themes_updated`). */
  applyAppThemes: (catalog: AppThemeCatalog) => void;
  /** §4 앱 테마 — 목록을 받아 온다. `rescan` 이면 서버가 폴더를 다시 읽는다. 실패해도 던지지 않는다. */
  loadAppThemes: (opts?: { rescan?: boolean }) => Promise<boolean>;
  /**
   * §4 앱 테마 — 테마를 고른다. **누르는 순간 칠하고**(낙관 반영) 저장은 뒤에서 한다
   * (`PUT /api/user-defaults {appearance:{themeId}}` — 언어와 같은 즉시 축, 설정 창 [적용]과 무관).
   * 저장이 실패하면 낙관 반영을 거두고 `false`.
   */
  setAppTheme: (themeId: string) => Promise<boolean>;
  /** Save only the selected appearance fields; failed writes release the preview. */
  setBubbleAppearance: (patch: Partial<{ bubbleSkin: BubbleSkin; edgeStyle: BubbleEdgeStyle }>) => Promise<boolean>;
  /** §4 앱 테마 — [지금 테마로 새로 만들기]. 성공하면 새 테마 id 와 파일 이름. */
  createAppTheme: (baseId: string, name: string) => Promise<{ id: string; file: string } | null>;
  /** §4 앱 테마 — [폴더 열기]. 없으면 서버가 만들고 연다. */
  openAppThemesFolder: () => Promise<boolean>;
}

export const createAppThemeSlice = (set: SetGraph, get: GetGraph): AppThemeSlice => ({
  userDefaults: null,
  appThemes: null,
  appThemePending: null,
  bubbleAppearancePending: null,
  bubbleAppearanceSaving: false,
  uiLocale: DEFAULT_UI_LOCALE,
  applyUiLocale: (locale) => {
    set({ uiLocale: locale });
    changeUiLocale(locale);
  },
  /**
   * §4 — 사용자 옵션 반영. ⚠ **`updatedAt` 이 거꾸로 가는 payload 는 버린다**(같은 시각은 통과) — 값은 즉시 오는 WS `user_defaults_updated` 와
   * 배치 뒤에 풀리는 `graph_snapshot` 두 통로로 와서, 에이전트가 도는 동안 저장 직전 스냅샷이 저장 직후에 풀리면 옛 값이 덮여 저장 실패로 보인다.
   */
  applyUserDefaults: (d) => {
    if (d) {
      const cur = get().userDefaults;
      if (cur && typeof cur.updatedAt === 'number' && typeof d.updatedAt === 'number' && d.updatedAt < cur.updatedAt) return;
    }
    set((s) => ({
      userDefaults: structuralShare(s.userDefaults, d ?? null),
      // §4 앱 테마 — 저장값이 방금 누른 테마를 따라잡았으면 낙관 반영을 걷는다(이제 저장값이 같은 답을 낸다).
      ...(s.appThemePending !== null && d?.appearance?.themeId === s.appThemePending ? { appThemePending: null } : {}),
    }));
  },
  setUiLocale: async (locale) => {
    const saved = await requestNotify(`${API_BASE}/api/ui-locale`, 'PUT', { locale });
    if (saved.ok) get().applyUiLocale(locale);
  },
  // ─── §4 앱 테마 ───
  applyAppThemes: (catalog) => set({ appThemes: catalog }),
  loadAppThemes: async (opts) => {
    try {
      const res = await fetch(`${API_BASE}/api/app-themes${opts?.rescan ? '?rescan=1' : ''}`);
      if (!res.ok) return false;
      const catalog = await res.json() as AppThemeCatalog | null;
      if (!catalog || !Array.isArray(catalog.themes) || !Array.isArray(catalog.issues)) return false;
      get().applyAppThemes(catalog);
      return true;
    } catch {
      // 목록을 못 받았다 — 지난번에 칠한 테마(부팅 캐시)가 그대로 남는다. 테마 칸이 다시 시도한다.
      return false;
    }
  },
  setAppTheme: async (themeId) => {
    // 누르는 순간 칠한다 — 저장 왕복을 기다리면 고른 뒤 한 박자 늦게 바뀌어 "안 눌렸나"로 읽힌다.
    set({ appThemePending: themeId });
    try {
      const res = await fetch(`${API_BASE}/api/user-defaults`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appearance: { themeId } } satisfies UserDefaultsPatch),
      });
      const data = await res.json() as { ok?: boolean; userDefaults?: UserDefaults };
      if (!res.ok || data.ok !== true) throw new Error('theme save failed');
      if (data.userDefaults) get().applyUserDefaults(data.userDefaults);
      return true;
    } catch {
      // 저장 실패 — 낙관 반영을 거둔다. 남겨 두면 저장된 것으로 읽히고, 다시 켜면 옛 테마로 돌아온다.
      if (get().appThemePending === themeId) set({ appThemePending: null });
      return false;
    }
  },
  setBubbleAppearance: async (patch) => {
    // Serialize the two independent controls, including repeated events before React renders.
    if (get().bubbleAppearanceSaving) return false;
    const appearance = {
      ...(patch.bubbleSkin !== undefined ? { bubbleSkin: resolveBubbleSkin(patch.bubbleSkin) } : {}),
      ...(patch.edgeStyle !== undefined ? { edgeStyle: resolveBubbleEdgeStyle(patch.edgeStyle) } : {}),
    };
    if (Object.keys(appearance).length === 0) return true;
    set({ bubbleAppearancePending: appearance, bubbleAppearanceSaving: true });
    try {
      const res = await fetch(`${API_BASE}/api/user-defaults`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appearance } satisfies UserDefaultsPatch),
      });
      const data = await res.json() as { ok?: boolean; userDefaults?: UserDefaults };
      if (!res.ok || data.ok !== true || !data.userDefaults) return false;
      get().applyUserDefaults(data.userDefaults);
      return true;
    } catch {
      return false;
    } finally {
      // Do not restore a captured defaults object: a concurrent theme write or WS update
      // may already carry newer settings. Removing just the overlay preserves them.
      set({ bubbleAppearancePending: null, bubbleAppearanceSaving: false });
    }
  },
  createAppTheme: async (baseId, name) => {
    try {
      const res = await fetch(`${API_BASE}/api/app-themes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseId, name }),
      });
      const data = await res.json() as { ok?: boolean; id?: unknown; file?: unknown; catalog?: AppThemeCatalog };
      if (!res.ok || data.ok !== true || typeof data.id !== 'string' || typeof data.file !== 'string') return null;
      if (data.catalog && Array.isArray(data.catalog.themes)) get().applyAppThemes(data.catalog);
      return { id: data.id, file: data.file };
    } catch {
      return null;
    }
  },
  openAppThemesFolder: async () => {
    try {
      const res = await fetch(`${API_BASE}/api/app-themes/open-folder`, { method: 'POST' });
      return res.ok;
    } catch {
      return false;
    }
  },
});
