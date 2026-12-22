/** §5.4 #14-2 (G) — 상단 탭 줄(프로젝트·iframe)의 키 판정. 화면을 모르는 순수 함수이고 배선은 `useTabBarKeys.ts`. */

export interface TabBarKeyPress {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

export type TabBarKeyAction =
  | { readonly kind: 'focus'; readonly key: string }
  | { readonly kind: 'open'; readonly key: string }
  | { readonly kind: 'move'; readonly order: string[] }
  /** 우리 키지만 옮길 곳이 없다 — 브라우저의 뒤로 가기(`Alt+←`)로 새지 않게 받아만 둔다. */
  | { readonly kind: 'hold' };

/** Tab 이 줄에 들어올 때 설 탭 — 초점이 있던 탭, 없으면 고른 탭, 그것도 없으면 첫 탭. */
export function rovingTabKey(keys: readonly string[], focusedKey: string | null, activeKey: string | null): string | null {
  if (focusedKey !== null && keys.includes(focusedKey)) return focusedKey;
  if (activeKey !== null && keys.includes(activeKey)) return activeKey;
  return keys[0] ?? null;
}

/** `at` 탭에서 누른 키가 하는 일. 우리 키가 아니면 `null`. 화살표는 초점만 옮긴다 — 지나가는 탭마다 프로젝트가 바뀌면 화면이 갈리기를 되풀이한다. */
export function resolveTabBarKey(press: TabBarKeyPress, keys: readonly string[], at: string): TabBarKeyAction | null {
  const index = keys.indexOf(at);
  if (index < 0 || press.ctrlKey || press.metaKey || press.shiftKey) return null;
  const step = press.key === 'ArrowRight' ? 1 : press.key === 'ArrowLeft' ? -1 : 0;

  if (press.altKey) {
    if (step === 0) return null;
    const to = index + step;
    if (to < 0 || to >= keys.length) return { kind: 'hold' };
    const order = [...keys];
    order.splice(index, 1);
    order.splice(to, 0, at);
    return { kind: 'move', order };
  }

  const last = keys.length - 1;
  const target = step !== 0 ? keys[(index + step + keys.length) % keys.length]
    : press.key === 'Home' ? keys[0]
      : press.key === 'End' ? keys[last]
        : undefined;
  if (target !== undefined) return { kind: 'focus', key: target };
  return press.key === 'Enter' || press.key === ' ' ? { kind: 'open', key: at } : null;
}

/** 줄에 선 탭 하나 — 프로젝트 전환 단축키가 보는 만큼. */
export interface TabBarStop {
  readonly key: string;
  readonly isProject: boolean;
}

/** 다음(`1`)·이전(`-1`) 프로젝트 탭. iframe 탭은 건너뛰되, 보고 있는 것이 iframe 탭이면 그 자리에서 센다. 갈 곳이 없으면 `null`. */
export function neighborProjectTab(stops: readonly TabBarStop[], activeKey: string | null, step: 1 | -1): string | null {
  const from = stops.findIndex((stop) => stop.key === activeKey);
  const start = from >= 0 ? from : step === 1 ? -1 : stops.length;
  for (let walked = 1; walked <= stops.length; walked += 1) {
    const stop = stops[(start + step * walked + stops.length * 2) % stops.length];
    if (stop?.isProject && stop.key !== activeKey) return stop.key;
  }
  return null;
}
