import { COMMANDS, COMMAND_IDS, commandDef, defaultBindingFor, placeholderDigits, type CommandId, type CommandScope } from '@vibisual/shared';

import { searchKey } from '../../utils/searchKey.js';
import { clientKeyPlatform } from '../../utils/platform.js';
import { bindingLabel } from '../Shortcuts/bindingLabel.js';
import { COMMAND_HINT_EN, COMMAND_LABEL_EN, SCOPE_DESC_EN, SCOPE_LABEL_EN, scopeDescKey, scopeLabelKey } from '../Shortcuts/commandLabels.js';
import type { PaletteEntry } from '../Palette/paletteModel.js';
import type { PaletteIconName } from './paletteIcons.js';

/** §5.4 #43 — 명령 찾기의 줄. 명령 줄은 등록부에서 전부 나온다: 새 명령을 등록하면 여기는 고칠 것이 없다. */

export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** 고르면 이 판을 다시 여는 일이라 목록에서 빼는 하나. */
export const PALETTE_SELF: CommandId = 'global.commandPalette';

export const PALETTE_GROUPS = ['command', 'window', 'project', 'agent', 'unavailable'] as const;
export type PaletteGroup = (typeof PALETTE_GROUPS)[number];

export interface PaletteLine extends PaletteEntry {
  readonly group: PaletteGroup;
  readonly icon: PaletteIconName;
  readonly name: string;
  readonly detail: string;
  /** 화면 표기를 끝낸 단축키. 해제됐으면 빈 문자열. */
  readonly keys: string;
  /** 숫자를 하나 더 골라야 하는 명령이면 고를 수 있는 숫자들. */
  readonly digits: readonly string[] | null;
  /** 지금 보고 있는 것(활성 프로젝트). */
  readonly current?: boolean | undefined;
}

export interface CommandLine extends PaletteLine { readonly command: CommandId }

export interface CommandLineContext {
  readonly t: Translate;
  /** 어느 언어를 쓰든 영문 이름으로도 찾는다. */
  readonly tEn: Translate;
  readonly runnable: ReadonlySet<CommandId>;
  readonly resolved: Readonly<Record<CommandId, string | null>>;
}

/** 못 쓰는 이유로 보일 범위. IDE 대화 화면 명령은 키를 창 밖에서도 받으려고 `global` 이지만, 있어야 하는 것은 IDE 창이다. */
export function reasonScope(id: CommandId): CommandScope {
  return id.startsWith('ide.') ? 'ide' : commandDef(id).scope;
}

function unavailableReason(id: CommandId, t: Translate): string {
  const scope = reasonScope(id);
  // "어디서나 작동합니다"는 이유가 못 된다 — 듣는 화면이 이 창에 없다는 뜻이다.
  return scope === 'global' ? t('common.palette.unavailableHere') : t(scopeDescKey(scope), { defaultValue: SCOPE_DESC_EN[scope] });
}

function hintOf(id: CommandId, t: Translate): string {
  const fallback = COMMAND_HINT_EN[id];
  return fallback ? t(commandDef(id).hintKey ?? `${COMMANDS[id].labelKey}Hint`, { defaultValue: fallback }) : '';
}

/** 등록된 명령 전부를 줄로(자기 자신만 뺀다). */
export function commandLines({ t, tEn, runnable, resolved }: CommandLineContext): CommandLine[] {
  return COMMAND_IDS.filter((id) => id !== PALETTE_SELF).map((id, order) => {
    const { scope, labelKey } = commandDef(id);
    const enabled = runnable.has(id);
    const name = t(labelKey, { defaultValue: COMMAND_LABEL_EN[id] });
    const nameEn = tEn(labelKey, { defaultValue: COMMAND_LABEL_EN[id] });
    const where = t(scopeLabelKey(scope), { defaultValue: SCOPE_LABEL_EN[scope] });
    const hint = hintOf(id, t);
    const keys = bindingLabel(resolved[id]);
    return {
      id: `cmd:${id}`, command: id, order, enabled, name, keys,
      group: enabled ? 'command' : 'unavailable',
      icon: 'command',
      detail: enabled ? hint || where : unavailableReason(id, t),
      digits: placeholderDigits(resolved[id] ?? defaultBindingFor(id, clientKeyPlatform())),
      nameKey: searchKey(`${name} ${nameEn}`),
      haystack: searchKey([name, nameEn, where, SCOPE_LABEL_EN[scope], hint, keys].join(' ')),
    };
  });
}

/** 창·프로젝트·에이전트 줄 하나(명령이 아니라 단축키가 없다). */
export function placeLine(p: { id: string; group: PaletteGroup; icon: PaletteIconName; order: number; name: string; nameEn?: string; detail: string; also?: string; current?: boolean }): PaletteLine {
  const nameEn = p.nameEn && p.nameEn !== p.name ? p.nameEn : '';
  return {
    id: p.id, group: p.group, icon: p.icon, order: p.order, enabled: true, name: p.name, detail: p.detail, keys: '', digits: null, current: p.current,
    nameKey: searchKey(`${p.name} ${nameEn}`),
    haystack: searchKey([p.name, nameEn, p.detail, p.also ?? ''].join(' ')),
  };
}

/** 이 줄 위에 세울 묶음. 검색 중이거나 앞줄과 같은 묶음이면 `null`. */
export function headingOf(rows: readonly { group: string; recent: boolean }[], i: number, searching: boolean): PaletteGroup | 'recent' | null {
  const row = rows[i];
  if (!row || searching) return null;
  const key = row.recent ? 'recent' : row.group as PaletteGroup;
  const prev = rows[i - 1];
  if (prev && (prev.recent ? 'recent' : prev.group) === key) return null;
  return key;
}
