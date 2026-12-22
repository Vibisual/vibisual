import { useTranslation } from 'react-i18next';
import { creationErrorKey } from '../Creation/creationErrors.js';
import { NoticeCard } from '../Layout/NoticeCard.js';
import type { StudioToast } from './useStudioToasts.js';

/** §5.13 (V) 37-1 — 알림 더미(아래 가운데, 클릭은 알림 위에서만). 폰 폭에선 아래 가운데가 입력창 자리라 머리줄 아래로 올린다. */
export function StudioToastStack({ toasts, onDismiss }: { readonly toasts: readonly StudioToast[]; readonly onDismiss: (id: number) => void }): React.JSX.Element | null {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 z-40 flex w-[min(520px,90%)] -translate-x-1/2 flex-col gap-2 box-narrow:bottom-auto box-narrow:top-12 box-narrow:w-[calc(100%-1rem)]" role="status" aria-live="polite">
      {toasts.map((toast) => <StudioToastCard key={toast.id} toast={toast} onDismiss={() => onDismiss(toast.id)} />)}
    </div>
  );
}

function StudioToastCard({ toast, onDismiss }: { readonly toast: StudioToast; readonly onDismiss: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const message = toast.tone === 'error'
    ? (toast.code ? t(creationErrorKey(toast.code)) : t(`panel.videoStudio.errors.${toast.kind}`))
    : t(toast.key, toast.values ?? {});
  return (
    <NoticeCard
      tone={toast.tone}
      message={message}
      detail={toast.tone === 'error' ? toast.detail : undefined}
      accentClassName="text-[var(--vs-accent)]"
      className="animate-[vs-in-up_160ms_ease-out]"
      onDismiss={onDismiss}
    />
  );
}
