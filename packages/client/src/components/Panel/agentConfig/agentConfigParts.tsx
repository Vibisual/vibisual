/** 설정창이 쓰는 작은 부품 — 도움말 · 고르기 · 도구 칩 · 달라진 칸 점(§4 설정 3층). */
import { useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AVAILABLE_PERMISSION_MODES, normalizeBashTimeoutMs } from '@vibisual/shared';
import { placeHoverTip, placePortalDropdown } from '../panelPopupPlacement.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { useOutsidePressDismiss } from '../../../hooks/usePopupDismiss.js';

export const API_BASE = '';

// `label` — 저장값(`value`)과 화면에 보일 이름이 다를 때만 쓴다(§4 CLI 사양 추종: 권한 모드
//   `'default'` 의 CLI 표시명은 **manual**, 자동 압축의 빈 값은 "미설정"). 저장값을 바꾸면
//   기존 체크포인트를 건드려야 하므로, 바꾸는 것은 이름뿐이다.
export interface SelectOption { value: string; description: string; disabled?: boolean; label?: string; detail?: string }

// §4 (CLI 사양 추종) — 권한 모드는 설치된 CLI 내부 enum 과 같은 6종. 하드코딩 사본을 두지 않고
//   shared 상수를 그대로 쓴다(CLI 가 값을 늘리면 여기 한 줄이 아니라 shared 한 곳만 고친다).
export const PERMISSION_VALUES = AVAILABLE_PERMISSION_MODES;
export const ISOLATION_VALUES = ['none', 'worktree'] as const;
// §4 (CLI 사양 추종) — Bash 타임아웃은 사용자가 말하는 단위(초)로 입력받고 저장은 ms(env 가 ms).
//   0 = 미설정 = CLI 기본(기본 2분 / 상한 10분) 유지. 범위 밖은 shared 정규화가 undefined 로 떨어뜨린다.
export const bashSecToMs = (sec: number): number | undefined => normalizeBashTimeoutMs(Math.round(sec) * 1000);
export const bashMsToSec = (ms: number | undefined): number => (typeof ms === 'number' && ms > 0 ? Math.round(ms / 1000) : 0);
// §4 — Effort 등급은 더 이상 하드코딩하지 않는다. 설치된 `claude --help` 에서 서버가 파싱해
//   `modelRegistry.effortLevels` 로 전달 → `listEffortLevels(registry)` 로 동적 구성(Model 드롭다운과 대칭).
//   CLI 미발견/파싱 실패 시에만 shared `AVAILABLE_EFFORT_LEVELS` 로 폴백.

// ─── Portal Tooltip ───

export function HoverTip({ text, children, className }: {
  text: string; children: React.ReactNode; className?: string;
}): React.JSX.Element {
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0, below: false });

  const handleEnter = useCallback(() => {
    if (ref.current) {
      const r = ref.current.getBoundingClientRect();
      setPos({ x: r.left + r.width / 2, y: r.top - 6, below: false });
    }
    setShow(true);
  }, []);

  // 실측 클램프 — 가운데 기준이면 폰 폭에서 끝 칸 설명이 밖으로 나간다. 첫 페인트 전에 재서 안으로 민다(맨 위 칸이면 아래로).
  useLayoutEffect(() => {
    if (!show || !ref.current || !tipRef.current) return;
    const tip = tipRef.current;
    setPos(placeHoverTip(
      ref.current.getBoundingClientRect(),
      { w: tip.offsetWidth, h: tip.offsetHeight },
      { w: window.innerWidth, h: window.innerHeight },
    ));
  }, [show, text]);

  // 터치에는 커서가 "떠나는" 순간이 없다 — 탭으로 연 설명이 손가락으로 굴린 뒤에도 옛 자리에 떠 있었다.
  //   굴리면 닫는다(마우스로는 굴리는 순간 커서가 칸을 떠나 어차피 닫히던 자리다).
  useEffect(() => {
    if (!show) return;
    const hide = (): void => setShow(false);
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [show]);

  return (
    <span ref={ref} onMouseEnter={handleEnter} onMouseLeave={() => setShow(false)} className={className ?? 'inline-flex'}>
      {children}
      {show && createPortal(
        <div
          ref={tipRef}
          className={`pointer-events-none fixed z-tooltip max-w-56 -translate-x-1/2 rounded border border-gray-700 bg-gray-800 px-2.5 py-1.5 text-[12px] leading-snug text-gray-300 shadow-lg ${pos.below ? '' : '-translate-y-full'}`}
          style={{ left: pos.x, top: pos.y }}
        >
          {text}
        </div>,
        document.body,
      )}
    </span>
  );
}

