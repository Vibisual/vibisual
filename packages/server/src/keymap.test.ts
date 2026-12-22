import { describe, it, expect } from 'vitest';
import {
  COMMANDS,
  COMMAND_IDS,
  commandDef,
  parseBinding,
  formatBinding,
  normalizeBinding,
  expandBinding,
  matchesBinding,
  bindingFromEvent,
  keyTokenFromCode,
  scopeRelation,
  scopeChain,
  defaultKeymap,
  normalizeKeymapOverrides,
  resolveKeymap,
  inspectBinding,
  blocksAssignment,
  findKeymapConflicts,
  isCommandId,
  defaultBindingFor,
  bindingSpecificity,
  keyPressForBinding,
  placeholderDigits,
  type CommandId,
  type KeyEventLike,
} from '@vibisual/shared';

/**
 * 단축키 SSOT(`shared/src/keymap.ts`) 회귀 고정 — ① mac 에서 ⌘ 로 눌린다(`ctrlKey` 만 보면 mac 엔 그 단축키가 없다)
 * ② 형제 스코프는 충돌이 아니다(없으면 `Escape` 62곳이 전부 빨갛다) ③ 자판 배열과 무관하다(QWERTZ 에서도 같은 물리 키 = 같은 명령).
 * 플랫폼은 인자로 받아 Windows 개발기에서 세 OS 를 고정한다(멀티플랫폼 5축 — 단축키). shared 에 러너가 없어 server 에 둔다.
 */

/** 키 이벤트 흉내 — 진짜 `KeyboardEvent` 를 만들지 않고도 판정을 부를 수 있다. */
function ev(code: string, mods: Partial<Omit<KeyEventLike, 'code'>> = {}): KeyEventLike {
  return {
    code,
    ctrlKey: mods.ctrlKey ?? false,
    metaKey: mods.metaKey ?? false,
    shiftKey: mods.shiftKey ?? false,
    altKey: mods.altKey ?? false,
  };
}

describe('바인딩 파싱 · 표기', () => {
  it('모디파이어 순서가 달라도 같은 정규 표기로 접힌다', () => {
    expect(normalizeBinding('shift+ctrl+z')).toBe('Ctrl+Shift+Z');
    expect(normalizeBinding('Ctrl+Shift+Z')).toBe('Ctrl+Shift+Z');
    expect(normalizeBinding('CMD+SHIFT+Z')).toBe('Ctrl+Shift+Z');
  });

  it('`Control` 은 mod 로 접히지 않는다 — 뜻이 다른 키다', () => {
    const control = parseBinding('Control+Tab');
    expect(control).toEqual({ mod: false, control: true, alt: false, shift: false, key: 'Tab' });
    const mod = parseBinding('Ctrl+Tab');
    expect(mod).toEqual({ mod: true, control: false, alt: false, shift: false, key: 'Tab' });
    expect(formatBinding(control!)).toBe('Control+Tab');
  });

  it('끝에 붙은 `+` 는 키 자체다 — `Ctrl++` 를 쪼개지 않는다', () => {
    // NumpadAdd 토큰. 쪼개면 "모디파이어만 있고 키가 없는" 바인딩이 되어 통째로 버려진다.
    expect(parseBinding('Ctrl++')?.key).toBe('+');
  });

  it('모디파이어만 있으면 바인딩이 아니다', () => {
    expect(parseBinding('Ctrl')).toBeNull();
    expect(parseBinding('Ctrl+Shift')).toBeNull();
    expect(parseBinding('')).toBeNull();
    expect(parseBinding('  ')).toBeNull();
  });

  it('모르는 키 토큰은 버린다 — 지어내지 않는다', () => {
    expect(parseBinding('Ctrl+Frobnicate')).toBeNull();
    expect(normalizeBinding('Ctrl+F25')).toBeNull();
  });

  it('자리표는 실제 키들로 펼쳐진다', () => {
    expect(expandBinding('Alt+Digit')).toHaveLength(10);
    expect(expandBinding('Alt+Digit')).toContain('Alt+0');
    expect(expandBinding('Ctrl+Digit1To9')).toHaveLength(9);
    expect(expandBinding('Ctrl+Digit1To9')).not.toContain('Ctrl+0');
    expect(expandBinding('Ctrl+S')).toEqual(['Ctrl+S']);
  });
});

