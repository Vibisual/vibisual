import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import { sketchPaneKey, useSessionSketchUi } from '../../stores/sessionSketchUi.js';
import { useIDEPaneKey } from './idePane.js';
import { followSessionKey } from './editorFollow.js';

/**
 * §5.5 #17-53 — IDE 제목줄의 그리기 모드 손잡이([읽기 설정] 왼쪽). 그림은 세션 대화에만 붙으므로 메인 탭·버블 보기에서는
 * 흐리고 이유를 툴팁에 단다 — 누를 수 없는 이유를 말하지 않는 버튼은 고장으로 읽힌다.
 */
export function SessionSketchToggle({ agentId, sessionId }: { agentId: string | null; sessionId: string | null }): React.JSX.Element {
  const { t } = useTranslation();
  const paneKey = sketchPaneKey(useIDEPaneKey());
  const on = useSessionSketchUi((s) => s.drawing[paneKey] === true);
  const setDrawing = useSessionSketchUi((s) => s.setDrawing);
  const bubbleOn = useGraphStore((s) => (agentId && sessionId ? s.ideBubbleView[followSessionKey(agentId, sessionId)] === true : false));
  const reason = !agentId || sessionId === null ? t('ide.sketch.needSession') : bubbleOn ? t('ide.sketch.needConversation') : null;
  const blocked = reason !== null;

  // 그릴 수 없는 화면으로 옮겨 가면 모드를 내린다 — 켜진 채 남으면 돌아왔을 때 뜻밖의 그리기 모드다.
  useEffect(() => {
    if (blocked && on) setDrawing(paneKey, false);
  }, [blocked, on, setDrawing, paneKey]);

  const label = on ? t('ide.sketch.buttonActive') : t('ide.sketch.button');
  return (
    <button
      type="button"
      // disabled 대신 aria-disabled — 흐린 채로도 툴팁(이유)이 뜨고 초점이 닿는다.
      aria-disabled={blocked}
      aria-pressed={on}
      onClick={() => { if (!blocked) setDrawing(paneKey, !on); }}
      className={`app-nodrag flex h-6 w-6 items-center justify-center rounded transition-colors pointer-coarse:h-9 pointer-coarse:w-9 ${
        blocked ? 'cursor-default text-gray-600'
          : on ? 'bg-gray-700 text-blue-300' : 'text-gray-400 hover:bg-gray-700 hover:text-gray-200'
      }`}
      aria-label={label}
      title={reason ?? label}
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M13 21h8" />
        <path d="m15 5 4 4" />
        <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      </svg>
    </button>
  );
}
