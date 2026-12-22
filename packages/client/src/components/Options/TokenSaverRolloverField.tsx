import { useTranslation } from 'react-i18next';
import type { TokenSaverSettings } from '@vibisual/shared';
import { SESSION_ROLLOVER_DEFAULT_MB, SESSION_ROLLOVER_MAX_MB, SESSION_ROLLOVER_MIN_MB } from '@vibisual/shared';
import { NumberStepper } from './NumberStepper.js';
import { rolloverMbOf } from './tokenSaverRollover.js';

interface TokenSaverRolloverFieldProps {
  settings: TokenSaverSettings;
  disabled: boolean;
  onPatch: (p: Partial<TokenSaverSettings>) => void;
}

/**
 * §5.3 #9-1 R축 — 세션 교대 전역 스위치와 임계. 에이전트 설정창의 같은 칸이 이 값을 켜거나 끌 수 있다(조이기만 규칙의 예외).
 * 프리셋은 이 칸을 건드리지 않는다 — 화면에서도 그 사실을 적어 둔다.
 */
export function TokenSaverRolloverField({ settings, disabled, onPatch }: TokenSaverRolloverFieldProps): React.JSX.Element {
  const { t } = useTranslation();
  const on = settings.sessionRollover === true;
  return (
    <div className="flex flex-col gap-1.5 rounded border border-gray-700/60 bg-gray-900/40 px-3 py-2.5">
      <label className={`flex items-start gap-2.5 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}>
        <input
          type="checkbox"
          checked={on}
          disabled={disabled}
          onChange={(e) => onPatch({ sessionRollover: e.target.checked })}
          className="mt-0.5 h-3.5 w-3.5 cursor-pointer accent-blue-500 disabled:cursor-not-allowed"
        />
        <span className="flex flex-col gap-0.5">
          <span className="text-xs text-gray-200">{t('panel.options.tokenSaver.sessionRollover')}</span>
          <span className="text-[12px] leading-snug text-gray-500">
            {t('panel.options.tokenSaver.sessionRolloverDesc', { mb: SESSION_ROLLOVER_DEFAULT_MB })}
          </span>
        </span>
      </label>
      <div className={`flex flex-col gap-1 pl-6 ${on ? '' : 'opacity-60'}`}>
        <span className="text-[12px] text-gray-400">{t('panel.options.tokenSaver.sessionRolloverMB')}</span>
        <NumberStepper
          value={rolloverMbOf(settings)}
          onChange={(n) => onPatch({ sessionRolloverMB: n })}
          min={SESSION_ROLLOVER_MIN_MB}
          max={SESSION_ROLLOVER_MAX_MB}
          step={1}
          disabled={disabled}
          widthClassName="w-24"
          ariaLabel={t('panel.options.tokenSaver.sessionRolloverMB')}
        />
        <span className="text-[12px] leading-snug text-gray-500">
          {t('panel.options.tokenSaver.sessionRolloverMBDesc', { min: SESSION_ROLLOVER_MIN_MB, max: SESSION_ROLLOVER_MAX_MB })}
        </span>
      </div>
      <p className="text-[12px] leading-snug text-gray-500">{t('panel.options.tokenSaver.sessionRolloverPresetNote')}</p>
    </div>
  );
}
