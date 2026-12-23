import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentAutoCompact, AutoCompactWindow, ClaudeAutoCompactState } from '@vibisual/shared';
import {
  CLI_AUTO_COMPACT_MIN_WINDOW, CLI_AUTO_COMPACT_RESERVE, CLI_MODEL_AUTO_COMPACT_MIN_VERSION,
  autoCompactWindowChoices, formatAutoCompactWindow, parseAutoCompactInput,
} from '@vibisual/shared';
import { autoCompactOverride, autoCompactWindowLabel } from './autoCompactView.js';
import { useClaudeAutoCompact, type AutoCompactChange, type AutoCompactSaveError } from './useClaudeAutoCompact.js';

/** §4 상태바 자동 압축 칸 (E) — 공통·개별 설정 칸. 상태바 카드·에이전트 설정창·옵션창이 같은 것을 쓴다. */

const HINT = 'text-[12px] leading-relaxed text-gray-500';

export function AutoCompactNote({ children }: { children: string }): React.JSX.Element {
  return (
    <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-amber-300/90">
      <svg className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4" />
        <path d="M12 16h.01" />
      </svg>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function AutoCompactSaveFailure({ error }: { error: AutoCompactSaveError }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <p role="alert" className="text-[12px] leading-relaxed text-red-400">
      {t(error === 'settings-unreadable' ? 'ide.statusBar.autoCompact.errorUnreadable' : 'ide.statusBar.autoCompact.errorSave')}
    </p>
  );
}

function CustomWindowField({ value, contextMax, disabled, onPick }: {
  value: AgentAutoCompact | undefined;
  contextMax: number;
  disabled: boolean;
  onPick: (window: AutoCompactWindow) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  // 정해진 단추에 없는 값이면 여기 채워 둔다 — 안 그러면 지금 무엇이 걸려 있는지 안 보인다.
  const unlisted = typeof value === 'number' && !autoCompactWindowChoices(contextMax).includes(value);
  const [text, setText] = useState(unlisted ? formatAutoCompactWindow(value) : '');
  const [invalid, setInvalid] = useState(false);
  const apply = (): void => {
    const window = parseAutoCompactInput(text);
    if (window === undefined || (window !== 'auto' && window > contextMax)) { setInvalid(true); return; }
    onPick(window);
  };
  // `<form>` 이 아니다 — 옵션창처럼 폼 안에 놓이면 폼이 겹친다.
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          value={text}
          onChange={(e) => { setText(e.target.value); setInvalid(false); }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || text.trim() === '') return;
            e.preventDefault();
            apply();
          }}
          disabled={disabled}
          aria-label={t('ide.statusBar.autoCompact.custom')}
          aria-invalid={invalid}
          placeholder={t('ide.statusBar.autoCompact.customPlaceholder', { example: contextMax >= 400_000 ? '350K' : '150K' })}
          className={`min-w-0 flex-1 rounded border bg-gray-950 px-2 py-1 text-[12px] text-gray-200 placeholder:text-gray-600 focus:outline-none disabled:opacity-50 pointer-coarse:min-h-8 ${
            invalid ? 'border-red-500/70' : 'border-gray-700 focus:border-blue-500'
          }`}
        />
        <button
          type="button"
          onClick={apply}
          disabled={disabled || text.trim() === ''}
          className="flex-shrink-0 rounded border border-gray-700 px-2 py-1 text-[12px] text-gray-300 transition-colors hover:bg-white/[0.04] disabled:opacity-50 pointer-coarse:min-h-8"
        >
          {t('ide.statusBar.autoCompact.customApply')}
        </button>
      </div>
      {invalid && (
        <p role="alert" className="text-[12px] text-red-400">
          {t('ide.statusBar.autoCompact.customInvalid', {
            min: formatAutoCompactWindow(CLI_AUTO_COMPACT_MIN_WINDOW), max: formatAutoCompactWindow(contextMax),
          })}
        </p>
      )}
    </div>
  );
}

