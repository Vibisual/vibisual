import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Z_LAYER, type ZLayerName } from '../../theme/zLayers.js';
import type { AreaFailure } from './AreaErrorBoundary.js';
import { LayerRoot } from './LayerRoot.js';

/**
 * 복구 화면이 서는 모양. 죽은 구역이 비운 자리를 그대로 채워 옆 구역이 밀리지 않게 한다.
 * `fill` 부모를 채운다 · `column` 옆 칸(디버그 패널) · `side` 오른쪽 패널(폰은 하단 시트) · `card` 떠 있는 상자.
 */
export type AreaFailureLayout = 'fill' | 'column' | 'side' | 'card';

const FRAME_CLASS: Record<Exclude<AreaFailureLayout, 'card'>, string> = {
  fill: 'h-full min-h-0 w-full min-w-0 bg-gray-950',
  column: 'h-full w-80 flex-shrink-0 border-r border-gray-800 bg-gray-900 max-md:absolute max-md:inset-0 max-md:z-40 max-md:w-full max-md:border-r-0',
  side: 'absolute bottom-0 top-0 z-30 w-80 max-w-full border-x border-gray-800 bg-gray-900 max-md:inset-x-0 max-md:top-auto max-md:w-auto max-md:rounded-t-2xl max-md:border-x-0 max-md:border-t',
};

const PRIMARY = 'bg-blue-600 text-white hover:bg-blue-500';
const SECONDARY = 'border border-gray-700 text-gray-200 hover:bg-gray-800';

interface AreaFailurePanelProps {
  readonly failure: AreaFailure;
  readonly layout?: AreaFailureLayout;
  /** 무엇이 멈췄는지(창 이름·에이전트 이름) — 제자리가 아닌 곳에 서는 상자에서 필요하다. */
  readonly label?: string | undefined;
  /** 닫기가 그냥 닫기가 아닐 때의 글자(권한 카드 = 거절하고 닫기). */
  readonly closeLabel?: string | undefined;
  /** `card` 가 설 층. */
  readonly layer?: ZLayerName;
  readonly style?: CSSProperties | undefined;
}

/** §9 (B)(C) — 구역 복구 화면. 초점을 가져가지 않는다 — 옆 구역에서 글을 쓰는 중일 수 있다. */
export function AreaFailurePanel({ failure, layout = 'fill', label, closeLabel, layer = 'DIALOG', style }: AreaFailurePanelProps): React.JSX.Element {
  const { t } = useTranslation();
  const { repeated, retry, close } = failure;
  const closeFirst = repeated && close !== undefined;
  const actions = [
    { id: 'retry', label: t('common.appError.retry'), run: retry },
    ...(close ? [{ id: 'close', label: closeLabel ?? t('common.close'), run: close }] : []),
  ];
  if (closeFirst) actions.reverse();

  const body = (
    <div role="alert" className="m-auto flex w-full max-w-md flex-col items-center gap-3 p-4 text-center">
      {label ? <p className="max-w-full truncate text-[12px] text-gray-400" title={label}>{label}</p> : null}
      <h2 className="text-[14px] font-semibold text-gray-100">{t('common.areaError.title')}</h2>
      <p className="break-words text-[12px] text-gray-300">
        {t(closeFirst ? 'common.areaError.repeated' : 'common.areaError.description')}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {actions.map((action, i) => (
          <button
            key={action.id}
            type="button"
            data-area-action={action.id}
            onClick={action.run}
            className={`app-nodrag rounded-md px-4 py-2 text-[12px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 ${i === 0 ? PRIMARY : SECONDARY}`}
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );

  if (layout === 'card') {
    return (
      <LayerRoot className="pointer-events-none fixed inset-0 flex p-4" style={{ zIndex: Z_LAYER[layer], ...style }}>
        <div className="pointer-events-auto m-auto flex max-h-full w-full max-w-sm overflow-auto rounded-lg border border-gray-700 bg-gray-900 shadow-2xl shadow-black/60">
          {body}
        </div>
      </LayerRoot>
    );
  }
  return <div className={`flex overflow-auto ${FRAME_CLASS[layout]}`} style={style}>{body}</div>;
}
