import { describe, expect, it } from 'vitest';
import { COMMANDS, defaultBindingFor, findKeymapConflicts, resolveKeymap, type PlatformName } from '@vibisual/shared';
import { canOpenCreateMenuByKey, centerMenuAnchor } from './canvasCreateMenu.js';

const inside = (...selectors: string[]): { closest: (s: string) => unknown } => ({
  closest: (s) => (selectors.some((one) => s.includes(one)) ? {} : null),
});
const FREE = { interior: false, covered: false, onboardingOpen: false, typing: false };

describe('버튼·단축키로 여는 만들기 메뉴', () => {
  it('캔버스 상자의 가운데에 서고, 만든 버블도 그 자리의 캔버스 좌표에 놓인다', () => {
    const anchor = centerMenuAnchor({ left: 100, top: 40, width: 800, height: 600 }, (p) => ({ x: p.x - 100, y: p.y * 2 }));
    expect(anchor).toEqual({ screenX: 500, screenY: 340, canvasX: 400, canvasY: 680, focusFirst: true });
  });

  it('캔버스에서 누른 키만 받는다 — 앱 창·캡처 창 안의 키는 그 창 것이다', () => {
    expect(canOpenCreateMenuByKey(inside(), FREE)).toBe(true);
    expect(canOpenCreateMenuByKey(null, FREE)).toBe(true);
    for (const owner of ['data-app-window', 'data-capture-window', 'data-capture-control']) {
      expect(canOpenCreateMenuByKey(inside(owner), FREE), owner).toBe(false);
    }
  });

  it('내부 뷰·덮인 캔버스·온보딩 창·글 쓰는 자리에서는 열지 않는다', () => {
    for (const key of ['interior', 'covered', 'onboardingOpen', 'typing'] as const) {
      expect(canOpenCreateMenuByKey(inside(), { ...FREE, [key]: true }), key).toBe(false);
    }
  });
});

describe('에이전트 만들기 단축키', () => {
  const platforms: PlatformName[] = ['win32', 'darwin', 'linux'];

  it('세 OS 에서 막히는 충돌이 없고, 다른 명령에 비워 둔 조합도 피한다', () => {
    expect(COMMANDS['canvas.createAgent'].scope).toBe('canvas');
    for (const platform of platforms) {
      expect(defaultBindingFor('canvas.createAgent', platform)).toBe('Ctrl+Shift+A');
      const mine = findKeymapConflicts(resolveKeymap({}, platform), platform)
        .filter((issue) => JSON.stringify(issue).includes('canvas.createAgent'));
      expect(mine, platform).toEqual([]);
    }
  });
});
