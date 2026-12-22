/** 이 PC 에 남는 화면 취향 — 탭 고정·글자 크기·읽기 방식·음성 입력. */
import type { ReadingSettings } from '../../components/IDE/reading/readingModel.js';
import { DEFAULT_READING_SETTINGS, DEFAULT_IDE_STREAM_DENSITY, DEFAULT_IDE_TEXT_ZOOM, normalizeReadingSettings } from '../../components/IDE/reading/readingModel.js';
import { normalizeTabSortAnchor } from '../../components/IDE/tabSort.js';
import {
  loadJSON,
  saveJSON,
  DEFAULT_TABBAR_KEY,
  IDE_TEXT_ZOOM_KEY,
  IDE_VOICE_DENOISE_KEY,
  IDE_VOICE_RESPACE_KEY,
  IDE_PASTE_COMPACT_KEY,
  clampIdeTextZoom,
  IDE_STREAM_DENSITY_KEY,
  normalizeStreamDensity,
  IDE_READING_KEY,
  DEFAULT_SUBAGENTS_KEY,
  TAB_PINS_KEY,
  IDE_TAB_SORT_ANCHOR_KEY,
  SUBAGENT_LABELS_KEY,
} from './storage.js';
import type { StreamDensity } from '@vibisual/shared';
import { type TabSortAnchor } from '../../components/IDE/tabSort.js';
import type { SetGraph } from './graphState.js';

export interface WindowPrefSlice {
  /** 탭 Pin(localStorage). 키 `project:<name>`·`iframe:<id>`·`subagent:<id>`. Pin 탭은 "Close Others"·"Close to the Right"·"Close All" 에서 빠지고, 개별 Close 는 무관. */
  tabPins: Record<string, true>;
  setTabPin: (key: string, pinned: boolean) => void;
  /** §5.5 #17-41 — 세션 탭 정렬 기준(localStorage): `right`(기본)면 우선순위 높은 탭이 오른쪽 끝, `left`면 왼쪽. 결과만 서버로 가고 기준은 클라 표시 설정. */
  ideTabSortAnchor: TabSortAnchor;
  setIdeTabSortAnchor: (anchor: TabSortAnchor) => void;
  /** TabBar Default 탭(localStorage, Pin 키 포맷). 부트 때 마지막 활성 탭이 없으면 이것을 연다. 스코프당 하나 — 새로 정하면 기존은 해제. */
  defaultTabbarKey: string | null;
  setDefaultTabbar: (key: string | null) => void;
  /** 에이전트 IDE 의 Default 서브에이전트(localStorage, `{ [agentId]: subAgentId }`). 마지막 활성(`selectedSubByAgent`)이 없을 때의 폴백. */
  /** 서브에이전트 탭 사용자 지정 이름. subId → 라벨. 빈 값은 저장 안 함(기본 라벨 복귀). 클라 영속. */
  subAgentLabels: Record<string, string>;
  setSubAgentLabel: (subId: string, label: string) => void;
  defaultSubAgents: Record<string, string>;
  setDefaultSubAgent: (agentId: string, subAgentId: string | null) => void;
  /**
   * §5.5 #17-38 ⑰ — 받아쓰기 마이크에 **잡음·에코 억제**를 걸 것인가. 기본 켜짐.
   * 켜면 `voiceAudioConstraints` 가 에코 제거·잡음 억제·자동 이득을 `ideal` 로 요구한다.
   */
  ideVoiceDenoise: boolean;
  setIdeVoiceDenoise: (on: boolean) => void;
  /**
   * §5.5 #17-38 ⑱ — 인식된 한국어의 **띄어쓰기를 복원**할 것인가. 기본 켜짐.
   * 엔진은 공백을 내지 않으므로(엔진 `--help` 실측) 끄면 붙어 나온 그대로 입력창에 들어간다.
   */
  ideVoiceRespace: boolean;
  setIdeVoiceRespace: (on: boolean) => void;
  /** §5.5 #17 「붙여넣기 자동 압축」 (E) — 긴 글을 붙여넣을 때 뜻이 바뀌지 않는 군더더기를 걷을 것인가. 기본 켜짐. */
  idePasteCompact: boolean;
  setIdePasteCompact: (on: boolean) => void;
  /** IDE 본문(스트림/대화) 텍스트 줌 배율(1 = 100%). Ctrl+휠로 조절. 캔버스·창 UI 와 무관. localStorage 영속. */
  ideTextZoom: number;
  /** IDE 본문 텍스트 줌 배율 설정(0.6~2.4 로 클램프 + 영속). */
  setIdeTextZoom: (z: number) => void;
  /** §5.5 #17-12 — IDE 스트림 표시 밀도(간결/표준/원문). 하단 상태바 토글로 전환. localStorage 영속. */
  ideStreamDensity: StreamDensity;
  /** 표시 밀도 설정(+영속). */
  setIdeStreamDensity: (d: StreamDensity) => void;
  /** §5.5 — IDE 읽기 설정(폭·행간·자간·글꼴 등). 상단 바 [읽기] 패널로 조절. localStorage 영속. */
  ideReading: ReadingSettings;
  /** 읽기 설정 부분 갱신(+정규화·영속). 바뀐 게 없으면 상태를 그대로 둔다. */
  setIdeReading: (patch: Partial<ReadingSettings>) => void;
  /** 읽기 설정을 연구 기본값으로 되돌린다. */
  resetIdeReading: () => void;
}

