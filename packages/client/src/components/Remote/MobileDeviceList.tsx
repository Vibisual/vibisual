import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MobileAccessState, MobileDevice } from '@vibisual/shared';
import { confirmDialog } from '../../utils/appDialog.js';
import { formatLocaleTime } from '../../utils/localeTime.js';

interface MobileDeviceListProps {
  devices: readonly MobileDevice[];
  onState: (state: MobileAccessState) => void;
}

/** §4 「기기 끊기」 — 페어링된 기기 목록. 접속을 꺼 두어도 보인다: 세션은 남아 있어 다시 켜는 순간 그 기기가 붙는다. */
export function MobileDeviceList({ devices, onState }: MobileDeviceListProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = useCallback(async (revoke: (() => Promise<MobileAccessState>) | undefined) => {
    if (!revoke) return;
    setBusy(true);
    setFailed(false);
    try {
      onState(await revoke());
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }, [onState]);

  const revokeOne = useCallback((id: string) => run(() => window.api!.mobile!.revokeDevice!(id)), [run]);
  const revokeAll = useCallback(async () => {
    if (!await confirmDialog(t('panel.mobileAccess.devices.confirmAll', { count: devices.length }), { tone: 'danger' })) return;
    await run(() => window.api!.mobile!.revokeAllDevices!());
  }, [run, t, devices.length]);

  if (devices.length === 0 && !failed) return null;
  const time = (at: number | null): string => (at === null
    ? t('panel.mobileAccess.devices.unknownTime')
    : formatLocaleTime(at, 'monthDayYearClock'));

  return (
    <div className="mb-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-2">
          <svg className="h-4 w-4 shrink-0 text-sky-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect width="14" height="20" x="5" y="2" rx="2" /><path d="M12 18h.01" />
          </svg>
          <span className="min-w-0 text-[13px] font-medium text-gray-200">{t('panel.mobileAccess.devices.title')}</span>
        </div>
        {devices.length > 1 && (
          <button
            type="button"
            onClick={() => void revokeAll()}
            disabled={busy}
            className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-[12px] text-red-300 transition-colors hover:bg-red-500/15 pointer-coarse:py-2 ${busy ? 'opacity-50' : ''}`}
          >
            {t('panel.mobileAccess.devices.revokeAll')}
          </button>
        )}
      </div>
      <p className="text-[12px] leading-relaxed text-gray-500">{t('panel.mobileAccess.devices.hint')}</p>
      <ul className="mt-2 divide-y divide-white/[0.06]">
        {devices.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
            <div className="min-w-0 flex-1 basis-48">
              <div className="flex min-w-0 items-center gap-2 text-[13px] text-gray-200">
                <span className="min-w-0 truncate">{device.label || t('panel.mobileAccess.devices.unknownName')}</span>
                {device.connected && (
                  <span className="flex shrink-0 items-center gap-1 text-[12px] text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                    {t('panel.mobileAccess.devices.connected')}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-x-3 text-[12px] text-gray-500">
                <span>{t('panel.mobileAccess.devices.first', { time: time(device.createdAt) })}</span>
                <span>{t('panel.mobileAccess.devices.last', { time: time(device.lastSeenAt) })}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void revokeOne(device.id)}
              disabled={busy}
              className={`shrink-0 whitespace-nowrap rounded-md bg-white/[0.08] px-3 py-1.5 text-[12px] text-gray-200 transition-colors hover:bg-red-500/20 hover:text-red-200 pointer-coarse:py-2 ${busy ? 'opacity-50' : ''}`}
            >
              {t('panel.mobileAccess.devices.revoke')}
            </button>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="mt-1 text-[12px] text-red-400">{t('panel.mobileAccess.devices.revokeFailed')}</p>}
    </div>
  );
}
