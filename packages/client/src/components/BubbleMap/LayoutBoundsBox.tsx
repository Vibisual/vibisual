import { useTranslation } from 'react-i18next';
import { ViewportPortal } from '@xyflow/react';
import { LAYOUT_BOUNDS_DEFAULT, LAYOUT_CENTER_X, LAYOUT_CENTER_Y } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { LayoutBoundsResizeHandles } from './LayoutBoundsResizeHandles.js';

interface LayoutBoundsBoxProps {
  resizable: boolean;
}

/** 루트 캔버스의 물리 배치 경계(§5.4 #42). 클램프는 usePhysicsLayout 이 처리한다. */
export function LayoutBoundsBox({ resizable }: LayoutBoundsBoxProps): React.JSX.Element {
  const { t } = useTranslation();
  const activeProject = useGraphStore((s) => s.activeProject);
  const bounds = useGraphStore((s) =>
    activeProject ? s.layoutBoundsByProject[activeProject] : undefined,
  );
  const { hw, hh } = bounds ?? LAYOUT_BOUNDS_DEFAULT;
  const left = LAYOUT_CENTER_X - hw;
  const top = LAYOUT_CENTER_Y - hh;
  const width = hw * 2;
  const height = hh * 2;

  return (
    <ViewportPortal>
      <div
        className="pointer-events-none absolute z-0"
        style={{ left, top, width, height }}
      >
        {/* 회색 점선(드문드문) 테두리 — 시각화만, 인터랙션 없음. 변 4개를 background-image 로 표현. */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: [
              'repeating-linear-gradient(90deg, rgba(148,163,184,0.55) 0 6px, transparent 6px 18px)',
              'repeating-linear-gradient(90deg, rgba(148,163,184,0.55) 0 6px, transparent 6px 18px)',
              'repeating-linear-gradient(0deg, rgba(148,163,184,0.55) 0 6px, transparent 6px 18px)',
              'repeating-linear-gradient(0deg, rgba(148,163,184,0.55) 0 6px, transparent 6px 18px)',
            ].join(', '),
            backgroundSize: '100% 1.5px, 100% 1.5px, 1.5px 100%, 1.5px 100%',
            backgroundPosition: 'left top, left bottom, left top, right top',
            backgroundRepeat: 'no-repeat',
          }}
        />
        {/* 좌상단 외부 라벨 — 외곽선 이름 + (?) 툴팁 + 현재 크기 */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: -22,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            color: 'rgba(148,163,184,0.75)',
            fontFamily: 'ui-monospace, SFMono-Regular, monospace',
            userSelect: 'none',
            pointerEvents: 'none',
          }}
        >
          <span>{t('canvas.bounds.label')}</span>
          {/* 물음표 — hover/focus 시 툴팁 노출. pointerEvents: auto 로 hit 만 받음. */}
          {resizable && activeProject !== null && (
            <span
              className="group/bounds-help"
              tabIndex={0}
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 14,
                height: 14,
                borderRadius: 9999,
                border: '1px solid rgba(148,163,184,0.55)',
                color: 'rgba(148,163,184,0.85)',
                cursor: 'help',
                pointerEvents: 'auto',
                fontSize: 9,
                lineHeight: '1',
              }}
              aria-label={t('canvas.bounds.tooltip')}
            >
              <svg
                viewBox="0 0 24 24"
                width="9"
                height="9"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.5-2.5 2-2.5 4" />
                <circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none" />
              </svg>
              <span
                role="tooltip"
                className="invisible group-focus/bounds-help:visible group-hover/bounds-help:visible"
                style={{
                  position: 'absolute',
                  left: '100%',
                  top: '50%',
                  transform: 'translate(8px, -50%)',
                  whiteSpace: 'normal',
                  width: 260,
                  padding: '6px 8px',
                  background: 'rgba(15,23,42,0.95)',
                  color: 'rgba(226,232,240,0.95)',
                  border: '1px solid rgba(71,85,105,0.7)',
                  borderRadius: 4,
                  fontSize: 11,
                  fontFamily: 'ui-sans-serif, system-ui, sans-serif',
                  lineHeight: 1.45,
                  pointerEvents: 'none',
                  zIndex: 10,
                  boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
                }}
              >
                {t('canvas.bounds.tooltip')}
              </span>
            </span>
          )}
          <span>{width} × {height}</span>
        </div>
        <LayoutBoundsResizeHandles projectName={activeProject} hw={hw} hh={hh} resizable={resizable} />
      </div>
    </ViewportPortal>
  );
}
