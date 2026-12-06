import type { MemoClientHost, MemoContextMenuItem } from '../host.js';
import { IconBold, IconCopy, IconHeading, IconItalic, IconLink, IconPaperclip, IconPlus, IconStrike, IconTrash } from './icons.js';
import type { InsertId } from './insertMenu.js';
import type { MemoText } from './ui.js';
import { tintMenuItems } from './MemoTintPicker.js';
import type { TintPaint } from '../tints.js';

interface MenuActions {
  undo: (redo: boolean) => void;
  copy: (type: 'copy' | 'copy-plain' | 'cut' | 'copy-link') => void;
  paste: (plain: boolean) => void;
  selectAll: () => void;
  remove: () => void;
  wrap: (marker: string) => void;
  tint: (paint: TintPaint) => void;
  insert: (id: InsertId) => void;
  link: () => void;
  attach: () => void;
}
interface MenuFlags {
  locked: boolean; selected: boolean; copy: boolean; paste: boolean; link: boolean; canLink: boolean;
  allowInline: boolean; allowBlocks: boolean; atomic: boolean; undo: boolean; redo: boolean; canSelect: boolean;
}
const KEEP_OPEN = (): void => undefined;
const FORMATS = ['h1', 'h2', 'h3', 'bullet', 'number', 'todo', 'quote'] as const;
const INSERTS = ['table', 'code', 'divider', 'date', 'time'] as const;

export function memoBodyMenuItems(tr: MemoText, host: MemoClientHost, flags: MenuFlags, run: MenuActions): MemoContextMenuItem[] {
  const hint = (combo: string): { hint?: string } => host.shortcutLabel ? { hint: host.shortcutLabel(combo) } : {};
  const label = (id: string): string => tr(`contextMenu.${id}`);
  const insert = (id: InsertId): MemoContextMenuItem => ({ id, label: tr(`insert.${id}`), onClick: () => run.insert(id) });
  const copy: MemoContextMenuItem = { id: 'copy', label: label('copy'), icon: <IconCopy />, ...hint('Ctrl+C'), disabled: !flags.selected || !flags.copy, onClick: () => run.copy('copy') };
  const copyPlain: MemoContextMenuItem = { id: 'copy-plain', label: label('copyPlain'), disabled: !flags.selected || !flags.copy, onClick: () => run.copy('copy-plain') };
  const copyLink: MemoContextMenuItem[] = flags.link ? [
    { id: 'copy-link', label: label('copyLink'), icon: <IconLink />, disabled: !flags.copy, onClick: () => run.copy('copy-link') },
  ] : [];
  const all: MemoContextMenuItem = { id: 'select-all', label: label('selectAll'), ...hint('Ctrl+A'), separatorBefore: true, disabled: !flags.canSelect, onClick: run.selectAll };
  if (flags.locked) return [copy, copyPlain, ...copyLink, all];
  const format: MemoContextMenuItem[] = [
    { id: 'bold', label: tr('format.bold'), icon: <IconBold />, ...hint('Ctrl+B'), disabled: !flags.allowInline, onClick: () => run.wrap('**') },
    { id: 'italic', label: tr('format.italic'), icon: <IconItalic />, ...hint('Ctrl+I'), disabled: !flags.allowInline, onClick: () => run.wrap('*') },
    { id: 'strike', label: tr('format.strike'), icon: <IconStrike />, ...hint('Ctrl+Shift+X'), disabled: !flags.allowInline, onClick: () => run.wrap('~~') },
    ...FORMATS.map(id => ({ ...insert(id), disabled: !flags.allowBlocks, ...(id === 'h1' ? { separatorBefore: true } : {}) })),
  ];
  return [
    { id: 'undo', label: label('undo'), ...hint('Ctrl+Z'), disabled: !flags.undo, onClick: () => run.undo(false) },
    { id: 'redo', label: label('redo'), ...hint('Ctrl+Shift+Z'), disabled: !flags.redo, onClick: () => run.undo(true) },
    { id: 'cut', label: label('cut'), ...hint('Ctrl+X'), disabled: !flags.selected || !flags.copy, separatorBefore: true, onClick: () => run.copy('cut') },
    copy, copyPlain,
    { id: 'paste', label: label('paste'), ...hint('Ctrl+V'), disabled: !flags.paste, onClick: () => run.paste(false) },
    { id: 'paste-plain', label: label('pastePlain'), disabled: !flags.paste, onClick: () => run.paste(true) },
    all,
    { id: 'delete', label: label('delete'), icon: <IconTrash />, disabled: !flags.selected, onClick: run.remove },
    { id: 'format', label: label('format'), icon: <IconHeading />, children: format, disabled: !flags.allowInline && !flags.allowBlocks, separatorBefore: true, onClick: KEEP_OPEN },
    ...tintMenuItems(tr, !flags.allowInline || !flags.selected, run.tint, KEEP_OPEN),
    { id: 'insert', label: tr('insert.open'), icon: <IconPlus />, children: [
      ...INSERTS.map(id => ({ ...insert(id), disabled: flags.atomic || (!flags.allowBlocks && id !== 'date' && id !== 'time') })),
      { id: 'attach', label: tr('attach'), icon: <IconPaperclip />, separatorBefore: true, onClick: run.attach },
    ], onClick: KEEP_OPEN },
    { id: 'add-link', label: label('addLink'), icon: <IconLink />, disabled: !flags.canLink, onClick: run.link },
    ...copyLink,
  ];
}
