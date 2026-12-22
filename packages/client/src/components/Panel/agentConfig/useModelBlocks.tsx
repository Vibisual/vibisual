import type { AgentProvider } from '@vibisual/shared';
import { LOCAL_CONTEXT_MIN, LOCAL_CONTEXT_MAX, isOpusModel, isThinkingAlwaysOnModel, type AgentConfigComparedField } from '@vibisual/shared';
import { type CodexInheritedField } from '../../Codex/codexModelEntry.js';
import { type RequestFailReason } from '../../../utils/apiRequest.js';
import { type SelectOption, InfoTip, CustomSelect } from './agentConfigParts.js';
import type { TFunction } from 'i18next';
import type { Dispatch, SetStateAction } from 'react';
import type { EffectivePlaceholder } from '../../LocalModel/localEffective.js';
import type { CodexModelCatalog, ModelRegistry } from '@vibisual/shared';
import type { AgentFieldTips } from './useFieldTips.js';

interface ModelBlocksDeps {
  readonly isLocal: boolean;
  readonly t: TFunction<"translation", undefined>;
  readonly provider: AgentProvider | undefined;
  readonly handleSwitchLocalModel: () => void;
  readonly localContext: string;
  readonly setLocalContext: Dispatch<SetStateAction<string>>;
  readonly localContextHint: EffectivePlaceholder;
  readonly localTemperature: string;
  readonly setLocalTemperature: Dispatch<SetStateAction<string>>;
  readonly localTempHint: EffectivePlaceholder;
  readonly isCodex: boolean;
  readonly codexModelId: string;
  readonly handleCodexModelChange: (value: string) => void;
  readonly codexParentProvider: AgentProvider | undefined;
  readonly codexModelOptions: SelectOption[];
  readonly codexModels: CodexModelCatalog | null;
  readonly refreshCodexModels: (force?: boolean, pressed?: boolean) => Promise<void>;
  readonly codexEffortOptions: SelectOption[];
  readonly codexEffort: string;
  readonly setCodexEffort: Dispatch<SetStateAction<string>>;
  readonly codexInheritedFor: (field: CodexInheritedField) => { label: string; description: string; };
  readonly isProviderAgent: boolean;
  readonly isShellOnly: boolean;
  readonly FIELD_TIPS: AgentFieldTips;
  readonly diffDot: (field: AgentConfigComparedField) => React.JSX.Element | null;
  readonly model: string;
  readonly handleModelChange: (v: string) => void;
  readonly MODEL_OPTIONS: { value: string; label: string; description: string; }[];
  readonly effectiveVersionValue: string;
  readonly handleVersionChange: (v: string) => void;
  readonly VERSION_OPTIONS: SelectOption[];
  readonly isCustomVersion: boolean;
  readonly modelVersion: string | undefined;
  readonly setModelVersion: Dispatch<SetStateAction<string | undefined>>;
  readonly oneMillionEnabled: boolean;
  readonly setContextWindow: Dispatch<SetStateAction<"1m" | "200k" | undefined>>;
  readonly fastModeSupported: boolean;
  readonly fastMode: boolean;
  readonly setFastMode: Dispatch<SetStateAction<boolean>>;
  readonly effortEnabled: boolean;
  readonly effort: string;
  readonly setEffort: Dispatch<SetStateAction<string>>;
  readonly EFFORT_OPTIONS: SelectOption[];
  readonly modelRegistry: ModelRegistry | null;
  readonly thinking: boolean;
  readonly setThinking: Dispatch<SetStateAction<boolean>>;
  readonly saveFailed: RequestFailReason | null;
}

