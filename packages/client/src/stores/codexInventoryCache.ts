import type { CodexSkillsInventory } from '@vibisual/shared';
import type { CodexPaneInventory } from './codexInventoryClient.js';

/** A full read may return after a newer skills-only refresh. */
export function mergeCodexPaneInventory(
  previous: CodexPaneInventory | undefined, incoming: CodexPaneInventory,
): CodexPaneInventory {
  if (!previous) return incoming;
  const previousTime = previous.skillsCheckedAt ?? previous.checkedAt;
  const incomingTime = incoming.skillsCheckedAt ?? incoming.checkedAt;
  const skills = incomingTime >= previousTime ? incoming : previous;
  const full = incoming.mcpServers ? incoming : previous.mcpServers ? previous : null;
  if (!full || full === skills) return full ?? skills;
  const errors = { ...full.errors };
  if (skills.errors?.skills) errors.skills = skills.errors.skills;
  else delete errors.skills;
  const { errors: _oldErrors, ...rest } = full;
  return {
    ...rest, skills: skills.skills, skillsCheckedAt: skills.skillsCheckedAt ?? skills.checkedAt,
    ...(Object.keys(errors).length ? { errors } : {}),
  };
}

/** Recent closed scopes are bounded; currently open panes retain their own inventory. */
export const CODEX_INVENTORY_RECENT_SCOPES = 32;

export function cacheCodexInventory<T extends CodexSkillsInventory>(
  previous: Record<string, T>,
  scope: string,
  inventory: T,
  pinned: ReadonlySet<string>,
): Record<string, T> {
  const next = { ...previous };
  // Object insertion order tracks publication recency without timestamps or another cache.
  delete next[scope];
  next[scope] = inventory;
  const recent = Object.keys(next).filter(key => !pinned.has(key));
  for (const key of recent.slice(0, Math.max(0, recent.length - CODEX_INVENTORY_RECENT_SCOPES))) delete next[key];
  return next;
}