export function InfoTip({ text }: { text: string }): React.JSX.Element {
  return (
    <HoverTip text={text} className="relative ml-1 inline-flex cursor-help">
      {/* 터치 히트 영역 — 아이콘은 12px 그대로 두고 손가락이 닿는 칸만 넓힌다(굵은 포인터에서만, 투명). */}
      <span aria-hidden="true" className="absolute -inset-2 hidden pointer-coarse:block" />
      <svg className="h-3 w-3 text-gray-600 hover:text-gray-400" viewBox="0 0 16 16" fill="currentColor">
        <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="8" cy="4.5" r="0.8" />
        <rect x="7.2" y="6.5" width="1.6" height="5" rx="0.5" />
      </svg>
    </HoverTip>
  );
}

/** §4 — 전역 기본값과 다르다는 표식은 점 하나뿐이다(더하면 값이 안 읽힌다). 되돌릴 값은 hover 에. */
export function DiffMark({ text }: { text: string }): React.JSX.Element {
  return (
    <HoverTip text={text} className="relative ml-1 inline-flex cursor-help items-center">
      {/* 점은 6px 그대로 — 손가락이 닿는 칸만 투명하게 넓힌다(굵은 포인터에서만). */}
      <span aria-hidden="true" className="absolute -inset-2.5 hidden pointer-coarse:block" />
      <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-indigo-400" role="img" aria-label={text} />
    </HoverTip>
  );
}

/** 칩 안 작은 손잡이의 터치 면적 — 굵은 포인터에서만 24px(글리프는 그대로). */
export const CHIP_HANDLE_TOUCH = 'pointer-coarse:flex pointer-coarse:h-6 pointer-coarse:w-6 pointer-coarse:items-center pointer-coarse:justify-center';

/** 포털 드롭다운 패널 폭 — 지정 폭을 지키되 폰 폭에서는 화면 양쪽 여백(8px) 안에 둔다. */
export function ddWidth(px: number): string {
  return `min(${px}px, calc(100vw - 16px))`;
}

// ─── Portal Dropdown Hook ───

/** `placePortalDropdown` 에 실측을 넘긴다. 'below' 는 아래가 모자라면 위로, 'left' 는 자리가 없으면 'below'. scrollHeight 라 재측정해도 루프 없음. */
function computeDropdownPos(
  btn: HTMLElement,
  panel: HTMLElement | null,
  placement: 'below' | 'left',
): React.CSSProperties {
  // 실측 전(패널 미마운트)에는 null — 상한값·최소 폭으로 가정하고, 마운트 직후 layout effect 가 실측으로 보정한다.
  return placePortalDropdown(
    btn.getBoundingClientRect(),
    panel ? panel.scrollHeight : null,
    panel ? panel.offsetWidth : null,
    { w: window.innerWidth, h: window.innerHeight },
    placement,
  );
}

