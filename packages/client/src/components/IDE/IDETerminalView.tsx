import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isComposingKeyEvent } from '../../utils/inputComposition.js';
import { useTranslation } from 'react-i18next';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import '@xterm/xterm/css/xterm.css';
import { useGraphStore } from '../../stores/graphStore.js';
import { TerminalCardSniffer, type TerminalCard } from './terminalCardSniffer.js';
import { IDETerminalCardRail } from './IDETerminalCardRail.js';
import { TerminalComposer } from './TerminalComposer.js';
import { TerminalOverlay, type TerminalOverlayState } from './TerminalOverlay.js';
import { TerminalSearchBar } from './TerminalSearchBar.js';
import { attachTerminalComposition } from './terminalComposition.js';
import { attachTerminalExtras, pasteTerminalText, readClipboardImages, uploadTerminalImage } from './terminalExtras.js';
import { insertPathsIntoTerminal, noteTerminalFocus, noteTerminalProcess, writeIntoTerminal } from './terminalPaneRegistry.js';
import {
  TERMINAL_SEARCH_DEFAULTS,
  isUsableSearchQuery,
  terminalSearchOptions,
  toggleSearchFlag,
  type TerminalSearchResult,
} from './terminalSearch.js';
import { getTerminalTransport } from '../../transport/terminalTransport.js';
import { getCmdTerminalWatch } from './cmdTerminalWatch.js';
import { isTerminalReply } from './terminalEngineSignals.js';
import { resizeKeepingTop } from './terminalResize.js';
import { TerminalStateTracker } from './terminalStateSniffer.js';
import { IDETerminalEngineBar } from './IDETerminalEngineBar.js';
import { useTerminalEngine } from './useTerminalEngine.js';
import {
  cmdPaneTermId,
  clampTerminalScrollback,
  resolveCmdCliKind,
  frameComposerInsert,
  CMD_STATE_TICK_MS,
  CMD_PROCESS_POLL_MS,
  CMD_PANE_MAX,
  TERMINAL_RESIZE_DEBOUNCE_MS,
  type CmdTerminalState,
} from '@vibisual/shared';
import { useOutsidePressDismiss } from '../../hooks/usePopupDismiss.js';
// §6 — 어떤 키가 복사·붙여넣기인지는 레지스트리가 정한다(여기 키를 적지 않는다).
import { useCommand } from '../../hooks/useCommand.js';
import type { CommandId } from '@vibisual/shared';
import { KeyHint } from '../Shortcuts/KeyHint.js';
import { useTitleWithBinding } from '../Shortcuts/useBindingLabel.js';
import { openWebSearch } from './webSearchUrl.js';
import { reportPreviewUrlIfLoopback } from './reportPreviewUrl.js';
import { TERMINAL_FONT_STACK, ensureTerminalFonts } from '../../utils/terminalFont.js';
import { useXtermTheme } from '../../theme/xtermTheme.js';
import { useElementWidth } from '../../hooks/useElementWidth.js';
import { placeCanvasMenu } from '../BubbleMap/canvasMenuPlacement.js';
import { terminalChipParts, terminalRailOverlays } from './ideResponsive.js';
import { followVisibleViewport, viewportMaxHeight, visibleViewport } from './popupPlacement.js';
import { requestQuiet } from '../../utils/apiRequest.js';

// §4 — 임베디드 인터랙티브 터미널 뷰(`executionMode === 'interactive-terminal'`, `IDEMainArea` 분기). 셸+claude prefill PTY 에 붙는다.
// I/O 는 transport 로 — 데스크톱 IPC(`window.api.terminal.*`)·모바일 `/ws` 브리지(LAN 한정). 둘 다 없을 때만 안내 폴백.

interface IDETerminalViewProps {
  agentId: string;
  /** 세션(탭) id — null = 메인 탭. 탭마다 독립 PTY(termId=term:agentId:session)로 "+"=새 cmd 터미널. */
  sessionId: string | null;
  /** §4 (CMD ⑤) — 그리는 pane. 단일은 `'0'`(접미사 없음), 분할은 `term:<agentId>:<session>#<paneId>` 로 PTY 가 pane 마다 뜬다. */
  paneId?: string;
  /** §4 (⑤) — 이 pane 을 좌우/상하로 쪼갠다. 없으면 우클릭 메뉴에 항목이 뜨지 않는다. */
  onSplit?: (paneId: string, dir: 'row' | 'column') => void;
  /** §4 (⑤) — 이 pane 을 닫는다(형제가 자리를 물려받는다). */
  onClosePane?: (paneId: string) => void;
  /** §4 (⑤) — 이 pane 만 임시 전체화면(zoom) 토글. */
  onToggleZoom?: (paneId: string) => void;
  /** §4 (⑤) — 지금 이 pane 이 zoom 상태인가(메뉴 라벨 분기). */
  zoomed?: boolean;
  /** §4 (⑤) — 현재 세션 탭의 pane 개수(상한 도달 시 split 항목 비활성). */
  paneCount?: number;
}

const FONT_SIZE_KEY = 'vibisual.terminal.fontSize';
const FONT_SIZE_DEFAULT = 13;
const FONT_SIZE_MIN = 8;
const FONT_SIZE_MAX = 28;

/** 붙여넣기 실패·경로 복사 안내가 떠 있는 시간(ms). */
const NOTICE_MS = 4000;
/** 화면·scrollback 지우기 + 커서 home — main 의 재부착 replay 와 같은 머리라 카드 스니퍼도 여기서 비운다. */
const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';

function clampFont(n: number): number {
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(n)));
}

// 측정 가능한 크기일 때만 true. 0 크기(숨은 탭)에서 fit/resize 하면 RenderService dimensions 가 비어 이후 `Viewport.syncScrollArea` 가 터진다 — fit 류는 이 가드 뒤에서만.
function hostMeasurable(el: HTMLElement | null): el is HTMLElement {
  return !!el && el.clientWidth > 0 && el.clientHeight > 0 && el.isConnected;
}

// §4 (CMD) — 글꼴이 늦게 실린 뒤 셀 폭을 다시 재게 한다. xterm(5.5.0)은 `fontFamily`/`fontSize` 가 바뀔 때만 재고 같은 값 재대입은 무시해 다른 값을 거쳐 되돌린다.
function remeasureCells(term: Terminal): void {
  term.options.fontFamily = `${TERMINAL_FONT_STACK}, monospace`;
  term.options.fontFamily = TERMINAL_FONT_STACK;
}