/** 모델 칸 — 설정창과 모델만 고르는 작은 창이 같은 것을 그린다. */
export function useModelBlocks({
  isLocal, t, provider, handleSwitchLocalModel, localContext, setLocalContext, localContextHint, localTemperature,
  setLocalTemperature, localTempHint, isCodex, codexModelId, handleCodexModelChange, codexParentProvider,
  codexModelOptions, codexModels, refreshCodexModels, codexEffortOptions, codexEffort, setCodexEffort, codexInheritedFor,
  isProviderAgent, isShellOnly, FIELD_TIPS, diffDot, model, handleModelChange, MODEL_OPTIONS, effectiveVersionValue,
  handleVersionChange, VERSION_OPTIONS, isCustomVersion, modelVersion, setModelVersion, oneMillionEnabled,
  setContextWindow, fastModeSupported, fastMode, setFastMode, effortEnabled, effort, setEffort, EFFORT_OPTIONS,
  modelRegistry, thinking, setThinking, saveFailed,
}: ModelBlocksDeps) {
  // ─── §4 (상태바 모델 칸 ②) — 모델 구역 렌더 조각 ───
  //   전체 보기와 모델 구역 카드(`section="model"`)가 **이 조각들을 함께 부른다.** 카드용 사본을 두면 칸 규칙·diff 점·
  //   저장 필드가 한쪽만 고쳐지는 날이 온다(`modelSectionView.test.ts` 가 손잡이가 한 벌인지 소스로 확인한다).
  const localModelBlock = isLocal ? (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center text-xs font-medium text-gray-400">
        {t('panel.agentConfig.model.label')}
        <InfoTip text={t('panel.agentConfig.local.modelTip', {
          defaultValue: '이 버블이 말할 때 쓰는 로컬 모델입니다. 바꾸면 다음 턴부터 그 모델이 답합니다.',
        })} />
      </label>
      <div className="flex items-center gap-2 rounded border border-gray-700 bg-gray-800/60 px-2.5 py-1.5">
        <span className={`min-w-0 flex-1 truncate text-xs ${provider?.modelId ? 'text-gray-200' : 'text-gray-500'}`}>
          {provider?.modelName || provider?.modelId
            || t('panel.agentConfig.local.noModel', { defaultValue: '아직 모델을 고르지 않았습니다' })}
        </span>
        <button
          type="button"
          onClick={handleSwitchLocalModel}
          className="flex-shrink-0 rounded bg-gray-700 px-2.5 py-1 text-xs text-gray-200 transition-colors hover:bg-gray-600"
        >
          {provider?.modelId
            ? t('panel.agentConfig.local.switchModel', { defaultValue: '모델 바꾸기' })
            : t('panel.agentConfig.local.pickModel', { defaultValue: '모델 고르기' })}
        </button>
      </div>

      {/* §5.19 (D) — 대화 창 크기 · 온도. 로컬 턴이 **실제로 읽는** 두 값이다. */}
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label className="flex items-center text-xs font-medium text-gray-400">
            {t('localModel.contextTitle', { defaultValue: '대화 창 크기' })}
            <InfoTip text={t('localModel.contextHint', {
              defaultValue: '길수록 더 오래 기억하지만 메모리를 더 쓰고 느려집니다. 모델이 학습된 길이보다 크게 잡으면 그 길이로 낮춰서 씁니다. 바꾼 값은 이 모델을 다음에 올릴 때부터 적용됩니다.',
            })} />
          </label>
          <div className="flex items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
            <input
              type="number"
              min={LOCAL_CONTEXT_MIN}
              max={LOCAL_CONTEXT_MAX}
              step={1024}
              value={localContext}
              onChange={(e) => setLocalContext(e.target.value)}
              placeholder={localContextHint.text}
              title={localContextHint.title}
              className="w-full min-w-0 flex-1 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none placeholder:text-[12px] placeholder:text-gray-600 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span className="flex items-center px-2 text-[12px] text-gray-500">
              {t('localModel.contextUnit', { defaultValue: '토큰' })}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <label className="flex items-center text-xs font-medium text-gray-400">
            {t('panel.agentConfig.local.temperature', { defaultValue: '온도' })}
            <InfoTip text={t('panel.agentConfig.local.temperatureTipEffective')} />
          </label>
          <input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={localTemperature}
            onChange={(e) => setLocalTemperature(e.target.value)}
            placeholder={localTempHint.text}
            title={localTempHint.title}
            className="w-full min-w-0 rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-center text-sm text-gray-200 outline-none placeholder:text-[12px] placeholder:text-gray-600 focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
        </div>
      </div>
    </div>
  ) : null;

  const codexModelBlock = isCodex ? (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center text-xs font-medium text-gray-400">
        {t('panel.agentConfig.model.label')}
        <InfoTip text={t('panel.agentConfig.codex.modelTip')} />
      </label>
      <CustomSelect ariaLabel={t('panel.agentConfig.model.label')} value={codexModelId} onChange={handleCodexModelChange} options={[
        { value: '', ...(codexParentProvider?.modelId
          ? { label: t('panel.agentConfig.effective.resolved', { value: codexParentProvider.modelId, source: t('providers.inheritProject') }), description: t('providers.individualSettingsHint', { inherit: t('providers.inheritProject') }) }
          : { label: t('providers.codexModelInherited'), description: t('providers.codexModelInheritedHint') }) },
        ...codexModelOptions,
      ]} />
      {!codexModels?.models.length && (
        <div className="flex items-center gap-2 rounded border border-gray-700 bg-gray-800/60 px-2.5 py-1.5">
          <span className="min-w-0 flex-1 truncate text-xs text-gray-500">
            {t('panel.agentConfig.codex.noModelList')}
          </span>
          <button
            type="button"
            onClick={() => { void refreshCodexModels(true, true); }}
            className="flex-shrink-0 rounded bg-gray-700 px-2.5 py-1 text-xs text-gray-200 transition-colors hover:bg-gray-600"
          >
            {t('panel.agentConfig.codex.reloadModels', { defaultValue: '다시 읽기' })}
          </button>
        </div>
      )}

      {/* 신고한 강도와 명시적으로 저장한 강도. 목록이 없어도 기존 선택을 지우지 않는다. */}
      {codexEffortOptions.length > 0 && (
        <div className="flex flex-col gap-1">
          <label className="flex items-center text-xs font-medium text-gray-400">
            {t('panel.agentConfig.codex.effort', { defaultValue: '추론 강도' })}
            <InfoTip text={t('panel.agentConfig.codex.effortTip')} />
          </label>
          <CustomSelect
            ariaLabel={t('panel.agentConfig.codex.effort', { defaultValue: '추론 강도' })}
            value={codexEffort}
            onChange={setCodexEffort}
            options={[
              { value: '', ...codexInheritedFor('reasoningEffort') },
              ...codexEffortOptions,
            ]}
          />
        </div>
      )}
    </div>
  ) : null;

  const claudeModelBlock = !isProviderAgent && !isShellOnly ? (
    <div className="flex flex-col gap-1">
      <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.model.label')}<InfoTip text={FIELD_TIPS.model} />{diffDot('model')}</label>
      <CustomSelect ariaLabel={t('panel.agentConfig.model.label')} value={model} onChange={handleModelChange} options={MODEL_OPTIONS} />

      {/* §4 — 인라인 버전 줄(native select, 별칭 추종 ID / 직전 / Custom…). 위 목록과 겹치는 인자 미리보기는 그리지 않는다. */}
      {/* 좁은 폭에서는 줄을 바꿔 쌓는다 — 한 줄로 못 박아 두면 긴 버전 이름과 인자 미리보기가 창 밖으로 나간다. */}
      <div className="mt-0.5 flex flex-wrap items-center gap-1 px-0.5 text-[12px] text-gray-500">
        <span className="uppercase tracking-wider">{t('panel.agentConfig.modelVersion.label', { defaultValue: 'Version' })}:</span>{diffDot('modelVersion')}
        <select
          aria-label={t('panel.agentConfig.modelVersion.label', { defaultValue: 'Version' })}
          value={effectiveVersionValue}
          onChange={(e) => handleVersionChange(e.target.value)}
          className="min-w-0 max-w-full cursor-pointer rounded border border-gray-700/50 bg-gray-900/40 px-1 py-0 font-mono text-[12px] text-gray-300 outline-none hover:border-gray-600 focus:border-blue-500 pointer-coarse:py-1"
        >
          {VERSION_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.description}</option>
          ))}
        </select>
        {isCustomVersion && (
          <input
            aria-label={t('panel.agentConfig.modelVersion.label', { defaultValue: 'Version' })}
            type="text"
            value={modelVersion ?? ''}
            onChange={(e) => setModelVersion(e.target.value)}
            placeholder={`claude-${model}-X-Y`}
            className="min-w-0 grow basis-32 rounded border border-gray-700 bg-gray-900 px-1.5 py-0 font-mono text-[12px] text-gray-200 placeholder:text-gray-600 focus:border-blue-500 focus:outline-none"
          />
        )}
      </div>

      {/* §4 — Opus 1M 토글. 언체크하면 '200k' opt-out. */}
      {isOpusModel(model) && (
        <label className="mt-1 flex cursor-pointer items-center gap-2 rounded border border-gray-700/60 bg-gray-900/40 px-2.5 py-1.5 hover:border-gray-600">
          <input
            type="checkbox"
            checked={oneMillionEnabled}
            onChange={(e) => setContextWindow(e.target.checked ? undefined : '200k')}
            className="h-3.5 w-3.5 cursor-pointer accent-blue-500"
          />
          <span className="text-xs text-gray-300">
            {t('panel.agentConfig.contextWindow.oneMillion', { defaultValue: '1M context window' })}{diffDot('contextWindow')}
          </span>
        </label>
      )}

      {/* §4 (Fast 모드) — 같은 Opus 를 출력 속도만 빠르게. 지원하지 않는 모델에서는 CLI 가
          사유도 없이 조용히 무시하므로, 숨기지 않고 **비활성 + 이유**로 보여 준다. */}
      <label
        className={`mt-1 flex items-center gap-2 rounded border px-2.5 py-1.5 ${
          fastModeSupported
            ? 'cursor-pointer border-gray-700/60 bg-gray-900/40 hover:border-gray-600'
            : 'cursor-not-allowed border-gray-800/60 bg-gray-900/20'
        }`}
      >
        <input
          type="checkbox"
          checked={fastMode && fastModeSupported}
          disabled={!fastModeSupported}
          onChange={(e) => setFastMode(e.target.checked)}
          className="h-3.5 w-3.5 accent-blue-500 disabled:cursor-not-allowed"
        />
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`h-3.5 w-3.5 ${fastModeSupported ? 'text-sky-400' : 'text-gray-600'}`}
          aria-hidden="true"
        >
          <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
        </svg>
        <span className={`text-xs ${fastModeSupported ? 'text-gray-300' : 'text-gray-600'}`}>
          {t('panel.agentConfig.fastMode.label')}{diffDot('fastMode')}
          <span className="ml-1 text-gray-600">
            {fastModeSupported ? t('panel.agentConfig.fastMode.hint') : t('panel.agentConfig.fastMode.unsupported')}
          </span>
        </span>
        <InfoTip text={t('panel.agentConfig.fastMode.tip')} />
      </label>
    </div>
  ) : null;

  const effortField = (
    <div className="flex flex-col gap-1">
      <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.effort.label')}<InfoTip text={FIELD_TIPS.effort} />{diffDot('effort')}</label>
      <CustomSelect ariaLabel={t('panel.agentConfig.effort.label')} value={effortEnabled ? effort : 'default'} onChange={setEffort} options={EFFORT_OPTIONS} disabled={!effortEnabled} />
    </div>
  );

  // §4 (Thinking on/off) — 사고를 끌 수 없는 모델(Opus 5.5·Fable 5.x — API 가 사고 끄기를 400 으로 거부)이면 체크가
  //   켜진 채 잠긴다. 판정 모델은 핀한 버전 → 없으면 alias(레지스트리 latest). **저장값(`thinking`)은 건드리지 않는다** —
  //   꺼 둔 값은 그대로 남아 끌 수 있는 모델로 바꾸면 다시 먹는다(상태바 「확장 사고 꺼짐」 칸과 같은 판정 함수).
  const thinkingLocked = isThinkingAlwaysOnModel(modelVersion ?? model, modelRegistry);
  const thinkingShownOn = thinkingLocked || thinking;

  // 전체 보기의 격자 안에서는 `col-span-full` 로 한 줄을 다 쓰고, 카드(격자 밖)에서는 그 클래스가 아무 일도 하지 않는다.
  //   `col-span-2` 가 아닌 이유: 폰 폭에서 격자가 한 줄(`max-md:grid-cols-1`)로 접히면 2칸 걸침이
  //   보이지 않는 둘째 열을 새로 만들어 위 칸들이 반쪽 폭으로 줄어든다. `full` 은 몇 열이든 그 줄 전체다.
  const thinkingToggle = (
    <label className={`col-span-full flex items-center gap-2 rounded border border-gray-700/60 bg-gray-900/40 px-2.5 py-1.5 ${thinkingLocked ? 'cursor-not-allowed' : 'cursor-pointer hover:border-gray-600'}`}>
      <input
        type="checkbox"
        checked={thinkingShownOn}
        disabled={thinkingLocked}
        onChange={(e) => setThinking(e.target.checked)}
        className="h-3.5 w-3.5 accent-indigo-500 disabled:opacity-60"
      />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`h-3.5 w-3.5 ${thinkingShownOn ? 'text-indigo-400' : 'text-gray-600'}`}
        aria-hidden="true"
      >
        <path d="M9.5 20.5h5" />
        <path d="M10 17.5v-1.2a5.5 5.5 0 1 1 4 0v1.2" />
      </svg>
      <span className="text-xs text-gray-300">
        {t('panel.agentConfig.thinking.label')}{diffDot('thinking')}
        <span className="ml-1 text-gray-600">
          {thinkingLocked
            ? t('panel.agentConfig.thinking.alwaysOnHint')
            : thinking ? t('panel.agentConfig.thinking.hint') : t('panel.agentConfig.thinking.offHint')}
        </span>
      </span>
      <InfoTip text={t('panel.agentConfig.thinking.tip')} />
    </label>
  );

  const saveFailedNote = saveFailed
    ? <span role="alert" className="text-[12px] text-red-400">{t('common.requestFailed.notSaved', { reason: t(`common.requestFailed.${saveFailed}`) })}</span>
    : null;

  return { localModelBlock, codexModelBlock, claudeModelBlock, effortField, thinkingToggle, saveFailedNote };
}