describe('키 이벤트 판정', () => {
  it('mod 는 세 OS 에서 각자의 키로 눌린다 — mac 은 ⌘', () => {
    // win/linux: Ctrl
    expect(matchesBinding(ev('KeyC', { ctrlKey: true }), 'Ctrl+C')).toBe(true);
    // mac: ⌘(metaKey). 이 줄이 깨지면 mac 사용자에게는 그 단축키가 아예 없는 것이다.
    expect(matchesBinding(ev('KeyC', { metaKey: true }), 'Ctrl+C')).toBe(true);
    // 아무 모디파이어도 없으면 아니다.
    expect(matchesBinding(ev('KeyC'), 'Ctrl+C')).toBe(false);
  });

  it('`Control` 자리는 mac 에서도 진짜 Control 이다', () => {
    expect(matchesBinding(ev('Tab', { ctrlKey: true }), 'Control+Tab')).toBe(true);
    // ⌘Tab 은 macOS 앱 전환이라 우리 것이 아니다.
    expect(matchesBinding(ev('Tab', { metaKey: true }), 'Control+Tab')).toBe(false);
    // ⌃⌘Tab 처럼 둘이 함께 눌린 것도 다른 손짓이다.
    expect(matchesBinding(ev('Tab', { ctrlKey: true, metaKey: true }), 'Control+Tab')).toBe(false);
  });

  it('모디파이어는 정확히 일치해야 한다 — 두 단축키가 한 손짓에 함께 발동하면 안 된다', () => {
    expect(matchesBinding(ev('KeyC', { ctrlKey: true, shiftKey: true }), 'Ctrl+C')).toBe(false);
    expect(matchesBinding(ev('KeyC', { ctrlKey: true, altKey: true }), 'Ctrl+C')).toBe(false);
    expect(matchesBinding(ev('KeyC', { ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+C')).toBe(true);
  });

  it('자판 배열과 무관하다 — 물리 키(`code`)로 판정한다', () => {
    // QWERTZ 에서 `KeyZ` 물리 위치는 그대로다(새겨진 글자만 다르다).
    expect(matchesBinding(ev('KeyZ', { ctrlKey: true }), 'Ctrl+Z')).toBe(true);
    // 숫자패드도 같은 숫자로 받는다.
    expect(matchesBinding(ev('Numpad3', { altKey: true }), 'Alt+Digit')).toBe(true);
    expect(matchesBinding(ev('Digit3', { altKey: true }), 'Alt+Digit')).toBe(true);
  });

  it('자리표 밖의 키는 받지 않는다', () => {
    expect(matchesBinding(ev('Digit0', { ctrlKey: true }), 'Ctrl+Digit1To9')).toBe(false);
    expect(matchesBinding(ev('Digit9', { ctrlKey: true }), 'Ctrl+Digit1To9')).toBe(true);
  });

  it('모디파이어 없는 바인딩은 Ctrl 이 눌린 상태를 가로채지 않는다', () => {
    expect(matchesBinding(ev('Digit3'), 'Digit')).toBe(true);
    expect(matchesBinding(ev('Digit3', { ctrlKey: true }), 'Digit')).toBe(false);
  });

  it('모르는 물리 키는 토큰이 없다', () => {
    expect(keyTokenFromCode('Unidentified')).toBeNull();
    expect(keyTokenFromCode('KeyA')).toBe('A');
    expect(keyTokenFromCode('F12')).toBe('F12');
    expect(keyTokenFromCode('ArrowLeft')).toBe('Left');
  });
});

describe('눌린 조합 잡기(캡처 모드)', () => {
  it('win/linux 의 Ctrl 은 mod 로 잡힌다', () => {
    expect(bindingFromEvent(ev('KeyS', { ctrlKey: true }), 'win32')).toBe('Ctrl+S');
    expect(bindingFromEvent(ev('KeyS', { ctrlKey: true }), 'linux')).toBe('Ctrl+S');
  });

  it('mac 은 ⌘ 가 mod, ⌃ 는 Control 로 갈린다', () => {
    expect(bindingFromEvent(ev('KeyS', { metaKey: true }), 'darwin')).toBe('Ctrl+S');
    expect(bindingFromEvent(ev('Tab', { ctrlKey: true }), 'darwin')).toBe('Control+Tab');
  });

  it('모디파이어만 눌렀으면 아직 조합이 아니다', () => {
    expect(bindingFromEvent(ev('ControlLeft', { ctrlKey: true }), 'win32')).toBeNull();
    expect(bindingFromEvent(ev('ShiftLeft', { shiftKey: true }), 'win32')).toBeNull();
  });
});

describe('스코프 트리', () => {
  it('조상 사슬은 global 에서 끝난다', () => {
    expect(scopeChain('editor')).toEqual(['editor', 'ide', 'global']);
    expect(scopeChain('global')).toEqual(['global']);
  });

  it('형제는 부딪히지 않는다 — 이 규칙이 오탐의 대부분을 없앤다', () => {
    expect(scopeRelation('editor', 'terminal')).toBe('none');
    expect(scopeRelation('canvas', 'ide')).toBe('none');
    expect(scopeRelation('canvas', 'dialog')).toBe('none');
  });

  it('조상-자손은 가림이다', () => {
    expect(scopeRelation('editor', 'ide')).toBe('ancestor');
    expect(scopeRelation('global', 'terminal')).toBe('ancestor');
    expect(scopeRelation('ide', 'ide')).toBe('same');
  });
});

describe('명령 표', () => {
  it('기본 바인딩은 전부 읽을 수 있는 모양이다', () => {
    for (const id of COMMAND_IDS) {
      // `as const satisfies` 라 리터럴 타입이다 — 빈 기본값(붙일 수 있는 빈 자리)도 허용하므로
      // 폭을 넓혀 받는다.
      const binding: string = COMMANDS[id].defaultBinding;
      if (binding.length === 0) continue;
      expect(normalizeBinding(binding), `${id} 의 기본 바인딩 '${binding}'`).toBe(binding);
    }
  });

  it('기본 키맵에는 충돌이 없다 — 세 OS 모두(그 OS 의 기본값으로)', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const resolved = resolveKeymap({}, platform);
      const conflicts = findKeymapConflicts(resolved, platform);
      expect(conflicts, `${platform} 기본 키맵 충돌`).toEqual([]);
    }
  });

  it('OS 별 기본값도 정규 표기다 — 못 읽는 값은 그 OS 에서 영영 안 눌린다', () => {
    for (const id of COMMAND_IDS) {
      for (const [os, binding] of Object.entries(commandDef(id).osBinding ?? {})) {
        expect(normalizeBinding(binding), `${id} 의 ${os} 기본값 '${binding}'`).toBe(binding);
      }
    }
  });

  it('모르는 식별자는 명령이 아니다', () => {
    expect(isCommandId('canvas.copy')).toBe(true);
    expect(isCommandId('nope.nope')).toBe(false);
  });
});

describe('사용자 덮어쓰기', () => {
  it('모르는 명령·못 읽는 바인딩은 버린다', () => {
    const out = normalizeKeymapOverrides({
      'canvas.copy': 'ctrl+shift+c',
      'nope.nope': 'Ctrl+X',
      'canvas.paste': 'Ctrl+Frobnicate',
      'ide.tabNext': 123,
    });
    expect(out).toEqual({ 'canvas.copy': 'Ctrl+Shift+C' });
  });

  it('기본값과 같은 값은 저장하지 않는다 — 기본값이 바뀌면 따라가야 한다', () => {
    const out = normalizeKeymapOverrides({ 'canvas.copy': 'ctrl+c' });
    expect(out).toEqual({});
  });

  it('`null` 은 해제다 — 키 삭제(기본값 복귀)와 다른 뜻이다', () => {
    expect(normalizeKeymapOverrides({ 'canvas.copy': null })).toEqual({ 'canvas.copy': null });
    expect(resolveKeymap({ 'canvas.copy': null })['canvas.copy']).toBeNull();
    expect(resolveKeymap({})['canvas.copy']).toBe(COMMANDS['canvas.copy'].defaultBinding);
  });

  it('배열·null 을 통째로 받아도 터지지 않는다', () => {
    expect(normalizeKeymapOverrides(null)).toEqual({});
    expect(normalizeKeymapOverrides(['Ctrl+C'])).toEqual({});
    expect(normalizeKeymapOverrides('Ctrl+C')).toEqual({});
  });

  it('기본 키맵은 표 전체를 덮는다', () => {
    expect(Object.keys(defaultKeymap()).sort()).toEqual([...COMMAND_IDS].sort());
  });
});

describe('충돌 판정', () => {
  const base = resolveKeymap({});

  it('같은 스코프의 같은 조합은 확정을 막는다', () => {
    const issues = inspectBinding('canvas.paste', 'Ctrl+C', base, 'win32');
    const conflict = issues.find((i) => i.kind === 'conflict');
    expect(conflict?.with).toEqual(['canvas.copy']);
    expect(blocksAssignment(issues)).toBe(true);
  });

  it('형제 스코프의 같은 조합은 통과한다', () => {
    // `ide.tabNext` 를 캔버스 복사와 같은 조합으로 줘도 스코프가 형제라 부딪히지 않는다.
    const issues = inspectBinding('ide.tabNext', 'Ctrl+C', base, 'win32');
    expect(issues.some((i) => i.kind === 'conflict')).toBe(false);
    expect(blocksAssignment(issues)).toBe(false);
  });

  it('조상을 가리면 경고만 하고 막지는 않는다', () => {
    const resolved = { ...base, 'global.shortcutOverlay': 'Ctrl+K' } as Record<CommandId, string | null>;
    const issues = inspectBinding('ide.tabNext', 'Ctrl+K', resolved, 'win32');
    expect(issues.find((i) => i.kind === 'shadow')?.with).toEqual(['global.shortcutOverlay']);
    expect(blocksAssignment(issues)).toBe(false);
  });

  it('OS 예약은 OS 마다 다르게 막는다', () => {
    // ⌘Q 는 mac 종료라 mac 에서만 막힌다.
    expect(blocksAssignment(inspectBinding('canvas.copy', 'Ctrl+Q', base, 'darwin'))).toBe(true);
    expect(blocksAssignment(inspectBinding('canvas.copy', 'Ctrl+Q', base, 'win32'))).toBe(false);
    // Alt+F4 는 win/linux 창 닫기.
    expect(blocksAssignment(inspectBinding('canvas.copy', 'Alt+F4', base, 'win32'))).toBe(true);
    expect(blocksAssignment(inspectBinding('canvas.copy', 'Alt+F4', base, 'linux'))).toBe(true);
    expect(blocksAssignment(inspectBinding('canvas.copy', 'Alt+F4', base, 'darwin'))).toBe(false);
  });

  it('자리표가 예약 조합을 삼켜도 잡힌다', () => {
    // mac 의 ⌘⇧3/4/5 는 화면 캡처다 — `Ctrl+Shift+Digit` 는 그 셋을 통째로 먹는다.
    const issues = inspectBinding('bookmark.assign', 'Ctrl+Shift+Digit', base, 'darwin');
    expect(issues.some((i) => i.kind === 'os-reserved')).toBe(true);
  });

  it('모디파이어 없는 조합은 타이핑 위험으로 알린다 — 막지는 않는다', () => {
    const issues = inspectBinding('bookmark.jump', 'Digit', base, 'win32');
    expect(issues.some((i) => i.kind === 'typing-risk')).toBe(true);
    expect(blocksAssignment(issues)).toBe(false);
  });

  it('해제된 명령은 아무와도 부딪히지 않는다', () => {
    const resolved = { ...base, 'canvas.copy': null } as Record<CommandId, string | null>;
    const issues = inspectBinding('canvas.paste', 'Ctrl+C', resolved, 'win32');
    expect(issues.some((i) => i.kind === 'conflict')).toBe(false);
  });

  it('자기 자신과는 부딪히지 않는다', () => {
    const issues = inspectBinding('canvas.copy', 'Ctrl+C', base, 'win32');
    expect(issues.some((i) => i.kind === 'conflict')).toBe(false);
  });
});

describe('스코프가 요구하는 성질 — 이걸 어기면 그 자리에서 아예 안 듣는다', () => {
  it('터미널·편집기 명령은 전부 typingSafe 다', () => {
    // 터미널(xterm 보조 textarea)과 코드 편집창은 **포커스가 있으면 항상 "타이핑 중"** 이다.
    //   그래서 `typingSafe` 가 아니면 디스패처가 걸러내 정작 그 자리에서 하나도 안 듣는다.
    const bad = COMMAND_IDS
      .filter((id) => COMMANDS[id].scope === 'terminal' || COMMANDS[id].scope === 'editor')
      .filter((id) => commandDef(id).typingSafe !== true);
    expect(bad, `타이핑 중에 죽는 명령: ${bad.join(', ')}`).toEqual([]);
  });

  it('창 배치(Ctrl+Alt) 는 typingSafe 가 아니다 — AltGr 자판의 입력을 가로챈다', () => {
    // 일부 유럽 자판에서 AltGr = Ctrl+Alt 다. 이 묶음이 입력칸에서도 살면 글자를 못 친다.
    const placement: CommandId[] = [
      'ide.dockLeft', 'ide.dockRight', 'ide.dockTop', 'ide.dockBottom',
      'ide.toggleMaximize', 'ide.undock', 'ide.nextWindow',
    ];
    for (const id of placement) {
      expect(commandDef(id).typingSafe, `${id} 가 타이핑 중에도 산다`).not.toBe(true);
      expect(commandDef(id).defaultBinding).toMatch(/^Ctrl\+Alt\+/);
    }
  });

  it('모든 명령이 파싱되는 기본 바인딩을 갖는다 — 못 읽는 값은 영영 안 눌린다', () => {
    const broken = COMMAND_IDS.filter((id) => normalizeBinding(COMMANDS[id].defaultBinding) === null);
    expect(broken, `기본 바인딩을 못 읽는 명령: ${broken.join(', ')}`).toEqual([]);
  });

  it('터미널의 Ctrl+C 는 캔버스 복사와 형제라 부딪히지 않는다', () => {
    // 같은 조합이라도 스코프가 형제면 충돌이 아니다 — 이 규칙이 없으면 판정이 무의미해진다.
    const resolved = defaultKeymap() as Record<CommandId, string | null>;
    const issues = inspectBinding('terminal.copyOrPass', 'Ctrl+C', resolved, 'win32');
    expect(issues.some((i) => i.kind === 'conflict')).toBe(false);
  });

  it('IDE 의 Ctrl+1~9 를 터미널이 같은 키로 가리면 shadow 로 알린다', () => {
    const resolved = defaultKeymap() as Record<CommandId, string | null>;
    const issues = inspectBinding('terminal.find', 'Ctrl+1', resolved, 'win32');
    expect(issues.some((i) => i.kind === 'shadow')).toBe(true);
    expect(blocksAssignment(issues)).toBe(false);
  });
});

describe('편집창 명령 — VS Code 와 같은 키, OS 마다 다른 기본값 (§5.5 #17-27 ⑲)', () => {
  it('win/linux 의 VS Code 기본 키를 그대로 쓴다', () => {
    const win = defaultKeymap('win32');
    expect(win['editor.find']).toBe('Ctrl+F');
    expect(win['editor.replace']).toBe('Ctrl+H');
    expect(win['editor.findNext']).toBe('F3');
    expect(win['editor.findPrev']).toBe('Shift+F3');
    expect(win['editor.goToLine']).toBe('Ctrl+G');
    expect(win['editor.moveLineUp']).toBe('Alt+Up');
    expect(win['editor.copyLineDown']).toBe('Alt+Shift+Down');
    expect(win['editor.deleteLine']).toBe('Ctrl+Shift+K');
    expect(win['editor.toggleLineComment']).toBe('Ctrl+/');
    expect(win['editor.toggleBlockComment']).toBe('Alt+Shift+A');
    expect(win['editor.indentLines']).toBe('Ctrl+]');
    expect(win['editor.outdentLines']).toBe('Ctrl+[');
    expect(win['editor.insertLineBelow']).toBe('Ctrl+Enter');
    expect(win['editor.selectLine']).toBe('Ctrl+L');
  });

  it('mac 은 ⌘H(앱 숨기기)를 피해 바꾸기가 ⌥⌘F, 줄 번호 이동은 ⌃G, 다음 찾기는 ⌘G', () => {
    const mac = defaultKeymap('darwin');
    expect(mac['editor.replace']).toBe('Ctrl+Alt+F');
    expect(mac['editor.goToLine']).toBe('Control+G');
    expect(mac['editor.findNext']).toBe('Ctrl+G');
    expect(mac['editor.findPrev']).toBe('Ctrl+Shift+G');
    expect(mac['editor.toggleMatchCase']).toBe('Ctrl+Alt+C');
    // 바꾸지 않은 칸은 공통 기본값 그대로다.
    expect(mac['editor.find']).toBe('Ctrl+F');
    // ⌘H 를 기본값으로 두면 OS 가 먼저 먹어 그 키가 우리에게 오지 않는다.
    expect(Object.values(mac)).not.toContain('Ctrl+H');
  });

  it('linux 는 줄 복사·블록 주석이 VS Code linux 키다', () => {
    expect(defaultBindingFor('editor.copyLineUp', 'linux')).toBe('Ctrl+Alt+Shift+Up');
    expect(defaultBindingFor('editor.copyLineDown', 'linux')).toBe('Ctrl+Alt+Shift+Down');
    expect(defaultBindingFor('editor.toggleBlockComment', 'linux')).toBe('Ctrl+Shift+A');
    expect(defaultBindingFor('editor.replace', 'linux')).toBe('Ctrl+H');
  });

  it('OS 를 모르면(생략·다른 값) 공통 기본값이다', () => {
    expect(defaultBindingFor('editor.replace')).toBe('Ctrl+H');
    expect(defaultBindingFor('editor.replace', 'freebsd')).toBe('Ctrl+H');
    expect(resolveKeymap({})['editor.goToLine']).toBe('Ctrl+G');
  });

  it('덮어쓰기 정규화는 그 OS 의 기본값과 같은 값을 지운다', () => {
    // mac 에서 ⌥⌘F 로 "바꾼" 것은 mac 기본값으로 되돌린 것과 같다 — 남겨 두면 기본값을 고쳐도 옛 값에 묶인다.
    expect(normalizeKeymapOverrides({ 'editor.replace': 'Ctrl+Alt+F' }, 'darwin')).toEqual({});
    expect(normalizeKeymapOverrides({ 'editor.replace': 'Ctrl+Alt+F' }, 'win32')).toEqual({ 'editor.replace': 'Ctrl+Alt+F' });
    expect(resolveKeymap({}, 'darwin')['editor.replace']).toBe('Ctrl+Alt+F');
    expect(resolveKeymap({ 'editor.replace': null }, 'darwin')['editor.replace']).toBeNull();
  });

  it('mac 의 ⌃G 는 ⌘G 자리(Ctrl+G)에도 맞으므로 진짜 Control 바인딩이 먼저다', () => {
    const controlG = ev('KeyG', { ctrlKey: true });
    const cmdG = ev('KeyG', { metaKey: true });
    // 판정은 ctrlKey || metaKey(5축)라 ⌃G 는 둘 다에 맞는다 — 그래서 디스패처가 좁은 쪽을 먼저 본다.
    expect(matchesBinding(controlG, 'Ctrl+G')).toBe(true);
    expect(matchesBinding(controlG, 'Control+G')).toBe(true);
    expect(bindingSpecificity('Control+G')).toBeGreaterThan(bindingSpecificity('Ctrl+G'));
    // ⌘G 는 진짜 Control 자리에 맞지 않는다 — 다음 찾기만 그 손짓의 주인이다.
    expect(matchesBinding(cmdG, 'Control+G')).toBe(false);
    expect(matchesBinding(cmdG, 'Ctrl+G')).toBe(true);
  });

  it('줄 주석(Ctrl+/)은 전역 단축키 목록을 편집창 안에서만 가린다 — 충돌이 아니라 shadow', () => {
    const resolved = resolveKeymap({}, 'win32');
    const issues = inspectBinding('editor.toggleLineComment', 'Ctrl+/', resolved, 'win32');
    expect(issues.some((i) => i.kind === 'shadow' && i.with.includes('global.shortcutOverlay'))).toBe(true);
    expect(blocksAssignment(issues)).toBe(false);
  });

  it('편집창 명령은 AltGr(= Ctrl+Alt) 로 글자를 치는 win/linux 자판에서 글자 키를 가로채지 않는다', () => {
    // typingSafe 인 편집창 명령에 Ctrl+Alt+<글자> 를 주면 독일어 자판의 @·{·[ 입력이 명령이 된다.
    for (const platform of ['win32', 'linux'] as const) {
      for (const id of COMMAND_IDS.filter((c) => COMMANDS[c].scope === 'editor')) {
        const parsed = parseBinding(defaultBindingFor(id, platform));
        if (!parsed || !(parsed.mod && parsed.alt)) continue;
        expect(/^[A-Z0-9]$|^[[\]\/;',.`=-]$/.test(parsed.key), `${platform} ${id} 가 AltGr 글자 자리를 쓴다`).toBe(false);
      }
    }
  });
});

describe('이름으로 부르기 — 바인딩을 누른 것과 같은 키를 만든다 (§5.4 #43 (D))', () => {
  it('등록된 명령 전부가 세 OS 에서 제 바인딩에 맞는 키가 된다', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      for (const id of COMMAND_IDS) {
        const binding = defaultBindingFor(id, platform);
        const digits = placeholderDigits(binding);
        const press = keyPressForBinding(binding, platform, digits?.[0]);
        expect(press, `${platform} ${id}`).not.toBeNull();
        expect(matchesBinding(press as KeyEventLike, binding), `${platform} ${id}`).toBe(true);
      }
    }
  });

  it('mod 는 mac 에서 ⌘, 그 밖에서는 Ctrl 로 눌린다', () => {
    expect(keyPressForBinding('Ctrl+Shift+P', 'darwin')).toEqual({ code: 'KeyP', metaKey: true, ctrlKey: false, shiftKey: true, altKey: false });
    expect(keyPressForBinding('Ctrl+Shift+P', 'win32')).toEqual({ code: 'KeyP', metaKey: false, ctrlKey: true, shiftKey: true, altKey: false });
    expect(keyPressForBinding('Control+Tab', 'darwin')).toMatchObject({ code: 'Tab', ctrlKey: true, metaKey: false });
  });

  it('자리표는 숫자를 고르지 않았거나 받지 않는 숫자면 만들지 않는다', () => {
    expect(keyPressForBinding('Ctrl+Digit1To5', 'win32')).toBeNull();
    expect(keyPressForBinding('Ctrl+Digit1To5', 'win32', '6')).toBeNull();
    expect(keyPressForBinding('Ctrl+Digit1To5', 'win32', '5')).toMatchObject({ code: 'Digit5' });
    expect(placeholderDigits('Ctrl+F')).toBeNull();
    expect(placeholderDigits('Digit1To5')).toEqual(['1', '2', '3', '4', '5']);
  });
});

describe('표로 옮긴 단축키 (§5.4 #43 (H))', () => {
  it('받아쓰기는 세 OS 의 키로 켜지고 다른 조합에는 열리지 않는다', () => {
    const voice = defaultBindingFor('ide.voiceToggle', 'win32');
    expect(matchesBinding(ev('KeyM', { ctrlKey: true, shiftKey: true }), voice)).toBe(true);
    expect(matchesBinding(ev('KeyM', { metaKey: true, shiftKey: true }), voice)).toBe(true);
    expect(matchesBinding(ev('KeyM', { ctrlKey: true }), voice)).toBe(false);
    expect(matchesBinding(ev('KeyM', { ctrlKey: true, shiftKey: true, altKey: true }), voice)).toBe(false);
    expect(matchesBinding(ev('KeyM', { shiftKey: true }), voice)).toBe(false);
  });

  it('확대는 숫자패드 + 로도, 축소·원래 크기는 숫자패드 - 와 0 으로도 눌린다', () => {
    expect(matchesBinding(ev('NumpadAdd', { ctrlKey: true }), 'Ctrl+=')).toBe(true);
    expect(matchesBinding(ev('NumpadSubtract', { ctrlKey: true }), 'Ctrl+-')).toBe(true);
    expect(matchesBinding(ev('Numpad0', { ctrlKey: true }), 'Ctrl+0')).toBe(true);
    // 거꾸로는 아니다 — `+` 를 배정한 자리를 `=` 키가 대신하지 않는다.
    expect(matchesBinding(ev('Equal', { ctrlKey: true }), 'Ctrl++')).toBe(false);
  });

  it('지휘통제실의 범위는 캔버스·IDE 와 형제라 같은 키(C)를 나눠 쓴다', () => {
    expect(scopeChain('board')).toEqual(['board', 'global']);
    expect(scopeRelation('board', 'canvas')).toBe('none');
    expect(scopeRelation('board', 'ide')).toBe('none');
    expect(defaultBindingFor('board.reply', 'win32')).toBe(defaultBindingFor('canvas.createCommentBox', 'win32'));
  });

  it('명령 찾기는 글을 쓰는 중에도 열리고 세 OS 의 어떤 기본 키와도 겹치지 않는다', () => {
    expect(commandDef('global.commandPalette').typingSafe).toBe(true);
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const resolved = resolveKeymap({}, platform);
      expect(inspectBinding('global.commandPalette', resolved['global.commandPalette'] as string, resolved, platform)).toEqual([]);
    }
  });

  it('이전·다음 프로젝트는 글을 쓰는 중에도 듣고, 세 OS 의 기본 키가 다른 기본 키·OS 가 가져간 키와 겹치지 않는다', () => {
    for (const id of ['global.projectNext', 'global.projectPrev'] as const) {
      expect(commandDef(id).typingSafe).toBe(true);
      for (const platform of ['win32', 'darwin', 'linux'] as const) {
        const resolved = resolveKeymap({}, platform);
        expect(inspectBinding(id, resolved[id] as string, resolved, platform)).toEqual([]);
      }
    }
    expect(matchesBinding(ev('PageDown', { ctrlKey: true, shiftKey: true }), defaultBindingFor('global.projectNext', 'win32'))).toBe(true);
    expect(matchesBinding(ev('PageUp', { ctrlKey: true, shiftKey: true }), defaultBindingFor('global.projectPrev', 'linux'))).toBe(true);
    expect(matchesBinding(ev('BracketRight', { metaKey: true, shiftKey: true }), defaultBindingFor('global.projectNext', 'darwin'))).toBe(true);
    // 세션 탭 전환(Shift 없는 같은 키)과는 서로 눌리지 않는다.
    expect(matchesBinding(ev('PageDown', { ctrlKey: true }), defaultBindingFor('global.projectNext', 'win32'))).toBe(false);
    expect(matchesBinding(ev('PageDown', { ctrlKey: true, shiftKey: true }), defaultBindingFor('ide.tabNextAlt', 'win32'))).toBe(false);
  });
});