function readStoredFontSize(): number {
  try {
    const raw = window.localStorage.getItem(FONT_SIZE_KEY);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? clampFont(n) : FONT_SIZE_DEFAULT;
  } catch {
    return FONT_SIZE_DEFAULT;
  }
}

// §4 (CMD) — 팔레트는 Catppuccin Mocha(MIT, 색값 자유) ANSI 16색 그대로 — 손으로 고른 색은 채도가 튄다. 배경만 한 단 어두운 crust(#11111b) — 본문(gray-950)보다 밝으면 붕 떠 보인다.
// 테마의 `terminal.*` 토큰(`APP_THEME_TOKEN_SPECS`, 라이트 = Latte)이며 `useXtermTheme()` 으로 받는다.

/** §4 (CMD) — 행간 1.38(실측 기본선). 1.0 은 줄이 맞붙고 1.6 을 넘으면 CLI 상자가 세로로 늘어진다. */
const TERMINAL_LINE_HEIGHT = 1.38;

// 글꼴 스택은 로그인 화면의 터미널 연출과 **같은 값을 써야** 해서 공용 모듈에 둔다.

export function IDETerminalView({ agentId, sessionId, paneId = '0', onSplit, onClosePane, onToggleZoom, zoomed = false, paneCount = 1 }: IDETerminalViewProps): React.JSX.Element {
  const { t } = useTranslation();
  const hostRef = useRef<HTMLDivElement>(null);
  // cwd = 그 에이전트가 속한 프로젝트 루트(ProjectInfo.path). config = 그 에이전트의 AgentConfig.
  const projectName = useGraphStore((s) => s.agentProjects[agentId]);
  const cwd = useGraphStore((s) => (projectName ? s.projects[projectName]?.path : undefined));
  const config = useGraphStore((s) => s.agentConfigs[agentId]);
  // 설정이 **늦게 와도** 터미널이 생기게 effect 는 유무만 본다 — 값은 ref 로 읽어 설정을 고칠 때마다 다시 만들지 않는다.
  const hasConfig = !!config;
  const configRef = useRef(config);
  configRef.current = config;
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;

  // 세션(탭)마다 독립 termId. IDE 를 닫았다 열거나 탭을 다시 그려도 같은 termId 로 reattach → 보존.
  // §4 (⑤) — pane 이 갈리면 `#<paneId>` 가 붙는다. pane `'0'` 은 접미사가 없어 **기존 termId 와
  //   바이트 단위로 같다** → 이미 떠 있던 세션·`sessions.json` 의 `--resume` 키가 그대로 이어진다.
  const termId = useMemo(
    () => cmdPaneTermId(`term:${agentId}:${sessionId ?? 'main'}`, paneId),
    [agentId, sessionId, paneId],
  );

  // §4 (③) — scrollback 은 한 값에서 나온다: xterm 의 `scrollback` 과 desktop PTY 링버퍼 상한이
  //   같은 숫자를 쓰므로 "화면엔 있는데 Ctrl+F 로는 안 찾히는" 구간이 사라진다.
  const scrollbackLines = useGraphStore((st) => clampTerminalScrollback(st.userDefaults?.advanced?.terminalScrollbackLines));
  const scrollbackRef = useRef(scrollbackLines);
  scrollbackRef.current = scrollbackLines;

  // §4 — 데스크톱 IPC·모바일 `/ws` 공통 transport(모듈 참조라 안정).
  const transport = useMemo(() => getTerminalTransport(), []);

  // xterm 인스턴스/애드온 — effect 밖(메뉴·검색바·폰트 버튼 핸들러)에서 조작하려고 ref 로 보관.
  const termRef = useRef<Terminal | null>(null);
  // §4 앱 테마 — 터미널 색표는 고른 테마의 `terminal.*` 토큰에서 온다. 만드는 순간의 값은 ref 로 읽고
  //   (테마를 바꿨다고 PTY 를 다시 붙이지 않게), 바뀌면 아래 effect 가 떠 있는 터미널에 그대로 얹는다.
  const xtermTheme = useXtermTheme();
  const xtermThemeRef = useRef(xtermTheme);
  xtermThemeRef.current = xtermTheme;
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.theme = { ...xtermTheme };
  }, [xtermTheme]);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  // GPU 렌더러 — 컨텍스트 손실 시 스스로 물러나므로 null 이 될 수 있다(그때는 DOM 렌더러).
  const webglRef = useRef<WebglAddon | null>(null);
  // §4 (CMD ①) — 이 pane 의 상태 감지기. 스니퍼 콜백·cleanup 에서 접근하려고 ref 로 보관.
  const trackerRef = useRef<TerminalStateTracker | null>(null);
  // §4 (CMD ③) — 크기 동기화(fit + PTY resize)를 예약하는 **단일 창구**. 아래 effect 가 채운다.
  //   폰트 확대/축소도 이 창구를 타야 "+"연타가 리사이즈 N회로 번지지 않는다(리사이즈 1회 = ConPTY
  //   화면 전체 리페인트 1벌이므로, 횟수가 그대로 중복 출력으로 남는다).
  const scheduleSizeSyncRef = useRef<(() => void) | null>(null);
  const fontSizeRef = useRef<number>(typeof window !== 'undefined' ? readStoredFontSize() : FONT_SIZE_DEFAULT);

  const [fontSize, setFontSize] = useState<number>(fontSizeRef.current);
  // §4 — CMD 카드(신고/질문/검수/목록). 마커 줄은 숨기고 카드는 우측 DOM 패널이 그린다.
  const [cards, setCards] = useState<TerminalCard[]>([]);
  // §4 (CMD) — pane 이름표에 쓰는 값들. 창을 여럿 쪼개 놓으면 **어느 창이 무엇인지**가 화면에
  //   전혀 없었다(경계선 한 줄이 전부라 넷으로 나누면 어디가 어디인지 세어 봐야 했다).
  //   프로세스명은 이미 상태 신고에 싣고 있던 값을 그대로 쓴다 — 새로 캐지 않는다.
  const [fgProcess, setFgProcess] = useState<string | undefined>(undefined);
  const [paneState, setPaneState] = useState<CmdTerminalState | undefined>(undefined);
  const [focused, setFocused] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFlags, setSearchFlags] = useState(TERMINAL_SEARCH_DEFAULTS);
  const [searchResult, setSearchResult] = useState<TerminalSearchResult | null>(null);
  // §4 (CMD ⑫ A·I) — 종료·빼앗김·재시작 확인 안내. `liveRef` 는 지금 이 화면의 키가 PTY 로 가도 되는가(끝났거나 빼앗겼으면 ❌).
  const [overlay, setOverlay] = useState<TerminalOverlayState | null>(null);
  const liveRef = useRef(true);
  const restartRef = useRef<(() => void) | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // 카드 레일을 옆에 세울지 위에 띄울지 — 터미널 칸(레일 포함) **자기 폭**으로 묻는다(뷰포트 ❌).
  //   칸 폭은 레일이 서든 말든 같으므로(레일은 이 칸 안에서 터미널과 나눠 쓴다) 판정이 진동하지 않는다.
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = useElementWidth(bodyRef);
  const railOverlay = terminalRailOverlays(bodyWidth);
  const cli = resolveCmdCliKind(config?.cliKind);
  const harnessNote = cli.bin && terminalChipParts(bodyWidth).note ? t('ide.terminal.harnessNote', { cli: cli.label }) : '';
  // §4 (CMD 2차 ⑩~⑫) — 엔진이 제어열로 말한 상태·턴 표지. 배선은 훅이 갖고 여기서는 부착 한 번과 머리줄 조각뿐이다.
  const terminalEngine = useTerminalEngine({ agentId, sessionId, termId, hostRef, transport });

  const hasTerminalApi = !!transport;

  // ── 편의 동작들 (메뉴 버튼 + 키보드 핸들러 공용) ──────────────────────────
  const copySelection = useCallback(() => {
    const term = termRef.current;
    if (!term || !term.hasSelection()) return;
    const text = term.getSelection();
    if (text) void navigator.clipboard?.writeText(text).catch(() => {});
  }, []);

  // §4 (CMD ⑫ E) — 그림은 첨부 저장소에 올려 경로로 넣는다(Enter ❌).
  const insertImages = useCallback(async (images: readonly File[]): Promise<void> => {
    try {
      const paths: string[] = [];
      for (const image of images) paths.push(await uploadTerminalImage(agentId, image));
      if (liveRef.current) insertPathsIntoTerminal(agentId, termId, paths);
    } catch (e) {
      setNotice(t('ide.terminal.imagePasteFailed', { error: e instanceof Error ? e.message : String(e) }));
    }
  }, [agentId, termId, t]);

  const paste = useCallback(async (): Promise<void> => {
    if (!transport || !navigator.clipboard || !liveRef.current) return;
    // 글이 있으면 글이 먼저다 — 표·문서 복사는 그림을 덤으로 싣는다.
    const text = await navigator.clipboard.readText().catch(() => '');
    const term = termRef.current;
    if (text) { if (term) pasteTerminalText(term, text); return; }
    const images = await readClipboardImages().catch(() => []);
    if (images.length > 0) await insertImages(images);
  }, [transport, insertImages]);

  // §4 (CMD ⑬) — 작성기의 글을 한 덩어리로 입력 줄에 채운다(Enter ❌).
  const insertComposed = useCallback((text: string): boolean => {
    const term = termRef.current;
    if (!transport || !term || !liveRef.current) return false;
    return writeIntoTerminal(termId, frameComposerInsert(text, term.modes.bracketedPasteMode));
  }, [transport, termId]);
  const openComposer = useCallback(() => setComposerOpen(true), []);
  const closeComposer = useCallback(() => { setComposerOpen(false); termRef.current?.focus(); }, []);

  const selectAll = useCallback(() => {
    termRef.current?.selectAll();
  }, []);

  // §5.5 #17-3 (판올림 번호 발급 대기) — 고른 글자를 기본 브라우저에서 검색(스트림 메뉴와 같은 함수).
  const searchWeb = useCallback(() => {
    const term = termRef.current;
    if (!term || !term.hasSelection()) return;
    openWebSearch(term.getSelection());
  }, []);

  // §4 — CMD 질문 카드 "즉시 전송": PTY 에 prefill 만(줄바꿈 ❌ — Enter 는 사람이, ToS 인루프).
  const sendPromptToTerminal = useCallback((prompt: string) => {
    if (writeIntoTerminal(termId, prompt)) termRef.current?.focus();
  }, [termId]);

  const clearCards = useCallback(() => setCards([]), []);

  const clearTerminal = useCallback(() => {
    termRef.current?.clear();
    termRef.current?.focus();
  }, []);

  const applyFontSize = useCallback((next: number) => {
    const size = clampFont(next);
    fontSizeRef.current = size;
    setFontSize(size);
    try { window.localStorage.setItem(FONT_SIZE_KEY, String(size)); } catch { /* private mode */ }
    const term = termRef.current;
    if (!term) return;
    term.options.fontSize = size;
    // §4 (CMD ③) — 여기서 곧바로 fit+resize 하지 않고 **디바운스 창구**에 맡긴다. 폰트를 한 단계
    //   올릴 때마다 PTY 를 리사이즈하면 ConPTY 가 그때마다 화면을 통째로 다시 뱉어(실측) 같은
    //   배너가 단계 수만큼 쌓인다. 연타해도 멎은 뒤 한 번만 PTY 에 통지한다.
    scheduleSizeSyncRef.current?.();
  }, []);

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    // 다음 프레임에 입력 포커스 + 기존 선택을 검색어로 프리필.
    requestAnimationFrame(() => {
      const sel = termRef.current?.hasSelection() ? termRef.current.getSelection() : '';
      if (sel) setSearchQuery(sel);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    searchRef.current?.clearDecorations();
    setSearchResult(null);
    termRef.current?.focus();
  }, []);

  const runSearch = useCallback((dir: 'next' | 'prev', incremental = false) => {
    const search = searchRef.current;
    if (!search) return;
    if (!isUsableSearchQuery(searchQuery, searchFlags)) {
      search.clearDecorations();
      setSearchResult(null);
      return;
    }
    const options = terminalSearchOptions(searchFlags, xtermThemeRef.current, incremental);
    if (dir === 'next') search.findNext(searchQuery, options);
    else search.findPrevious(searchQuery, options);
  }, [searchQuery, searchFlags]);

  // 키보드 핸들러는 effect(1회) 안에서 attach 되므로, 최신 콜백을 ref 로 넘겨 stale 클로저 방지.
  const actionsRef = useRef({ copySelection, paste, selectAll, clearTerminal, applyFontSize, openSearch, insertImages });
  actionsRef.current = { copySelection, paste, selectAll, clearTerminal, applyFontSize, openSearch, insertImages };

  // 툴팁 안의 키도 레지스트리에서 — 재매핑하면 이 문구가 함께 바뀐다.
  const findTitle = useTitleWithBinding(t('ide.terminal.find'), 'terminal.find');
  const composerTitle = useTitleWithBinding(t('ide.terminal.composer'), 'terminal.composer');

  /** 이 터미널의 키인가 — 이벤트 자리가 내 host 안일 때만 받는다(아니면 뒤에 마운트된 터미널이 키를 가져간다). */
  const isMine = useCallback((e: KeyboardEvent): boolean => {
    const host = hostRef.current;
    return !!host && e.target instanceof Node && host.contains(e.target);
  }, []);

  useCommand('terminal.copy', (e) => {
    if (!isMine(e)) return false;
    actionsRef.current.copySelection();
  });
  useCommand('terminal.paste', (e) => {
    if (!isMine(e)) return false;
    void actionsRef.current.paste();
  });
  // 선택이 없으면 **셸의 것**이다(SIGINT) — `false` 를 돌려주면 그대로 흘러 내려간다.
  useCommand('terminal.copyOrPass', (e) => {
    if (!isMine(e) || !termRef.current?.hasSelection()) return false;
    actionsRef.current.copySelection();
  });
  useCommand('terminal.pasteAlt', (e) => {
    if (!isMine(e)) return false;
    void actionsRef.current.paste();
  });
  useCommand('terminal.find', (e) => {
    if (!isMine(e)) return false;
    actionsRef.current.openSearch();
  });
  useCommand('terminal.composer', (e) => {
    if (!isMine(e)) return false;
    openComposer();
  });
  useCommand('terminal.selectAll', (e) => {
    if (!isMine(e)) return false;
    actionsRef.current.selectAll();
  });
  useCommand('terminal.fontIncrease', (e) => {
    if (!isMine(e)) return false;
    actionsRef.current.applyFontSize(fontSizeRef.current + 1);
  });
  useCommand('terminal.fontDecrease', (e) => {
    if (!isMine(e)) return false;
    actionsRef.current.applyFontSize(fontSizeRef.current - 1);
  });
  useCommand('terminal.fontReset', (e) => {
    if (!isMine(e)) return false;
    actionsRef.current.applyFontSize(FONT_SIZE_DEFAULT);
  });

  // ── xterm 생성/재부착 ────────────────────────────────────────────────────
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // transport 부재(터미널 불가 환경) — 안내는 JSX 폴백이 처리하므로 여기선 no-op.
    if (!transport || !configRef.current) return;

    // 새 터미널/세션 부착 시 카드 패널을 비운다. reattach 면 아래 replay 가 buffer 의 마커로 재구성.
    setCards([]);
    setOverlay(null);
    setSearchResult(null);
    liveRef.current = true;

    const term = new Terminal({
      fontFamily: TERMINAL_FONT_STACK,
      fontSize: fontSizeRef.current,
      lineHeight: TERMINAL_LINE_HEIGHT,
      cursorBlink: true,
      // 터미널의 커서는 블록이다. 'bar'(얇은 세로 막대)는 텍스트 에디터의 관습이라, 셸 앞에 서면
      // "여기가 입력 자리"라는 신호가 눈에 덜 걸린다 — 특히 출력이 흐르는 중에는 거의 안 보인다.
      cursorStyle: 'block',
      // 포커스를 잃으면 속을 비운 테두리로. 창을 여럿 띄웠을 때 **지금 타이핑이 가는 곳**이 하나로 보인다.
      cursorInactiveStyle: 'outline',
      // 상자·블록 문자(U+2500~259F)를 글꼴이 아니라 xterm 이 직접 그린다. 동봉 글꼴의 서브셋에는
      // 이 범위가 없고, 있더라도 행간을 1 보다 키우면 글리프 사이가 벌어져 세로선이 끊어진다.
      // (WebGL/Canvas 렌더러에서만 동작 — 아래에서 WebGL 을 붙이는 이유이기도 하다.)
      customGlyphs: true,
      // 굵은 글자를 밝은 색으로 바꿔치지 않는다. 스킴이 이미 대비를 맞춰 뒀는데 여기서 색을 한 단
      // 올리면 굵기와 색이 같은 뜻을 두 번 말하면서 팔레트가 어긋난다.
      drawBoldTextInBrightColors: false,
      theme: { ...xtermThemeRef.current },
      scrollback: scrollbackRef.current,
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    // 출력 속 URL 클릭 → 새 창/외부 브라우저로 열기(Electron shell.openExternal 폴백).
    //   §7.11 — 그 주소가 내 기계의 서버면 캔버스 프리뷰 버블도 함께 세운다(스트림 본문 링크와 같은 규약).
    const openLink = (uri: string): void => {
      reportPreviewUrlIfLoopback(uri, agentId);
      try { window.open(uri, '_blank', 'noopener,noreferrer'); } catch { /* blocked */ }
    };
    const links = new WebLinksAddon((_event, uri) => openLink(uri));
    term.loadAddon(fit);
    term.loadAddon(search);
    term.loadAddon(links);
    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;

    // 언마운트/탭 전환 후 뒤늦게 도착하는 콜백(write·resize·fit)이 dispose 된 터미널을 건드려
    // xterm 내부 syncScrollArea 가 터지는 걸 막는 가드. cleanup 이 가장 먼저 true 로 세운다.
    let disposed = false;
    // 호스트가 측정 가능하고 dispose 전일 때만 fit. (0 크기 fit = dimensions 깨짐의 원인)
    // 반환값 = **실제로 화면 크기에 맞췄는가**. false 면 지금 term.cols/rows 는 xterm 기본값(80x24)이라
    // 그 값을 PTY 에 실어 보내면 안 된다(§4 CMD ③ — 잘못된 크기로 줄였다 늘리며 리페인트가 두 번 난다).
    const safeFit = (): boolean => {
      if (disposed || !hostMeasurable(host)) return false;
      try { resizeKeepingTop(term, () => fit.fit()); return true; } catch { return false; /* host not measured yet */ }
    };

    term.open(host);
    const detachComposition = attachTerminalComposition(term, host);
    const detachExtras = attachTerminalExtras(term, host, {
      cliKind: () => configRef.current?.cliKind,
      openLink,
      copyText: (text) => { void navigator.clipboard?.writeText(text).catch(() => {}); },
      onPathCopied: () => setNotice(t('ide.terminal.linkPathCopied')),
      onImages: (images) => { if (liveRef.current) void actionsRef.current.insertImages(images); },
      onPaths: (paths) => {
        if (liveRef.current && insertPathsIntoTerminal(agentId, termId, paths)) term.focus();
      },
    });
    const searchResults = search.onDidChangeResults((r) => { if (!disposed) setSearchResult(r); });

    // §4 (CMD) — GPU 렌더러. `customGlyphs` 는 DOM 렌더러에서 안 돌아 행간을 키우면 상자 세로선이 끊긴다. GPU 가 없으면(원격·구형·VM) 조용히 DOM 으로 남는다.
    try {
      const webgl = new WebglAddon();
      // 컨텍스트를 잃으면(드라이버 재시작·GPU 전환) 애드온을 버리고 DOM 으로 되돌아간다.
      webgl.onContextLoss(() => {
        webgl.dispose();
        webglRef.current = null;
      });
      term.loadAddon(webgl);
      webglRef.current = webgl;
    } catch {
      webglRef.current = null;
    }

    // 첫 측정은 여기서 하지 않는다 — **글꼴이 실린 뒤** attachPty 안에서 한 번만 잰다.
    //   동봉 글꼴은 font-display: swap 이라 지금 재면 OS 폴백(좁은 글꼴)의 폭으로 열 수가 잡히고,
    //   그 값이 그대로 셸에 실려 가 줄이 창을 넘어간다(ensureTerminalFonts 주석).

    // ⚠ 복붙·검색·글꼴 단축키는 §6 레지스트리(`useCommand`)가 capture 에서 삼킨다 — `attachCustomKeyEventHandler` 로 두 벌 두지 마라(재매핑이 한쪽만 바뀐다).

    // §4 — 카드 스니퍼. `feed` 가 `::VIBISUAL-CARD::{…}` 줄을 빼고 돌려줘 TUI 에 간섭하지 않는다. replay 는 `onReset` 으로 비운 뒤 버퍼 마커로 다시 세운다.
    const sniffer = new TerminalCardSniffer({
      onCard: (card) => { if (!disposed) setCards((prev) => [...prev, card]); },
      // §7.11 — iframe 신고는 카드가 아니라 서버 프리뷰 버블 트리거(서버가 agentId 로 위성을 만든다). 실패는 조용히 무시.
      onIframe: (url) => {
        if (disposed) return;
        // 조용히 — 출력에서 저절로 주운 주소다. 못 알리면 프리뷰 버블이 덜 설 뿐이다.
        void requestQuiet('/api/agent-iframe', 'POST', { agentId, url });
      },
      onReset: () => { if (!disposed) { setCards([]); trackerRef.current?.reset(); } },
    });

    // §4 (CMD ①②) — 상태 감지기. **새 스트림을 만들지 않는다** — 위 카드 스니퍼와 같은 PTY
    //   바이트를 읽기만 해(변형 ❌) working/idle/blocked 를 주기 신고한다. 판정·쓰기·전파는
    //   서버가 한다(§3.1) — 여기엔 상태 전이 규칙이 한 줄도 없다.
    const tracker = new TerminalStateTracker();
    trackerRef.current = tracker;
    const detachEngine = terminalEngine.attach(term, tracker);
    let lastProcess: string | undefined;
    let lastProcessAt = 0;
    const postState = (payload: { state: CmdTerminalState; reason?: string }): void => {
      setPaneState(payload.state); // 이름표 색 — 서버 신고와 같은 신호를 화면에도 쓴다.
      // 조용히 — 주기로 도는 상태 신고라 다음 신고가 바로잡는다. 터미널 동작과는 무관하다.
      void requestQuiet('/api/cmd-terminal-state', 'POST', {
        termId,
        ...payload,
        ...(lastProcess ? { foregroundProcess: lastProcess } : {}),
      });
    };
    const stateTimer = setInterval(() => {
      // 빼앗긴 화면은 출력을 못 받는다 — 여기서 신고하면 도는 세션이 유휴로 읽힌다.
      if (disposed || !liveRef.current) return;
      const now = Date.now();
      // ② 전경 프로세스명은 훨씬 느리게 표본한다(모바일 /ws 브리지엔 info 가 없어 그냥 건너뛴다).
      if (transport.info && now - lastProcessAt >= CMD_PROCESS_POLL_MS) {
        lastProcessAt = now;
        void transport.info(termId).then((info) => {
          if (disposed || !info?.process || info.process === lastProcess) return;
          lastProcess = info.process;
          noteTerminalProcess(termId, info.process);
          setFgProcess(info.process); // 이름표용 — 신고 페이로드와 같은 값이다.
          const cur = tracker.current;
          if (cur) postState(cur); // 프로세스명만 바뀐 경우도 한 번 실어 보낸다.
        }).catch(() => { /* 선택 기능 — 없으면 탭 라벨 보조 표기만 빈다 */ });
      }
      const next = tracker.poll(now);
      if (next) postState(next);
    }, CMD_STATE_TICK_MS);

    // main → renderer 출력: 이 termId 만 골라, 변환된 표시 문자열을 write(원본 data 직접 write ❌).
    const offData = transport.onData(({ termId: id, data }) => {
      if (id === termId && !disposed) {
        const outStr = sniffer.feed(data);
        if (outStr) term.write(outStr);
        tracker.feed(data);
      }
    });
    const offExit = transport.onExit(({ termId: id, exitCode }) => {
      if (id !== termId || disposed) return;
      liveRef.current = false;
      setOverlay({ kind: 'exited', code: exitCode });
    });
    const offDetached = transport.onDetached?.(({ termId: id }) => {
      if (id !== termId || disposed) return;
      liveRef.current = false;
      setOverlay({ kind: 'detached' });
    });

    // renderer → main 입력. 재생 중에 xterm 이 내는 답은 지난 질의에 대한 것이라 보내지 않는다 — 보내면 입력 줄에 그대로 찍힌다.
    const onDataDisposable = term.onData((data) => {
      if (!liveRef.current || (tracker.engine.isReplaying && isTerminalReply(data))) return;
      void transport.write(termId, data);
    });

    // 리사이즈 — fit 과 PTY resize 를 함께, 멎은 뒤 1회만. 어긋나면 claude REPL 입력 박스가 깨지고, 매 픽셀 SIGWINCH 면 다시 그린 프레임이 쌓인다.
    // §4 (CMD ③) — 리사이즈 1회 = ConPTY 전체 리페인트. 이 횟수 줄이기와 main 의 `shouldBufferPtyChunk` 는 한 쌍 — 하나만 되돌리면 replay 에 배너가 쌓인다.
    let lastCols = term.cols;
    let lastRows = term.rows;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    // 크기 동기화 창구 — 컨테이너 리사이즈와 **폰트 확대/축소가 같은 타이머**를 공유한다.
    // 마지막에 실제로 cols/rows 가 달라졌을 때만 PTY 에 통지하므로, 드래그 도중이나 "+"연타로
    // 중간 크기가 여러 번 스쳐 가도 PTY 리사이즈(=ConPTY 화면 전체 리페인트)는 한 번뿐이다.
    const scheduleSizeSync = (): void => {
      if (disposed) return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        resizeTimer = undefined;
        if (disposed) return;
        if (!safeFit()) return; // 미측정 상태에서는 기본 크기를 PTY 에 실어 보내지 않는다.
        try {
          if (liveRef.current && (term.cols !== lastCols || term.rows !== lastRows)) {
            lastCols = term.cols;
            lastRows = term.rows;
            tracker.engine.noteInput(); // 크기를 바꾸면 화면을 통째로 다시 그려 보낸다 — 그 출력은 일이 아니다.
            void transport.resize(termId, term.cols, term.rows);
          }
        } catch { /* disposed */ }
      }, TERMINAL_RESIZE_DEBOUNCE_MS);
    };
    scheduleSizeSyncRef.current = scheduleSizeSync;
    const ro = new ResizeObserver(() => { scheduleSizeSync(); });

    // §4 (CMD) — 글꼴이 실린 뒤 크기를 재 셸을 띄우고, 기준선(`lastCols`/`lastRows`)도 여기서 맞춘다 — 어긋나면 부착 직후 재통지로 ConPTY 리페인트가 prefill 을 깨뜨린다.
    const connect = (): void => {
      if (disposed || !configRef.current) return;
      liveRef.current = true;
      setOverlay(null);
      // 측정에 성공했을 때만 크기를 싣는다 — 미측정(숨은 탭·미배치)이면 생략해 **재부착 PTY 를
      //   80x24 로 건드리지 않는다**(생략 시 새 셸은 main 의 기본 크기로 뜨고, 첫 fit 뒤 한 번만 맞춰진다).
      const measured = safeFit();
      const initialSize = measured ? { cols: term.cols, rows: term.rows } : {};
      lastCols = term.cols;
      lastRows = term.rows;
      // 셸+claude prefill PTY 생성. §4 — 외부 접속이면 서버가 막고 external-blocked 로 답한다.
      void transport.create({ termId, cwd: cwdRef.current ?? '', config: configRef.current, ...initialSize, scrollbackLines: scrollbackRef.current }).then((r) => {
        if (disposed) return;
        if (r.ok) {
          if (r.windowsBuild) term.options.windowsPty = { backend: 'conpty', buildNumber: r.windowsBuild };
          return;
        }
        const msg = r.error === 'external-blocked'
          ? t('ide.terminal.unavailableExternal')
          : t('ide.terminal.createFailed', { error: r.error ?? '' });
        term.write(`\r\n\x1b[31m[${msg}]\x1b[0m\r\n`);
      });
    };
    // 되찾기 — 살아 있는 PTY 에 다시 붙으면 main 이 화면을 비우고 replay 한다.
    reconnectRef.current = () => { connect(); term.focus(); };
    // §4 (CMD ⑫ A) — 있던 셸을 끄고 같은 자리에 새로 띄운다. main 이 이어하기 명령을 채워 두고 Enter 는 사람이 누른다.
    //   `reset` 이 죽은 프로그램이 켜 둔 모드(붙여넣기 괄호·마우스·대체 화면)까지 걷는다.
    restartRef.current = () => {
      void transport.kill(termId).catch(() => {}).then(() => {
        getCmdTerminalWatch(transport).exit(termId); // 우리가 끈 PTY 는 끝 신호를 내지 않는다.
        if (disposed) return;
        sniffer.feed(CLEAR_SCREEN);
        term.reset();
        connect();
        term.focus();
      });
    };
    const attachPty = (): void => {
      if (disposed) return;
      connect();
      // 감시는 부착 뒤부터 — 글꼴을 기다리는 동안의 크기 변화는 어차피 위 safeFit 이 흡수한다.
      ro.observe(host);
    };

    // 글꼴이 아직 안 실렸으면 기다렸다가 **다시 재고** 붙는다. 이미 실려 있으면(두 번째 터미널부터가
    //   보통 그렇다) 기다릴 것이 없으므로 종전과 같은 흐름으로 곧장 붙는다.
    const fontsPending = ensureTerminalFonts(fontSizeRef.current);
    if (fontsPending) {
      void fontsPending.then(() => {
        if (disposed) return;
        remeasureCells(term);
        attachPty();
      });
    } else {
      attachPty();
    }

    term.focus();

    return () => {
      // §4 — 여기서 PTY 를 kill 하지 않는다(닫기·탭 전환은 unmount 만, 다시 열면 replay). 종료는 탭 명시 닫기(`IDETabBar`)와 앱 종료(main)뿐.
      disposed = true; // 이후 도착하는 write/resize/fit 콜백이 dispose 된 터미널을 건드리지 않게.
      detachComposition(); // `onDataDisposable` 보다 먼저 — 탭을 옮기는 순간 조합 중이던 음절을 PTY 로 보낸다.
      clearInterval(stateTimer);
      trackerRef.current = null;
      scheduleSizeSyncRef.current = null;
      restartRef.current = null;
      reconnectRef.current = null;
      noteTerminalProcess(termId, undefined);
      detachEngine();
      detachExtras();
      searchResults.dispose();
      offDetached?.();
      if (resizeTimer) clearTimeout(resizeTimer);
      ro.disconnect();
      offData();
      offExit();
      onDataDisposable.dispose();
      // 터미널보다 **먼저** 버린다 — GPU 자원은 term.dispose() 가 대신 거둬 주지 않는다.
      webglRef.current?.dispose();
      webglRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
    // termId(agentId+session) 단위 1개 터미널 — config/cwd 변경엔 재생성하지 않음(세션 유지).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, sessionId, paneId, hasConfig]);

  // §4 (CMD ⑫ I) — 스킬·경로 삽입이 따라갈 pane. 초점이 빠져도 지우지 않는다(사이드바를 누르는 순간 초점은 이미 없다).
  useEffect(() => {
    if (focused) noteTerminalFocus(agentId, sessionId, paneId);
  }, [focused, agentId, sessionId, paneId]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // §4 (CMD ③) — scrollback 설정을 떠 있는 터미널에도 바로 반영한다(PTY 링버퍼는 다음 부착 때).
  useEffect(() => {
    const term = termRef.current;
    if (term) term.options.scrollback = scrollbackLines;
  }, [scrollbackLines]);

  // 검색어 변경 시 라이브 하이라이트(다음 매치로 이동).
  useEffect(() => {
    if (searchOpen) runSearch('next', true);
  }, [runSearch, searchOpen]);

  // 컨텍스트 메뉴 닫힘 트리거 — 외부 press(공통 규약) / Esc.
  useOutsidePressDismiss({
    enabled: menu !== null,
    onDismiss: () => setMenu(null),
    refs: [menuRef],
    capture: false,
  });

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (!isComposingKeyEvent(e) && e.key === 'Escape') setMenu(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    // 누른 자리를 그대로 적는다 — 화면 안으로 접는 일은 연 뒤 실제 크기를 재는 아래 효과가 맡는다.
    setMenu({ x: e.clientX, y: e.clientY });
  }, []);

  // 메뉴를 연 뒤 실제 크기로 보이는 화면(시각 뷰포트) 안에 접는다(`IDEContextMenuPanel` 과 같은 규칙) — 어림 상수면 아래가 잘린다.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    return followVisibleViewport(() => {
      const viewport = visibleViewport();
      el.style.maxHeight = `${viewportMaxHeight(viewport)}px`;
      const pos = placeCanvasMenu(menu, el.getBoundingClientRect(), viewport);
      el.style.left = `${pos.left}px`;
      el.style.top = `${pos.top}px`;
    });
  }, [menu]);

  // 도는 셸을 끄는 일이라 한 번 묻는다. 이미 끝났으면 바로 띄운다.
  const requestRestart = useCallback(() => {
    if (liveRef.current) setOverlay({ kind: 'confirmRestart' });
    else restartRef.current?.();
  }, []);

  const hasSelection = () => !!termRef.current?.hasSelection();

  // §4 (CMD) — pane 이 하나뿐이면 크롬을 그리지 않는다. 창이 하나인데 테두리와 이름표를 두르면
  //   IDE 프레임과 선이 겹쳐 두 번 둘러친 모양이 된다(쪼갰을 때만 "어느 창"이 질문이 된다).
  const showPaneChrome = paneCount > 1;
  // 이름표는 그 창에서 실제로 도는 프로그램 이름. 아직 표본되지 않았으면(모바일 브리지엔 info 가
  //   없다) 창 번호로 대신한다 — 빈 라벨을 그려 놓고 이름인 척하지 않는다.
  const paneLabel = fgProcess ?? t('ide.terminal.paneNumber', { id: paneId });

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-vb-terminal">
      {/* §4 — 권한 경계 고지 + 글꼴·검색 컨트롤. */}
      <div className="flex items-center gap-1.5 border-b border-gray-800/80 bg-vb-terminal px-3 py-1">
        <svg className="h-3 w-3 shrink-0 text-teal-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2.5" y="4" width="19" height="16" rx="2" />
          <path d="M6 9l3 3-3 3" />
          <line x1="12" y1="15" x2="16" y2="15" />
        </svg>
        {hasTerminalApi && (
          <IDETerminalEngineBar agentId={agentId} sessionId={sessionId} width={bodyWidth} turnMarks={terminalEngine.turnMarks} onJumpTurn={terminalEngine.jumpTurn} />
        )}
        <span title={harnessNote || undefined} className="min-w-0 flex-1 truncate text-[12px] leading-snug text-gray-500">{harnessNote}</span>
        {hasTerminalApi && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => applyFontSize(fontSize - 1)}
              title={t('ide.terminal.fontDecrease')}
              aria-label={t('ide.terminal.fontDecrease')}
              className="rounded p-1 text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 pointer-coarse:p-2.5"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /></svg>
            </button>
            <button
              type="button"
              onClick={() => applyFontSize(FONT_SIZE_DEFAULT)}
              title={t('ide.terminal.fontReset')}
              aria-label={t('ide.terminal.fontReset')}
              className="min-w-[28px] rounded px-1 py-0.5 text-center text-[12px] tabular-nums text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 pointer-coarse:min-w-[34px] pointer-coarse:py-2"
            >
              {fontSize}
            </button>
            <button
              type="button"
              onClick={() => applyFontSize(fontSize + 1)}
              title={t('ide.terminal.fontIncrease')}
              aria-label={t('ide.terminal.fontIncrease')}
              className="rounded p-1 text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 pointer-coarse:p-2.5"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
            </button>
            <button
              type="button"
              onClick={() => openSearch()}
              title={findTitle}
              aria-label={t('ide.terminal.find')}
              className="rounded p-1 text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 pointer-coarse:p-2.5"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
            </button>
            <button
              type="button"
              onClick={openComposer}
              title={composerTitle}
              aria-label={t('ide.terminal.composer')}
              className="rounded p-1 text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 pointer-coarse:p-2.5"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
            </button>
            <button
              type="button"
              onClick={requestRestart}
              disabled={overlay?.kind === 'detached'}
              title={t('ide.terminal.restart')}
              aria-label={t('ide.terminal.restart')}
              className="rounded p-1 text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:p-2.5"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
            </button>
          </div>
        )}
      </div>

      {!hasTerminalApi ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <span className="text-[12px] text-gray-500">{t('ide.terminal.unavailable')}</span>
        </div>
      ) : (
        <div className={`relative flex min-h-0 min-w-0 flex-1 ${showPaneChrome ? 'px-[3px] pb-[3px] pt-[9px]' : ''}`} ref={bodyRef}>
          {showPaneChrome && (
            <>
              {/* §4 (CMD) — pane 테두리. 지금 타이핑이 가는 창만 액센트로 서고 나머지는 물러난다. */}
              <div
                className={`pointer-events-none absolute inset-x-[3px] bottom-[3px] top-[9px] rounded-[3px] border transition-colors ${
                  focused ? 'border-teal-400/60' : 'border-gray-700/70'
                }`}
              />
              {/* 이름표 — 테두리 **선 위에 걸터앉아** 배경색으로 그 선을 덮는다(칸을 따로 파지 않고도
                  라벨이 테두리를 뚫고 나온 모양이 된다). 글자는 그 창에서 도는 프로그램 이름이라
                  "저 창이 claude, 이 창이 dev 서버"가 한눈에 갈린다. */}
              <span
                className={`pointer-events-none absolute left-4 top-[9px] z-10 -translate-y-1/2 bg-vb-terminal px-1.5 font-mono text-[12px] leading-[1.1] tracking-wide transition-colors ${
                  paneState === 'blocked'
                    ? 'text-amber-300'
                    : focused
                      ? 'font-semibold text-teal-300'
                      : paneState === 'working'
                        ? 'text-gray-300'
                        : 'text-gray-500'
                }`}
              >
                {paneLabel}
              </span>
            </>
          )}
          {/* §4 (CMD) — `min-w-0` 을 빼지 마라. xterm 이 `.xterm-screen` 에 폭을 인라인으로 박아 `min-width:auto` 면 칸이 줄지 못한다 —
             터미널이 창 밖으로 밀리고 ResizeObserver 도 못 보며 fit 마다 한 칸씩 는다(헤드리스 실측: 900→500px 에 cols 123→124). 같은 함정: `previewViewportEscape.test.ts`. */}
          <div
            className="relative min-h-0 min-w-0 flex-1"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          >
          {/* 인앱 검색바 — Ctrl+F. */}
          {searchOpen && (
            <TerminalSearchBar
              ref={searchInputRef}
              query={searchQuery}
              flags={searchFlags}
              result={searchResult}
              onQuery={setSearchQuery}
              onToggle={(flag) => setSearchFlags((f) => toggleSearchFlag(f, flag))}
              onNext={() => runSearch('next')}
              onPrev={() => runSearch('prev')}
              onClose={closeSearch}
            />
          )}
          {overlay && (
            <TerminalOverlay
              state={overlay}
              onRestart={() => restartRef.current?.()}
              onTakeBack={() => reconnectRef.current?.()}
              onDismiss={() => setOverlay(null)}
            />
          )}
          {composerOpen && (
            <TerminalComposer key={termId} termId={termId} onInsert={insertComposed} onClose={closeComposer} />
          )}
          {notice && (
            <div role="status" className="pointer-events-none absolute bottom-2 left-2 z-20 max-w-[calc(100%-1rem)] truncate rounded-md border border-gray-700 bg-vb-terminal-panel/95 px-2 py-1 text-[12px] text-gray-200 shadow-xl">{notice}</div>
          )}
          {/* 안쪽 여백은 이 칸이 아니라 `.xterm` 에 준다 — fit 은 이 칸의 높이에서 `.xterm` 의 여백만 빼므로, 여기 주면
              줄 수가 여백만큼 많이 잡혀 맨 아랫줄(CLI 의 입력·상태 줄)이 잘린다(실측: 높이 266px 에서 3.5px 넘침). */}
          <div ref={hostRef} onContextMenu={onContextMenu} className="h-full min-h-0 w-full overflow-hidden [&>.xterm]:px-3 [&>.xterm]:py-2.5" />
          </div>
          {cards.length > 0 && (
            <IDETerminalCardRail
              cards={cards}
              agentId={agentId}
              sessionId={sessionId}
              onSendPrompt={sendPromptToTerminal}
              onClear={clearCards}
              overlay={railOverlay}
            />
          )}
        </div>
      )}

      {/* 우클릭 컨텍스트 메뉴 — createPortal 로 body 에. 자리·최대 높이는 위 효과가 실제 크기로 맞춘다. */}
      {menu && createPortal(
        <div
          ref={menuRef}
          className="scrollbar-thin fixed z-menu min-w-[min(200px,calc(100vw-16px))] overflow-y-auto rounded-md border border-gray-700 bg-gray-900 py-1 shadow-2xl"
          style={{ left: menu.x, top: menu.y }}
        >
          <TerminalMenuItem label={t('ide.terminal.copy')} cmd="terminal.copyOrPass" disabled={!hasSelection()} onClick={() => { copySelection(); setMenu(null); }} />
          <TerminalMenuItem label={t('ide.mainArea.ctxSearchWeb')} disabled={!hasSelection()} onClick={() => { searchWeb(); setMenu(null); }} />
          <TerminalMenuItem label={t('ide.terminal.paste')} cmd="terminal.pasteAlt" onClick={() => { void paste(); setMenu(null); }} />
          <TerminalMenuItem label={t('ide.terminal.selectAll')} cmd="terminal.selectAll" onClick={() => { selectAll(); setMenu(null); }} />
          <div className="my-1 h-px bg-gray-700/70" />
          <TerminalMenuItem label={t('ide.terminal.find')} cmd="terminal.find" onClick={() => { setMenu(null); openSearch(); }} />
          <TerminalMenuItem label={t('ide.terminal.composer')} cmd="terminal.composer" onClick={() => { setMenu(null); openComposer(); }} />
          <TerminalMenuItem label={t('ide.terminal.clear')} onClick={() => { clearTerminal(); setMenu(null); }} />
          {(onSplit || onToggleZoom || onClosePane) && <div className="my-1 h-px bg-gray-700/70" />}
          {onSplit && (
            <>
              <TerminalMenuItem
                label={t('ide.terminal.splitRight')}
                disabled={paneCount >= CMD_PANE_MAX}
                onClick={() => { setMenu(null); onSplit(paneId, 'row'); }}
              />
              <TerminalMenuItem
                label={t('ide.terminal.splitDown')}
                disabled={paneCount >= CMD_PANE_MAX}
                onClick={() => { setMenu(null); onSplit(paneId, 'column'); }}
              />
            </>
          )}
          {onToggleZoom && paneCount > 1 && (
            <TerminalMenuItem
              label={zoomed ? t('ide.terminal.unzoom') : t('ide.terminal.zoom')}
              onClick={() => { setMenu(null); onToggleZoom(paneId); }}
            />
          )}
          {onClosePane && paneCount > 1 && (
            <TerminalMenuItem
              label={t('ide.terminal.closePane')}
              onClick={() => { setMenu(null); onClosePane(paneId); }}
            />
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

function TerminalMenuItem({ label, cmd, disabled, onClick }: {
  label: string;
  /** §6 단축키 명령 — 표시할 키는 레지스트리에서 읽는다(재매핑하면 메뉴도 함께 바뀐다). */
  cmd?: CommandId;
  disabled?: boolean;
  onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-[12px] text-gray-200 transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:text-gray-600 disabled:hover:bg-transparent pointer-coarse:py-2.5"
    >
      <span>{label}</span>
      {/* 메뉴 항목은 읽기 전용 — 바꾸는 자리는 오버레이(Ctrl+/)와 설정 탭이다. */}
      {cmd && <KeyHint cmd={cmd} editable={false} />}
    </button>
  );
}