/** 고르는 단추 줄 + 직접 입력. `lead` 는 창 말고 고를 수 있는 것(공통 따름·끔). */
function WindowPicker<T extends AgentAutoCompact | undefined>({ value, contextMax, autoWindow, lead = [], disabled, onPick }: {
  value: T | AutoCompactWindow;
  contextMax: number;
  autoWindow: number;
  lead?: readonly { value: T; label: string }[];
  disabled: boolean;
  onPick: (value: T | AutoCompactWindow) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const autoLabel = t('ide.statusBar.autoCompact.auto', { window: formatAutoCompactWindow(autoWindow) });
  const choices: { value: T | AutoCompactWindow; label: string }[] = [
    ...lead,
    ...autoCompactWindowChoices(contextMax).map((w) => ({ value: w, label: autoCompactWindowLabel(w, autoLabel) })),
  ];
  return (
    <>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={t('ide.statusBar.autoCompact.window')}>
        {choices.map((choice) => (
          <button
            key={String(choice.value)}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            disabled={disabled}
            onClick={() => onPick(choice.value)}
            className={`rounded border px-2 py-1 text-[12px] disabled:opacity-50 pointer-coarse:min-h-8 ${
              value === choice.value
                ? 'border-blue-500 bg-blue-500/15 text-blue-200'
                : 'border-gray-700 text-gray-300 hover:bg-white/[0.04]'}`}
          >
            {choice.label}
          </button>
        ))}
      </div>
      <CustomWindowField key={String(value)} value={value} contextMax={contextMax} disabled={disabled} onPick={onPick} />
    </>
  );
}

function Unsupported({ state }: { state: ClaudeAutoCompactState }): React.JSX.Element | null {
  const { t } = useTranslation();
  if (state.supported) return null;
  return (
    <AutoCompactNote>
      {t('ide.statusBar.autoCompact.unsupported', { version: state.cliVersion ?? '', min: CLI_MODEL_AUTO_COMPACT_MIN_VERSION })}
    </AutoCompactNote>
  );
}

/** 공통 — 사용자의 CLI 설정 파일. 고르는 즉시 저장한다. */
export function AutoCompactCommonFields({ state, saving, onSave }: {
  state: ClaudeAutoCompactState;
  saving: boolean;
  onSave: (change: AutoCompactChange) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const windowOverride = autoCompactOverride(state.windowFrom);
  const enabledOverride = autoCompactOverride(state.enabledFrom);
  // 같은 자리가 둘 다 이기면 한 번만 적는다.
  const places = [...new Set([enabledOverride, windowOverride])].filter((p) => p !== null);
  const modelWins = windowOverride === null && state.modelWindow !== undefined && state.modelWindow !== state.commonWindow;
  const auto = formatAutoCompactWindow(state.autoWindow);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={state.commonEnabled}
        disabled={saving}
        onClick={() => onSave({ enabled: !state.commonEnabled })}
        className="flex w-full items-start gap-2.5 rounded px-1 py-1 text-left transition-colors hover:bg-gray-800/60 disabled:opacity-60"
      >
        <span
          className={`mt-0.5 flex h-4 w-7 flex-shrink-0 items-center rounded-full transition-colors ${state.commonEnabled ? 'bg-blue-600' : 'bg-gray-700'}`}
          aria-hidden="true"
        >
          <span className={`h-3 w-3 rounded-full bg-white transition-transform ${state.commonEnabled ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[12px] font-medium text-gray-200">{t('ide.statusBar.autoCompact.enable')}</span>
          <span className="mt-0.5 block text-[12px] leading-[1.45] text-gray-500">{t('ide.statusBar.autoCompact.commonHint')}</span>
        </span>
      </button>
      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] font-medium text-gray-200">{t('ide.statusBar.autoCompact.window')}</span>
        <WindowPicker<never>
          value={state.commonWindow}
          contextMax={state.contextMax}
          autoWindow={state.autoWindow}
          disabled={saving || !state.supported || !state.commonEnabled}
          // 모델에만 남은 값이 있으면 같은 값을 다시 골라도 저장한다 — 그래야 그 값이 걷힌다.
          onPick={(window) => { if (window !== state.commonWindow || state.modelWindow !== undefined) onSave({ window }); }}
        />
        <Unsupported state={state} />
        {modelWins && (
          <AutoCompactNote>
            {t('ide.statusBar.autoCompact.modelOverride', {
              model: state.model.replace(/^claude-/, ''),
              window: autoCompactWindowLabel(state.modelWindow!, t('ide.statusBar.autoCompact.auto', { window: auto })),
            })}
          </AutoCompactNote>
        )}
        {places.map((place) => (
          <AutoCompactNote key={place}>{t('ide.statusBar.autoCompact.overridden', { place: t(`ide.statusBar.autoCompact.place.${place}`) })}</AutoCompactNote>
        ))}
        <p className={HINT}>{t('ide.statusBar.autoCompact.windowHint', { reserve: formatAutoCompactWindow(CLI_AUTO_COMPACT_RESERVE) })}</p>
      </div>
    </div>
  );
}

/** 이 에이전트만 — `undefined` 는 공통을 따른다. 저장은 부른 쪽이 정한다(카드는 바로, 설정창은 창의 저장과 함께). */
export function AutoCompactOwnFields({ state, value, saving, onPick }: {
  state: ClaudeAutoCompactState;
  value: AgentAutoCompact | undefined;
  saving: boolean;
  onPick: (own: AgentAutoCompact | undefined) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const common = state.modelWindow ?? state.commonWindow;
  const off = t('ide.statusBar.autoCompact.offShort');
  const commonLabel = !state.commonEnabled ? off : formatAutoCompactWindow(common === 'auto' ? state.autoWindow : common);
  // 이 에이전트의 값을 이기는 것은 환경 변수와 관리자 설정뿐이다.
  const place = [state.windowFrom, state.enabledFrom].find((from) => from === 'env' || from === 'managed');
  return (
    <div className="flex flex-col gap-1.5">
      <WindowPicker<AgentAutoCompact | undefined>
        value={value}
        contextMax={state.contextMax}
        autoWindow={state.autoWindow}
        lead={[
          { value: undefined, label: t('ide.statusBar.autoCompact.follow', { value: commonLabel }) },
          { value: 'off', label: off },
        ]}
        disabled={saving || !state.supported}
        onPick={(own) => { if (own !== value) onPick(own); }}
      />
      <Unsupported state={state} />
      {place && (
        <AutoCompactNote>{t('ide.statusBar.autoCompact.overridden', { place: t(`ide.statusBar.autoCompact.place.${place}`) })}</AutoCompactNote>
      )}
      <p className={HINT}>
        {t('ide.statusBar.autoCompact.ownHint')}{' '}
        {t('ide.statusBar.autoCompact.windowHint', { reserve: formatAutoCompactWindow(CLI_AUTO_COMPACT_RESERVE) })}
      </p>
    </div>
  );
}

/** 옵션창 클로드 기본값의 공통 칸 — 창의 적용 단추와 무관하게 고르는 즉시 저장한다. */
export function AutoCompactCommonSection({ model }: { model: string }): React.JSX.Element {
  const { t } = useTranslation();
  const { state, save } = useClaudeAutoCompact({ enabled: true, agentId: '', model, refresh: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AutoCompactSaveError | null>(null);
  const apply = async (change: AutoCompactChange): Promise<void> => {
    setSaving(true);
    setError(null);
    setError(await save(change));
    setSaving(false);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[12px] font-medium text-gray-500">{t('ide.statusBar.autoCompact.label')}</span>
      {state && state !== 'failed'
        ? <AutoCompactCommonFields state={state} saving={saving} onSave={(change) => { void apply(change); }} />
        : <p className={HINT}>{t(state === 'failed' ? 'ide.statusBar.autoCompact.loadFailed' : 'ide.statusBar.autoCompact.loading')}</p>}
      {error && <AutoCompactSaveFailure error={error} />}
      <p className={HINT}>{t('ide.statusBar.autoCompact.savesNow')}</p>
    </div>
  );
}
