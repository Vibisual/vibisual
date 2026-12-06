import { create } from 'zustand';

const NO_TABS: ReadonlySet<number> = new Set();

interface RetainedPreviews {
  tabs: ReadonlyMap<string, ReadonlySet<number>>;
  panes: ReadonlySet<string>;
}

const usePreviews = create<RetainedPreviews>(() => ({ tabs: new Map(), panes: new Set() }));

export function setPreviewRetained(pane: string, tab: number, enabled: boolean): void {
  usePreviews.setState((previous) => {
    const before = previous.tabs.get(pane) ?? NO_TABS;
    if (before.has(tab) === enabled) return previous;
    const after = new Set(before);
    if (enabled) after.add(tab);
    else after.delete(tab);
    const tabs = new Map(previous.tabs);
    if (after.size) tabs.set(pane, after);
    else tabs.delete(pane);
    const panes = tabs.size === previous.tabs.size ? previous.panes : new Set(tabs.keys());
    return { tabs, panes };
  });
}

export function useRetainedPreviewPanes(): ReadonlySet<string> {
  return usePreviews((s) => s.panes);
}

export function useRetainedPreviewTabs(pane: string): ReadonlySet<number> {
  return usePreviews((s) => s.tabs.get(pane) ?? NO_TABS);
}
