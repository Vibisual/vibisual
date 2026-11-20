import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageLightboxView } from '../components/IDE/ImageAnnotator.js';

/** 메모 첨부 원본은 불변이다 — [저장]은 파일을 덮어쓰지 않고 편집본을 새 판본의 그 첨부 자리에 끼운다(§5.13 M11 (C-1)). */
export function MemoImageEditor({ src, close, save }: { src: string; close: () => void; save?: (png: Blob) => Promise<void> }): React.JSX.Element {
  const { t } = useTranslation();
  const state = useMemo(() => ({ url: src, origin: { slot: 'memo', cell: null } }), [src]);
  return <ImageLightboxView state={state} agentId="" activeSessionId={null} canAttach={false} onClose={close}
    {...(save ? { onApplyImage: save, applyLabel: t('memo.saveImage') } : {})} />;
}
