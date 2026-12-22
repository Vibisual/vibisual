import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { NodeProps } from '@xyflow/react';
import type { PlayBubbleStatus, PlayRecipe } from '@vibisual/shared';

import { useGraphStore } from '../../stores/graphStore.js';
import { promptDialog } from '../../utils/appDialog.js';
import { isInteractiveTarget, useBubbleSelectGesture } from './bubbleSelectGesture.js';
import { useCanvasNodeSelection } from './useCanvasNodeSelection.js';
import { openGroupMenuIfGrouped } from './BubbleContextMenu.js';
import { CanvasNodeMenu, CanvasNodeMenuItem, CanvasNodeMenuSeparator } from './CanvasNodeMenu.js';

/** §5.14 — 플레이 버튼 버블. 하는 일은 프로젝트를 켜고 끄는 것뿐. 프리뷰(iframe)는 따로 뜨고 닫아도 버튼은 남는다. */

export interface PlayNodeData extends Record<string, unknown> {
  playBubbleId: string;
  projectName: string;
  width: number;
  height: number;
  title?: string | undefined;
  recipe?: PlayRecipe | undefined;
  status: PlayBubbleStatus;
  /** 이미 떠 있던 서버에 연결만 했다 — 끄기가 서버를 끄지 않는다는 것을 버튼이 알려야 한다. */
  attached?: boolean | undefined;
  url?: string | undefined;
  error?: string | undefined;
  previewOpen?: boolean | undefined;
  preservePinned?: boolean | undefined;
}

interface MenuPos {
  x: number;
  y: number;
}

/** 상태별 색 한 벌 — 버튼은 이 네 상태만 그린다. */
const STATUS_STYLE: Record<PlayBubbleStatus, { color: string; glow: string }> = {
  idle: { color: '#10B981', glow: '#34D399' },
  starting: { color: '#F59E0B', glow: '#FBBF24' },
  running: { color: '#059669', glow: '#6EE7B7' },
  failed: { color: '#E11D48', glow: '#FB7185' },
};

function PlayGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
      <path d="M7 4.5v15l12-7.5-12-7.5z" />
    </svg>
  );
}

function StopGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
      <rect x="6" y="6" width="12" height="12" rx="1.5" />
    </svg>
  );
}

function SpinnerGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" className="h-6 w-6 animate-spin">
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  );
}

function SearchGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

