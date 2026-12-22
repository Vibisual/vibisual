/** 본문에서 누른 그림을 크게 보는 자리(§5.5). */
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import { lightboxHostMatches, useImageLightboxHostSpot } from './imageLightboxOrigin.js';
import { lightboxLayerOpener } from './imageLightboxLayers.js';
import { useIDEProjectRoot } from './useIDEProjectRoot.js';
import { ImageLightboxView } from './ImageAnnotator.js';

// 우클릭 컨텍스트 메뉴는 `IDEContextMenu` 공용 컴포넌트에 있다(§5.5 #17-27 ⑨, 편집창과 공유).

// ─── 메인 영역 ───

// 첨부 이미지 라이트박스 — 전역 imageLightbox 를 body 로 portal 만 한다(어느 썸네일이든). 주석 도구·저장은 ImageLightboxView(§5.5 #17-25).
/** §5.5 #17-27 ⑳ — 파일 창도 같은 호스트를 쓴다(붙일 입력창이 없어 `canAttach=false` — 덮어쓰기·내려받기만). */
export function ImageLightboxHost({ agentId, activeSessionId, canAttach, zIndex }: ImageLightboxHostProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const lightbox = useGraphStore((s) => s.imageLightbox);
  const close = useGraphStore((s) => s.closeImageLightbox);
  const projectRoot = useIDEProjectRoot();
  // 호스트는 대화 본문마다 있다 — **연 자리의 것만** 그린다(창·분할 칸 수만큼 겹쳐 뜨고 [저장]이 남의 입력창으로 가던 것).
  const spot = useImageLightboxHostSpot();
  if (!lightbox || !lightboxHostMatches(lightbox.origin, spot)) return null;
  const openLayers = lightboxLayerOpener(lightbox, projectRoot, t('panel.apps.vibimage.editor.importedImage'));
  return createPortal(
    <ImageLightboxView
      // 이미지가 바뀌면 주석·도구 상태를 새로 시작한다(다음 이미지에 앞 그림이 남아 있으면 안 된다).
      key={lightbox.url}
      state={lightbox}
      agentId={agentId}
      activeSessionId={activeSessionId}
      canAttach={canAttach}
      {...(zIndex !== undefined ? { zIndex } : {})}
      {...(openLayers ? { onOpenLayers: openLayers } : {})}
      onClose={() => close(lightbox)}
    />,
    document.body,
  );
}

interface ImageLightboxHostProps {
  agentId: string;
  activeSessionId: string | null;
  /** 붙일 입력창이 있는가 — 읽기 전용(Hook 에이전트 메인 탭)이면 [내려받기]만 남는다. */
  canAttach: boolean;
  /** §5.5 #17-27 ⑳ — 겹침 높이(파일 창이 연 팝업은 그 창 한 칸 위). 생략하면 종전 그대로. */
  zIndex?: number;
}