export const createWindowPrefSlice = (set: SetGraph): WindowPrefSlice => ({
  tabPins: loadJSON<Record<string, true>>(TAB_PINS_KEY, {}),
  setTabPin: (key, pinned) => set((state) => {
    const next = { ...state.tabPins };
    if (pinned) next[key] = true;
    else delete next[key];
    saveJSON(TAB_PINS_KEY, next);
    return { tabPins: next };
  }),
  ideTabSortAnchor: normalizeTabSortAnchor(loadJSON<string | null>(IDE_TAB_SORT_ANCHOR_KEY, null)),
  setIdeTabSortAnchor: (anchor) => set(() => {
    const next = normalizeTabSortAnchor(anchor);
    saveJSON(IDE_TAB_SORT_ANCHOR_KEY, next);
    return { ideTabSortAnchor: next };
  }),
  defaultTabbarKey: loadJSON<string | null>(DEFAULT_TABBAR_KEY, null),
  setDefaultTabbar: (key) => set(() => {
    saveJSON(DEFAULT_TABBAR_KEY, key);
    return { defaultTabbarKey: key };
  }),
  // §5.5 #17-38 ⑰⑱ — 둘 다 **기본 켜짐**. 저장된 값이 없거나 참·거짓이 아니면(손으로 고친
  //   localStorage) 켜진 것으로 읽는다 — 결함을 고친 쪽이 정상이고, 끄기가 예외다.
  ideVoiceDenoise: loadJSON<boolean>(IDE_VOICE_DENOISE_KEY, true) !== false,
  setIdeVoiceDenoise: (on) => set((state) => {
    if (state.ideVoiceDenoise === on) return state;
    saveJSON(IDE_VOICE_DENOISE_KEY, on);
    return { ideVoiceDenoise: on };
  }),
  ideVoiceRespace: loadJSON<boolean>(IDE_VOICE_RESPACE_KEY, true) !== false,
  setIdeVoiceRespace: (on) => set((state) => {
    if (state.ideVoiceRespace === on) return state;
    saveJSON(IDE_VOICE_RESPACE_KEY, on);
    return { ideVoiceRespace: on };
  }),
  idePasteCompact: loadJSON<boolean>(IDE_PASTE_COMPACT_KEY, true) !== false,
  setIdePasteCompact: (on) => set((state) => {
    if (state.idePasteCompact === on) return state;
    saveJSON(IDE_PASTE_COMPACT_KEY, on);
    return { idePasteCompact: on };
  }),
  ideTextZoom: clampIdeTextZoom(loadJSON<number>(IDE_TEXT_ZOOM_KEY, DEFAULT_IDE_TEXT_ZOOM)),
  setIdeTextZoom: (z) => set((state) => {
    const next = clampIdeTextZoom(z);
    if (state.ideTextZoom === next) return state;
    saveJSON(IDE_TEXT_ZOOM_KEY, next);
    return { ideTextZoom: next };
  }),
  ideStreamDensity: normalizeStreamDensity(loadJSON<string>(IDE_STREAM_DENSITY_KEY, DEFAULT_IDE_STREAM_DENSITY)),
  setIdeStreamDensity: (d) => set((state) => {
    if (state.ideStreamDensity === d) return state;
    saveJSON(IDE_STREAM_DENSITY_KEY, d);
    return { ideStreamDensity: d };
  }),
  ideReading: normalizeReadingSettings(loadJSON<unknown>(IDE_READING_KEY, null)),
  setIdeReading: (patch) => set((state) => {
    const next = normalizeReadingSettings({ ...state.ideReading, ...patch });
    // 정규화 후 값이 같으면(범위 밖 입력이 같은 값으로 잘린 경우 등) 리렌더를 만들지 않는다.
    const same = (Object.keys(next) as (keyof ReadingSettings)[]).every((k) => next[k] === state.ideReading[k]);
    if (same) return state;
    saveJSON(IDE_READING_KEY, next);
    return { ideReading: next };
  }),
  resetIdeReading: () => set(() => {
    const next = { ...DEFAULT_READING_SETTINGS };
    saveJSON(IDE_READING_KEY, next);
    return { ideReading: next };
  }),
  defaultSubAgents: loadJSON<Record<string, string>>(DEFAULT_SUBAGENTS_KEY, {}),
  setDefaultSubAgent: (agentId, subAgentId) => set((state) => {
    const next = { ...state.defaultSubAgents };
    if (subAgentId) next[agentId] = subAgentId;
    else delete next[agentId];
    saveJSON(DEFAULT_SUBAGENTS_KEY, next);
    return { defaultSubAgents: next };
  }),
  subAgentLabels: loadJSON<Record<string, string>>(SUBAGENT_LABELS_KEY, {}),
  setSubAgentLabel: (subId, label) => set((state) => {
    const next = { ...state.subAgentLabels };
    const trimmed = label.trim();
    // 빈 이름은 사용자 지정 해제 → 서버 기본 라벨(Sub #N)로 복귀.
    if (trimmed) next[subId] = trimmed; else delete next[subId];
    saveJSON(SUBAGENT_LABELS_KEY, next);
    return { subAgentLabels: next };
  }),
});