export const PlayNode = memo(function PlayNode({
  id,
  data,
  selected,
}: NodeProps & { data: PlayNodeData }): React.JSX.Element {
  const { t } = useTranslation();
  const selectPlayBubble = useGraphStore((s) => s.selectPlayBubble);
  const startPlayBubble = useGraphStore((s) => s.startPlayBubble);
  const stopPlayBubble = useGraphStore((s) => s.stopPlayBubble);
  const detectPlayRecipe = useGraphStore((s) => s.detectPlayRecipe);
  const askAgentForPlayRecipe = useGraphStore((s) => s.askAgentForPlayRecipe);
  const updatePlayBubble = useGraphStore((s) => s.updatePlayBubble);
  const patchLocal = useGraphStore((s) => s.patchPlayBubbleLocal);
  const deletePlayBubble = useGraphStore((s) => s.deletePlayBubble);
  const agents = useGraphStore((s) => s.agents);
  const agentProjects = useGraphStore((s) => s.agentProjects);

  const [menu, setMenu] = useState<MenuPos | null>(null);
  // 바깥 press·아무 키로 닫기는 메뉴 껍데기(`CanvasNodeMenu`)가 든다 — 다섯 노드가 같은 규약 한 벌.
  const closeMenu = useCallback((): void => setMenu(null), []);
  const [notice, setNotice] = useState<string | null>(null);

  // 선택 링은 `selectIntentId`(캔버스가 나눠 쓰는 "지금 고른 것 한 칸")도 함께 본다 —
  // 다른 버블을 고르는 순간 이 링이 곧바로 내려가는 것도 그 한 칸 덕이다.
  // 둘 다 판정 결과만 구독한다(§9) — id 를 받으면 다른 버블을 고를 때마다 이 버블도 다시 그려진다.
  const chosenHere = useGraphStore((s) => s.selectedPlayBubbleId === data.playBubbleId || s.selectIntentId === data.playBubbleId);
  const isSelected = selected === true || chosenHere;
  const status = data.status;
  const hasRecipe = data.recipe !== undefined;
  const style = STATUS_STYLE[status];

  // 안내 문구는 잠깐만 — 버블은 상태를 보여 주는 자리이지 로그를 쌓는 자리가 아니다.
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  /** 선택 — 공용 `bubbleSelectGesture`, 더블클릭이 없어 `doubleClickable:false`(지연 없이 바로, 끈 뒤엔 선택 ❌). 캡처 단계·재생 버튼 건너뛰기의 이유는 그 파일에. */
  // §6 — 고른 묶음은 다른 버블과 같은 칸이다(보통 클릭 = 이 노드 하나로, Ctrl/Cmd 클릭 = 넣고 빼기).
  const canvasSelection = useCanvasNodeSelection(id, data.playBubbleId);
  const gesture = useBubbleSelectGesture({
    doubleClickable: false,
    select: () => {
      canvasSelection.replace();
      selectPlayBubble(data.playBubbleId);
    },
    toggle: canvasSelection.toggle,
    setIntent: (active) => {
      useGraphStore.getState().setSelectIntent(active ? data.playBubbleId : null);
    },
    ignore: (e) => isInteractiveTarget(e.target),
  });

  const handleContextMenu = useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    // §6 — 여럿을 고른 묶음 안이면 묶음 메뉴다(고르기를 그 하나로 바꾸지 않는다).
    if (selected === true && openGroupMenuIfGrouped(id, e.clientX, e.clientY)) return;
    gesture.selectNow();
    setMenu({ x: e.clientX, y: e.clientY });
  }, [gesture, id, selected]);

  /** 4단 계단 ④ — 이 프로젝트의 커스텀 에이전트에게 조사를 맡긴다. */
  const askAgent = useCallback(async (): Promise<void> => {
    // 이 프로젝트 소속 커스텀 에이전트를 고른다(소속 정보가 없는 에이전트는 후순위로 허용).
    const customs = Object.values(agents).filter((a) => a.customCreated === true);
    const candidate =
      customs.find((a) => agentProjects[a.id] === data.projectName) ??
      customs.find((a) => agentProjects[a.id] === undefined);
    if (!candidate) {
      setNotice(t('canvas.play.noAgent', { defaultValue: '조사를 맡길 커스텀 에이전트가 없습니다' }));
      return;
    }
    const ok = await askAgentForPlayRecipe(data.playBubbleId, candidate.id);
    setNotice(
      ok
        ? t('canvas.play.askSent', { defaultValue: '에이전트에게 실행법 조사를 맡겼습니다' })
        : t('canvas.play.askFailed', { defaultValue: '조사를 맡기지 못했습니다' }),
    );
  }, [agents, agentProjects, data.projectName, data.playBubbleId, askAgentForPlayRecipe, t]);

  /** 실행법 찾기 — 먼저 자동 탐지, 빈손이면 에이전트에게. */
  const findRecipe = useCallback(async (): Promise<void> => {
    const candidates = await detectPlayRecipe(data.playBubbleId, true);
    if (candidates.length > 0) {
      setNotice(t('canvas.play.detected', { defaultValue: '실행법을 찾았습니다' }));
      return;
    }
    await askAgent();
  }, [detectPlayRecipe, data.playBubbleId, askAgent, t]);

  /** 본체 클릭 = 켜고 끄기. 실행법을 모르면 먼저 찾는다. */
  const handleToggle = useCallback((e: React.MouseEvent): void => {
    e.stopPropagation();
    if (!hasRecipe) {
      void findRecipe();
      return;
    }
    if (status === 'running') void stopPlayBubble(data.playBubbleId);
    else if (status !== 'starting') void startPlayBubble(data.playBubbleId);
  }, [hasRecipe, status, findRecipe, stopPlayBubble, startPlayBubble, data.playBubbleId]);

  const togglePreview = useCallback((): void => {
    setMenu(null);
    const next = data.previewOpen !== true;
    patchLocal(data.playBubbleId, { previewOpen: next });
    void updatePlayBubble(data.playBubbleId, { previewOpen: next });
  }, [data.previewOpen, data.playBubbleId, patchLocal, updatePlayBubble]);

  const togglePin = useCallback((): void => {
    setMenu(null);
    const next = data.preservePinned !== true;
    patchLocal(data.playBubbleId, { preservePinned: next });
    void updatePlayBubble(data.playBubbleId, { preservePinned: next });
  }, [data.preservePinned, data.playBubbleId, patchLocal, updatePlayBubble]);

  const rename = useCallback(async (): Promise<void> => {
    setMenu(null);
    const next = await promptDialog(t('canvas.play.renamePrompt', { defaultValue: '버튼 이름' }), data.title ?? '');
    if (next === null) return;
    const title = next.trim();
    patchLocal(data.playBubbleId, { title });
    void updatePlayBubble(data.playBubbleId, { title });
  }, [t, data.title, data.playBubbleId, patchLocal, updatePlayBubble]);

  /** 명령 직접 고치기 — 무엇이 실행되는지는 언제나 사용자가 읽고 바꿀 수 있어야 한다. */
  const editCommand = useCallback(async (): Promise<void> => {
    setMenu(null);
    const current = data.recipe;
    const isStatic = current?.kind === 'static';
    const seed = isStatic ? (current?.root ?? '') : (current?.command ?? '');
    const next = await promptDialog(
      isStatic
        ? t('canvas.play.editRootPrompt', { defaultValue: '서빙할 폴더(절대 경로)' })
        : t('canvas.play.editCommandPrompt', { defaultValue: '실행 명령' }),
      seed,
    );
    if (next === null) return;
    const value = next.trim();
    if (!value) return;
    const recipe: PlayRecipe = isStatic
      ? { ...(current ?? { kind: 'static', source: 'user' }), kind: 'static', root: value, source: 'user' }
      : { ...(current ?? { kind: 'command', source: 'user' }), kind: 'command', command: value, source: 'user' };
    patchLocal(data.playBubbleId, { recipe });
    void updatePlayBubble(data.playBubbleId, { recipe });
  }, [t, data.recipe, data.playBubbleId, patchLocal, updatePlayBubble]);

  const openInBrowser = useCallback((): void => {
    setMenu(null);
    if (data.url) window.open(data.url, '_blank', 'noopener');
  }, [data.url]);

  const remove = useCallback((): void => {
    setMenu(null);
    void deletePlayBubble(data.playBubbleId);
  }, [deletePlayBubble, data.playBubbleId]);

  const isPinned = data.preservePinned === true;
  const isAttached = status === 'running' && data.attached === true;

  const label = useMemo(() => {
    if (data.title) return data.title;
    if (!hasRecipe) return t('canvas.play.unknownRecipe', { defaultValue: '실행법 모름' });
    return data.recipe?.label ?? data.recipe?.command ?? t('canvas.play.title', { defaultValue: '플레이' });
  }, [data.title, data.recipe, hasRecipe, t]);

  const subLabel = useMemo(() => {
    if (status === 'failed' && data.error) return data.error;
    if (isAttached) return t('canvas.play.attached', { defaultValue: '이미 떠 있는 서버에 연결했습니다' });
    if (status === 'running' && data.url) return data.url.replace(/^https?:\/\//, '');
    if (status === 'starting') return t('canvas.play.starting', { defaultValue: '켜는 중…' });
    if (!hasRecipe) return t('canvas.play.findHint', { defaultValue: '눌러서 실행법 찾기' });
    // 보안 — 보이는 이름이 실행 명령과 다르면 명령 원문을 보인다. 누르면 그대로 도는 버튼이라 무엇이 도는지 숨기면 안 된다.
    // 서버 짝 `POST /api/play-recipe`(에이전트가 등록한 명령엔 별명 ❌).
    const command = data.recipe?.command;
    if (command && command !== label) return command;
    return t('canvas.play.idle', { defaultValue: '눌러서 실행' });
  }, [status, isAttached, data.error, data.url, data.recipe, hasRecipe, label, t]);

  const toggleLabel = isAttached
    ? t('canvas.play.detach', { defaultValue: '프리뷰만 닫기 — 서버는 계속 켜져 있습니다' })
    : t('canvas.play.title', { defaultValue: '플레이' });

  const menuItem = (
    onClick: () => void,
    text: string,
    opts: { danger?: boolean; disabled?: boolean; title?: string } = {},
  ): React.JSX.Element => (
    <CanvasNodeMenuItem onClick={onClick} label={text} danger={opts.danger} disabled={opts.disabled} title={opts.title} />
  );

  // 화면 밖으로 넘치면 안쪽으로 밀고 길면 스크롤한다(폰 폭 — `CanvasNodeMenu`).
  const menuPortal = menu
    ? (
        <CanvasNodeMenu x={menu.x} y={menu.y} minWidthClass="min-w-52" onClose={closeMenu}>
          {menuItem(() => {
            setMenu(null);
            void findRecipe();
          }, t('canvas.play.findRecipe', { defaultValue: '실행법 알아내기' }))}
          {menuItem(() => {
            setMenu(null);
            void askAgent();
          }, t('canvas.play.askAgent', { defaultValue: '에이전트에게 물어보기' }))}
          {hasRecipe ? menuItem(editCommand, t('canvas.play.editRecipe', { defaultValue: '실행 명령 고치기' })) : null}
          {menuItem(togglePreview, data.previewOpen === true
            ? t('canvas.play.hidePreview', { defaultValue: '프리뷰 숨기기' })
            : t('canvas.play.showPreview', { defaultValue: '프리뷰 보이기' }), { disabled: !data.url })}
          {menuItem(openInBrowser, t('canvas.play.openBrowser', { defaultValue: '브라우저로 열기' }), { disabled: !data.url })}
          {menuItem(rename, t('canvas.play.rename', { defaultValue: '이름 바꾸기' }))}
          {menuItem(togglePin, isPinned
            ? t('canvas.play.unpin', { defaultValue: '고정 해제' })
            : t('canvas.play.pin', { defaultValue: '고정' }))}
          <CanvasNodeMenuSeparator />
          {menuItem(remove, t('canvas.play.delete', { defaultValue: '삭제' }), {
            danger: true,
            disabled: isPinned,
            ...(isPinned
              ? { title: t('canvas.play.deletePinnedHint', { defaultValue: '고정된 버블입니다. 먼저 고정을 해제하세요.' }) }
              : {}),
          })}
        </CanvasNodeMenu>
      )
    : null;

  return (
    <>
      <div
        {...gesture.handlers}
        onContextMenu={handleContextMenu}
        title={data.recipe?.command ?? data.recipe?.root ?? label}
        className="bubble-press relative flex cursor-pointer select-none flex-col items-center justify-center overflow-hidden rounded-2xl text-white"
        style={{
          width: data.width,
          height: data.height,
          border: hasRecipe ? '2px solid' : '2px dashed',
          borderColor: isSelected ? '#FFFFFF' : `${style.glow}99`,
          background: `linear-gradient(160deg, ${style.color}E6, ${style.color}99)`,
          boxShadow: isSelected ? `0 0 0 3px ${style.glow}80` : `0 6px 22px ${style.color}40`,
        }}
      >
        {/* 가운데 큰 글리프 자체가 버튼이다 — 이 버블에서 가장 자주 하는 동작이라 가장 크게 둔다. */}
        <button
          type="button"
          onClick={handleToggle}
          onMouseDown={(e) => e.stopPropagation()}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-black/25 text-white transition-colors hover:bg-black/40"
          aria-label={toggleLabel}
          title={isAttached ? toggleLabel : undefined}
        >
          {status === 'starting' ? <SpinnerGlyph /> : !hasRecipe ? <SearchGlyph /> : status === 'running' ? <StopGlyph /> : <PlayGlyph />}
        </button>

        <div className="mt-1.5 max-w-[92%] truncate text-center text-[12px] font-semibold leading-tight">{label}</div>
        <div
          className={`mt-0.5 max-w-[92%] text-center text-[12px] leading-tight text-white/70 ${isAttached ? 'line-clamp-2' : 'truncate'}`}
          title={isAttached && data.url ? `${subLabel} (${data.url})` : undefined}
        >
          {notice ?? subLabel}
        </div>

        {/* 살아 있음 표시 — 라이브 점(§5.9 캡처 버블의 녹화등과 같은 문법). */}
        {status === 'running' ? (
          <span className="absolute left-2 top-2 h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-200" aria-hidden />
        ) : null}

        {isPinned ? (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none absolute right-2 top-2 h-3.5 w-3.5 text-white/80"
          >
            <path d="M12 17v5" />
            <path d="M9 10.76V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3.76a2 2 0 0 0 .59 1.42L17 13.5V17H7v-3.5l1.41-1.32A2 2 0 0 0 9 10.76z" />
          </svg>
        ) : null}
      </div>
      {menuPortal}
    </>
  );
});
