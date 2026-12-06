import { AVAILABLE_AGENT_MODELS, listModelFamilies, resolveAliasToLatest, type ModelRegistry } from '@vibisual/shared';
import type { TranslateFn } from '../../formatSince.js';

/**
 * Family choices track the registry. A version pin only belongs to the selected family.
 * Labels are the resolved model ID alone — "Latest" stays in the version control, where it separates alias tracking from a pin.
 */
export function claudeModelOptions(
  t: TranslateFn,
  registry: ModelRegistry | null | undefined,
  selected?: string,
  pinnedVersion?: string,
): { value: string; label: string; description: string }[] {
  const families = listModelFamilies(registry);
  const choices = families.map((value) => {
    const latest = resolveAliasToLatest(value, registry);
    const pin = value === selected ? pinnedVersion?.trim() : undefined;
    return {
      value,
      label: pin || latest || value,
      description: AVAILABLE_AGENT_MODELS.includes(value)
        ? t(`panel.agentConfig.model.${value}`)
        : t('panel.agentConfig.model.unknownFamily', { name: latest ?? value }),
    };
  });
  if (selected && !families.includes(selected)) {
    choices.unshift({ value: selected, label: pinnedVersion?.trim() || selected, description: '' });
  }
  return choices;
}