export function usePortalDropdown(placement: 'below' | 'left' = 'below') {
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});

  const reposition = useCallback(() => {
    if (!btnRef.current) return;
    setPos(computeDropdownPos(btnRef.current, panelRef.current, placement));
  }, [placement]);

  const toggle = useCallback(() => {
    setOpen((prev) => {
      // 1차 추정(패널 실측 전). 마운트 후 layout effect 가 실제 콘텐츠 높이로 보정한다.
      if (!prev) reposition();
      return !prev;
    });
  }, [reposition]);

  const close = useCallback(() => setOpen(false), []);

  // 패널이 실제로 그려진 뒤 실측 높이/너비로 위·아래 배치를 확정(첫 페인트 전에 보정).
  useLayoutEffect(() => {
    if (!open) return;
    reposition();
  }, [open, reposition]);

  // 바깥 press 로 닫기 — 드롭다운 안(패널·버튼)에서 시작한 드래그로는 닫히지 않는다(공통 규약).
  useOutsidePressDismiss({ enabled: open, onDismiss: close, refs: [panelRef, btnRef], capture: false });

  useEffect(() => {
    if (!open) return;
    const handleScroll = (e: Event): void => {
      // 드롭다운 내부 스크롤은 무시
      if (panelRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    // 창 크기가 바뀌면 남은 공간도 바뀐다 — 닫지 않고 재배치.
    const handleResize = (): void => reposition();
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [open, reposition]);

  return { btnRef, panelRef, open, pos, toggle, close };
}

// ─── Custom Select with Inline Descriptions ───

export function CustomSelect({ value, onChange, options, disabled, compact, ariaLabel }: {
  value: string; onChange: (v: string) => void; options: SelectOption[]; disabled?: boolean;
  /** 라벨 줄 안에 서는 작은 선택기(도구 템플릿). 글자는 12px 하한을 지킨다. */
  compact?: boolean;
  ariaLabel?: string;
}): React.JSX.Element {
  const { btnRef, panelRef, open, pos, toggle, close } = usePortalDropdown();
  const current = options.find((o) => o.value === value)?.label ?? value;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        disabled={disabled}
        aria-label={ariaLabel ? `${ariaLabel}: ${current}` : undefined}
        className={`flex items-center justify-between rounded border border-gray-700 bg-gray-800 text-left outline-none hover:border-gray-600 focus:border-blue-500 disabled:cursor-not-allowed disabled:opacity-40 ${compact ? 'px-2 py-0.5 text-xs text-gray-300 pointer-coarse:min-h-8' : 'px-2.5 py-1.5 text-sm text-gray-200'}`}
      >
        <span className="min-w-0 wrap-anywhere">{current}</span>
        <svg className="ml-2 h-3 w-3 shrink-0 text-gray-500" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}>
          <polyline points="2 4 6 8 10 4" />
        </svg>
      </button>
      {open && createPortal(
        <div ref={panelRef} className="fixed z-menu max-h-72 overflow-y-auto rounded border border-gray-700 bg-gray-800 py-1 shadow-xl scrollbar-thin" style={{ ...pos, maxWidth: ddWidth(340) }}>
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={opt.disabled}
              onClick={() => { if (opt.disabled) return; onChange(opt.value); close(); }}
              className={`flex w-full flex-col gap-0.5 px-3 py-1.5 text-left transition-colors ${opt.disabled ? 'cursor-not-allowed opacity-40' : 'hover:bg-blue-500/15'} ${opt.value === value ? 'bg-blue-500/10' : ''}`}
            >
              <span className={`wrap-anywhere text-xs font-medium ${opt.value === value ? 'text-blue-400' : 'text-gray-200'}`}>{opt.label ?? opt.value}</span>
              {opt.description && <span className="text-[12px] leading-tight text-gray-500">{opt.description}</span>}
              {opt.detail && <span className="font-mono text-[12px] leading-tight text-gray-600">{opt.detail}</span>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Tool Chip with Tooltip ───

/** §5.3 #12-1-A — 도구 칩 [확인] 토글: 켜면 권한 모드(`bypassPermissions` 포함)와 무관하게 실행 전 승인 카드. 글리프는 stroke SVG + `currentColor`. */
function AskToolToggle({ on, onToggle, label }: {
  on: boolean; onToggle: () => void; label: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={label}
      className={`ml-0.5 shrink-0 transition-colors ${CHIP_HANDLE_TOUCH} ${on ? 'text-amber-400 hover:text-amber-300' : 'text-gray-500/70 hover:text-amber-400'}`}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        {on && <path d="M12 8v4" />}
        {on && <path d="M12 16h.01" />}
      </svg>
    </button>
  );
}

export function ToolChip({ tool, onRemove, variant, ask, onToggleAsk }: {
  tool: string; onRemove: () => void; variant: 'allowed' | 'blocked';
  /** §5.3 #12-1-A — 이 도구가 확인 목록에 들어 있는가. `onToggleAsk` 가 없으면 토글 자체를 안 그린다. */
  ask?: boolean;
  onToggleAsk?: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const desc = t(`panel.agentConfig.tools.${tool}`, { defaultValue: '' });
  const askOn = ask === true;
  const colors = variant === 'allowed'
    ? { bg: 'bg-blue-500/15', text: 'text-blue-400', close: 'text-blue-400/60 hover:text-red-400' }
    : { bg: 'bg-red-500/15', text: 'text-red-400', close: 'text-red-400/60 hover:text-red-300' };
  // 켜진 칩은 색으로 먼저 말한다 — 아이콘 하나만 바뀌면 칩이 많을 때 눈에 안 띈다.
  const bg = askOn && variant === 'allowed' ? 'bg-amber-500/15' : colors.bg;
  const text = askOn && variant === 'allowed' ? 'text-amber-300' : colors.text;

  const askLabel = t('panel.agentConfig.askTools.toggleAria', {
    defaultValue: 'Ask before using {{tool}}',
    tool,
  });

  const chip = (
    <span className={`flex items-center gap-1 rounded-full ${bg} px-2.5 py-0.5 text-xs font-medium ${text}`}>
      {tool}
      {onToggleAsk && <AskToolToggle on={askOn} onToggle={onToggleAsk} label={askLabel} />}
      <button type="button" onClick={onRemove} aria-label={t('panel.agentConfig.tools.removeTool', { tool })} className={`ml-0.5 ${CHIP_HANDLE_TOUCH} ${colors.close}`}>×</button>
    </span>
  );

  // 확인이 켜져 있으면 그 사실을 설명 위에 한 줄로 먼저 말한다(호버가 유일한 설명 자리다).
  const askHint = t('panel.agentConfig.askTools.chipHint', {
    defaultValue: 'Asks for your approval every time — even in bypass mode.',
  });
  const tip = askOn ? (desc ? `${askHint}

${desc}` : askHint) : desc;

  return tip ? <HoverTip text={tip} className="inline-flex">{chip}</HoverTip> : chip;
}

/**
 * STRICT outbound 엣지 타겟 툴 합집합(소스에서 박탈) — 서버 `computeStrictStripSet` 과 같은 규칙, 함께 고칠 것. 타겟 tools==[] 엣지는 건너뛴다.
 * 박탈은 kind 'command' + commandMode 'tool-delegation' 만. commandMode 없는 옛 엣지는 delegationPolicy 'strict' 일 때만(후방호환).
 */
export function useStrictStripSet(agentId: string): Set<string> {
  const taskEdges = useGraphStore((s) => s.taskEdges);
  const agentConfigs = useGraphStore((s) => s.agentConfigs);
  return useMemo(() => {
    const strip = new Set<string>();
    for (const edge of Object.values(taskEdges)) {
      if (edge.sourceAgentId !== agentId) continue;
      if ((edge.bundleRole ?? 'primary') !== 'primary') continue;
      if ((edge.kind ?? 'command') !== 'command') continue;
      const stripping = edge.commandMode !== undefined
        ? edge.commandMode === 'tool-delegation'
        : (edge.delegationPolicy ?? 'strict') === 'strict';
      if (!stripping) continue;
      const cfg = agentConfigs[edge.targetAgentId];
      if (cfg && cfg.tools.length === 0) continue;
      for (const tool of (cfg?.tools ?? [])) strip.add(tool);
    }
    return strip;
  }, [taskEdges, agentConfigs, agentId]);
}
