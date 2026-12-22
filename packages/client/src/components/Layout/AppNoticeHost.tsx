import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { appNotices, type AppNotice } from '../../utils/appNotices.js';
import { useNotices } from '../../utils/noticeQueue.js';
import { AreaErrorBoundary } from './AreaErrorBoundary.js';
import { ExternalBlockedNotice } from './ExternalBlockedNotice.js';
import { NoticeCard } from './NoticeCard.js';

/** 폰에서 한꺼번에 보이는 장수 — 세 장이면 긴 언어에서 캔버스 도구 단추까지 내려온다. 가려진 앞 장은 위 장을 닫으면 나온다. */
const PHONE_MAX = 2;

function AppNoticeCard({ notice, className }: { readonly notice: AppNotice; readonly className?: string }): React.JSX.Element {
  const { t } = useTranslation();
  const { reasonKey, ...values } = notice.values ?? {};
  return (
    <NoticeCard
      tone={notice.tone}
      message={t(notice.key, { ...values, ...(typeof reasonKey === 'string' ? { reason: t(reasonKey) } : {}) }).trim()}
      detail={notice.detail}
      detailOpen={notice.detailOpen}
      className={className}
      onDismiss={() => appNotices.dismiss(notice.id)}
      onHold={(on) => appNotices.hold(notice.id, on)}
    />
  );
}

function NoticeStack(): React.JSX.Element {
  const notices = useNotices(appNotices);
  return createPortal(
    // 머리줄(36px)·연결 띠·캔버스 알림 아래에서 시작한다 — 아래쪽은 입력칸 자리다. 카드 밖은 눌림이 통과한다.
    <div className="pointer-events-none fixed left-1/2 top-24 z-toast flex w-[min(28rem,calc(100vw-1rem))] -translate-x-1/2 flex-col items-stretch gap-2" role="status" aria-live="polite">
      <ExternalBlockedNotice />
      {notices.map((notice, i) => (
        <AppNoticeCard key={notice.id} notice={notice} className={i < notices.length - PHONE_MAX ? 'max-md:hidden' : ''} />
      ))}
    </div>,
    document.body,
  );
}

/** §9 (D) — 앱 공용 알림 자리. 부팅 지점(main.tsx)에서 한 번만 세운다. 알림이 죽어도 창은 남는다. */
export function AppNoticeHost(): React.JSX.Element {
  return (
    <AreaErrorBoundary area="notices" fallback={() => null}>
      <NoticeStack />
    </AreaErrorBoundary>
  );
}
