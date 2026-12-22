import { useCallback, useMemo } from 'react';
import { supportsEffortSelection, supportsFastMode, resolveAliasToLatest, parseModelSemver } from '@vibisual/shared';
import { claudeModelOptions } from '../claudeModelOptions.js';
import { type SelectOption } from './agentConfigParts.js';
import type { Dispatch, SetStateAction } from 'react';
import type { ModelRegistry } from '@vibisual/shared';
import type { TFunction } from 'i18next';

interface ModelChoicesDeps {
  readonly model: string;
  readonly setModel: Dispatch<SetStateAction<string>>;
  readonly setEffort: Dispatch<SetStateAction<string>>;
  readonly setModelVersion: Dispatch<SetStateAction<string | undefined>>;
  readonly modelRegistry: ModelRegistry | null;
  readonly modelVersion: string | undefined;
  readonly t: TFunction<"translation", undefined>;
  readonly fallbackCustom: boolean;
  readonly fallbackModel: string;
  readonly setFallbackCustom: Dispatch<SetStateAction<boolean>>;
  readonly setFallbackModel: Dispatch<SetStateAction<string>>;
}

/** 모델 · 버전 · 예비 모델 고르기와, 고른 모델이 되는 일. */
export function useModelChoices({
  model, setModel, setEffort, setModelVersion, modelRegistry, modelVersion, t, fallbackCustom, fallbackModel,
  setFallbackCustom, setFallbackModel,
}: ModelChoicesDeps) {
  const handleModelChange = useCallback((v: string) => {
    if (v === model) return;
    setModel(v);
    // Effort 칸이 닫히는 모델로 갈 때만 되돌린다 — 네 패밀리 사이를 오가면 고른 값을 지킨다.
    if (!supportsEffortSelection(v)) setEffort('default');
    // §4 — 패밀리를 바꾸면 modelVersion 핀은 무효 → alias=latest.
    setModelVersion(undefined);
  }, [model, setEffort, setModel, setModelVersion]);

  // §4 — 현재 패밀리의 버전 옵션: 별칭 추종(해소된 ID 로 표시) + 직전 1개 + Custom(semver 내림차순). "최신" 낱말은 쓰지 않는다.
  const VERSION_OPTIONS = useMemo((): SelectOption[] => {
    // §4 — 화이트리스트 없음. 선택 패밀리의 레지스트리 entry 로 버전 목록을 만든다.
    const family = model || null;
    if (!family) return [];
    const fams = (modelRegistry?.entries ?? []).filter((e) => e.family === family);
    fams.sort((a, b) => {
      const [aMaj, aMin] = parseModelSemver(a.id);
      const [bMaj, bMin] = parseModelSemver(b.id);
      if (aMaj !== bMaj) return bMaj - aMaj;
      if (aMin !== bMin) return bMin - aMin;
      return b.id.localeCompare(a.id);
    });
    // 최신 + 직전 1개만 (사용자가 핀한 modelVersion 이 그 둘에 없으면 추가로 포함 — 표시 유지)
    const topTwo = fams.slice(0, 2).map((e) => e.id);
    const visible = new Set(topTwo);
    const latestId = resolveAliasToLatest(family, modelRegistry);
    // 별칭 항목이 이미 그 ID 로 적히므로 고정 후보에서 뺀다(같은 이름 두 줄 방지). 이미 고정한 값은 남긴다.
    if (latestId && modelVersion !== latestId) visible.delete(latestId);
    if (modelVersion && !visible.has(modelVersion)) visible.add(modelVersion);
    const opts: SelectOption[] = [{ value: '__latest__', description: latestId ?? family }];
    for (const e of fams) {
      if (!visible.has(e.id)) continue;
      opts.push({ value: e.id, description: e.id });
    }
    opts.push({ value: '__custom__', description: t('panel.agentConfig.modelVersion.custom', { defaultValue: 'Custom…' }) });
    return opts;
  }, [model, modelRegistry, modelVersion, t]);

  // 현재 modelVersion 이 옵션 리스트에 있는지 — 없으면 Custom 모드(사용자 직접 타이핑)
  const isCustomVersion = useMemo(() => {
    if (!modelVersion) return false;
    return !(modelRegistry?.entries ?? []).some((e) => e.id === modelVersion);
  }, [modelVersion, modelRegistry]);

  const effectiveVersionValue = modelVersion
    ? (isCustomVersion ? '__custom__' : modelVersion)
    : '__latest__';

  const handleVersionChange = useCallback((v: string) => {
    if (v === '__latest__') setModelVersion(undefined);
    else if (v === '__custom__') setModelVersion((prev) => prev ?? `claude-${model}-`);
    else setModelVersion(v);
  }, [model, setModelVersion]);

  const MODEL_OPTIONS = useMemo(() => claudeModelOptions(t, modelRegistry, model, modelVersion), [t, modelRegistry, model, modelVersion]);

  const FALLBACK_MODEL_OPTIONS: SelectOption[] = useMemo(() => ([
    {
      value: '',
      label: t('panel.agentConfig.fallbackModel.unsetLabel'),
      description: t('panel.agentConfig.fallbackModel.unset'),
    },
    ...claudeModelOptions(t, modelRegistry),
    {
      value: '__custom__',
      label: t('panel.agentConfig.fallbackModel.customLabel'),
      description: t('panel.agentConfig.fallbackModel.custom'),
    },
  ]), [t, modelRegistry]);
  const effectiveFallbackValue = fallbackCustom ? '__custom__' : fallbackModel.trim();
  const handleFallbackChange = useCallback((v: string) => {
    // '직접 입력'은 지금 값을 그대로 둔 채 입력칸만 연다 — 고른 순간 값이 지워지면 안 된다.
    if (v === '__custom__') { setFallbackCustom(true); return; }
    setFallbackCustom(false);
    setFallbackModel(v);
  }, [setFallbackCustom, setFallbackModel]);

  // §4 (Fast 모드) — Opus 계열에서만 실제로 켜진다. 판정 대상은 `--model` 로 나가는 값과 같아야
  //   하므로 풀ID 핀을 alias 보다 먼저 본다(서버 `wantsFastMode` 와 같은 규칙).
  const fastModeSupported = useMemo(
    () => supportsFastMode(modelVersion?.trim() || model),
    [model, modelVersion],
  );

  return {
    handleModelChange, VERSION_OPTIONS, isCustomVersion, effectiveVersionValue, handleVersionChange, MODEL_OPTIONS,
    FALLBACK_MODEL_OPTIONS, effectiveFallbackValue, handleFallbackChange, fastModeSupported,
  };
}
