import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import {
  PREVIEW_CONTROL_PATH,
  PREVIEW_CONTROL_PRESENCE_TTL_MS,
  PREVIEW_CONTROL_REQUEST,
  PREVIEW_CONTROL_RESULT,
  buildPreviewControlRule,
  buildPreviewPresenceTurnLine,
  describePreviewTargets,
  injectWorkspaceSiteAgents,
  normalizePreviewControlInput,
  normalizePreviewPresence,
  previewTargetsForRoot,
  workspaceSiteControlScript,
  previewControlBootstrap,
  previewControlExecScript,
  type PreviewControlRequest,
  type PreviewPresenceClient,
  type WSMessage,
} from '@vibisual/shared';

import { PreviewControlBroker } from './previewControlBroker.js';
import { buildPreviewInjectionTail } from './previewPicker.js';

/** §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작. 순수 조각 + 중계 + 주입 조각을 실제로 실행해 본다(문자열 대조만으론 "안 도는 코드"를 못 잡는다). */

describe('normalizePreviewControlInput', () => {
  it('알려진 동작만 받고, 모르는 동작은 고칠 방법을 적어 거절한다', () => {
    expect(normalizePreviewControlInput({ action: 'snapshot' })).toEqual({ ok: true, action: 'snapshot', args: {} });
    const bad = normalizePreviewControlInput({ action: 'drag' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).toContain('snapshot');
  });

  it('click·type 은 ref 가 있어야 하고, 문자열 숫자도 받는다', () => {
    expect(normalizePreviewControlInput({ action: 'click' }).ok).toBe(false);
    expect(normalizePreviewControlInput({ action: 'click', ref: '3' })).toEqual({ ok: true, action: 'click', args: { ref: 3 } });
    expect(normalizePreviewControlInput({ action: 'click', ref: -1 }).ok).toBe(false);
  });

  it('type 은 text 와 선택 칸(clear·submit)만 남긴다', () => {
    expect(normalizePreviewControlInput({ action: 'type', ref: 1, text: 'hi', clear: true, submit: 'yes' }))
      .toEqual({ ok: true, action: 'type', args: { ref: 1, text: 'hi', clear: true } });
    expect(normalizePreviewControlInput({ action: 'type', ref: 1 }).ok).toBe(false);
  });

  it('press 는 정해진 키만, Space 는 공백으로', () => {
    expect(normalizePreviewControlInput({ action: 'press', key: 'Enter' })).toEqual({ ok: true, action: 'press', args: { key: 'Enter' } });
    expect(normalizePreviewControlInput({ action: 'press', key: 'Space' })).toEqual({ ok: true, action: 'press', args: { key: ' ' } });
    expect(normalizePreviewControlInput({ action: 'press', key: 'Meta+R' }).ok).toBe(false);
  });

  it('scroll 은 ref 가 있으면 dy 를 버리고, dy 는 범위 안으로 자른다', () => {
    expect(normalizePreviewControlInput({ action: 'scroll', ref: 2, dy: 50 })).toEqual({ ok: true, action: 'scroll', args: { ref: 2 } });
    expect(normalizePreviewControlInput({ action: 'scroll', dy: 1e9 })).toEqual({ ok: true, action: 'scroll', args: { dy: 100_000 } });
  });
});

describe('판 신고 · 판 고르기', () => {
  it('모양이 틀린 판은 버리고, page 가 없으면 연 파일로 채운다', () => {
    expect(normalizePreviewPresence([
      { previewId: 'p1', root: '/r', relPath: 'a.html', activeAt: 5 },
      { previewId: '', root: '/r', relPath: 'b.html' },
      'junk',
    ])).toEqual([{ previewId: 'p1', root: '/r', relPath: 'a.html', page: 'a.html', allowed: true, activeAt: 5 }]);
    expect(normalizePreviewPresence('nope')).toEqual([]);
  });

  const clients = (now: number): PreviewPresenceClient[] => [
    { clientId: 'A', receivedAt: now, previews: [{ previewId: 'p1', root: 'C:\\Proj', relPath: 'a.html', page: 'a.html', allowed: true, activeAt: 10 }] },
    { clientId: 'B', receivedAt: now, previews: [{ previewId: 'p2', root: 'c:/proj', relPath: 'b.html', page: 'b.html', allowed: false, activeAt: 20 }] },
    { clientId: 'C', receivedAt: now - PREVIEW_CONTROL_PRESENCE_TTL_MS - 1, previews: [{ previewId: 'p3', root: 'C:\\Proj', relPath: 'c.html', page: 'c.html', allowed: true, activeAt: 99 }] },
  ];

  it('Windows 는 대소문자·구분자를 가리지 않고 최근 판부터 — 수명이 지난 창은 빠진다', () => {
    const got = previewTargetsForRoot(clients(1000_000), 'c:\\proj', 'win32', 1000_000);
    expect(got.map((t) => t.previewId)).toEqual(['p2', 'p1']);
    expect(got[0]?.clientId).toBe('B');
  });

  it('Linux·macOS 경로는 대소문자를 가린다', () => {
    const now = 1000_000;
    const list: PreviewPresenceClient[] = [
      { clientId: 'A', receivedAt: now, previews: [{ previewId: 'p1', root: '/srv/u/Proj', relPath: 'a.html', page: 'a.html', allowed: true, activeAt: 1 }] },
    ];
    expect(previewTargetsForRoot(list, '/srv/u/proj', 'linux', now)).toEqual([]);
    expect(previewTargetsForRoot(list, '/srv/u/Proj', 'linux', now)).toHaveLength(1);
    expect(previewTargetsForRoot(list, '/srv/u/Proj', 'darwin', now)).toHaveLength(1);
  });

  it('턴 앞 한 줄은 켠 판이 있을 때만, 고르는 표시는 켠 판에', () => {
    expect(buildPreviewPresenceTurnLine([])).toBe('');
    const targets = previewTargetsForRoot(clients(1000_000), 'C:\\Proj', 'win32', 1000_000);
    const line = buildPreviewPresenceTurnLine(targets.filter((t) => t.allowed));
    expect(line).toContain('# 열린 웹 페이지');
    expect(line).not.toContain('b.html');
    const rows = describePreviewTargets(targets).split('\n');
    expect(rows[0]).toContain('AI control is OFF');
    expect(rows[0]).not.toContain('← target');
    expect(rows[1]).toContain('← target');
  });
});

describe('buildPreviewControlRule', () => {
  it('창구·id 를 싣고 토큰 값은 싣지 않는다(env 이름만)', () => {
    const rule = buildPreviewControlRule('agent-1', 'sub-1');
    expect(rule).toContain(PREVIEW_CONTROL_PATH);
    expect(rule).toContain('"subAgentId":"sub-1"');
    expect(rule).toContain('${VIBISUAL_TOKEN:-$VIBISUAL_HOOK_AUTH}');
    expect(rule).toContain('# 열린 웹 페이지');
    expect(rule).toContain('대화에 한 번만');
  });

  it('PowerShell 갈래도 같은 창구를 부른다', () => {
    const rule = buildPreviewControlRule('agent-1', 'sub-1', 'powershell');
    expect(rule).toContain('```powershell');
    expect(rule).toContain(PREVIEW_CONTROL_PATH);
  });

  it('같은 입력이면 같은 글 — 시스템 프롬프트 캐시 접두가 깨지지 않게', () => {
    expect(buildPreviewControlRule('a', 's')).toBe(buildPreviewControlRule('a', 's'));
  });
});

/** 배선 — 조립은 `runServer` 안이라 직접 못 부른다. 줄 모양으로 본다(아래 정규식에 걸리는 대입문은 한 줄로 유지). */
describe('발송 배선 — 기본 0토큰 · 규칙은 대화에 한 번', () => {
  const source = fs.readFileSync(new URL('../index.ts', import.meta.url), 'utf8');

  it('규칙은 시스템 프롬프트에 싣지 않는다(켜고 끌 때마다 캐시 접두가 깨지지 않게)', () => {
    const line = /const systemRulesBlock =[^\n]*/.exec(source)?.[0] ?? '';
    expect(line).not.toBe('');
    expect(line).not.toMatch(/preview/i);
  });

  it('켠 판만 고르고, 이어지는 턴은 이미 실은 규칙을 뺀다', () => {
    expect(source).toMatch(/previewControlBroker\.targets\(projectRoot, HOST_PLATFORM\)\.filter\(\(t\) => t\.allowed\)/);
    expect(source).toMatch(/const previewPresenceLive = \(previewRuleRepeat \? '' : previewRule\) \+ previewPresence;/);
    expect(source).toMatch(/const livePreamble =[^\n]*previewPresenceLive/);
    expect(source).toMatch(/previewRuleSent\.commit\(next\.subAgentId, previewRule, next\.id\)/);
  });
});

describe('PreviewControlBroker', () => {
  const presence = [{ previewId: 'p1', root: '/r', relPath: 'a.html', page: 'a.html', allowed: true, activeAt: 1 }];

  it('요청을 그 창에 밀고, 화면의 답으로 끝난다', async () => {
    const sent: WSMessage[] = [];
    const broker = new PreviewControlBroker((m) => sent.push(m), () => 1000);
    broker.setPresence('A', presence);
    expect(broker.targets('/r', 'linux')).toHaveLength(1);
    const pending = broker.request({ clientId: 'A', previewId: 'p1', action: 'snapshot', args: {}, agentId: 'ag' });
    expect(sent[0]?.type).toBe('preview_control_request');
    const req = sent[0]?.payload as PreviewControlRequest;
    expect(req.clientId).toBe('A');
    expect(broker.resolve({ requestId: req.requestId, ok: true, text: 'title: x' })).toBe(true);
    await expect(pending).resolves.toEqual({ requestId: req.requestId, ok: true, text: 'title: x' });
    expect(broker.resolve({ requestId: req.requestId, ok: true, text: 'again' })).toBe(false);
  });

  it('답이 없으면 시간 초과로 끝난다', async () => {
    vi.useFakeTimers();
    try {
      const broker = new PreviewControlBroker(() => {}, () => 1000, 50);
      const pending = broker.request({ clientId: 'A', previewId: 'p1', action: 'click', args: { ref: 0 }, agentId: 'ag' });
      vi.advanceTimersByTime(60);
      const out = await pending;
      expect(out.ok).toBe(false);
      expect(out.error).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it('빈 신고는 그 창을 지운다', () => {
    const broker = new PreviewControlBroker(() => {}, () => 1000);
    broker.setPresence('A', presence);
    broker.setPresence('A', []);
    expect(broker.targets('/r', 'linux')).toEqual([]);
  });
});

describe('웹 탭 조작 조각 — ⑱ (j) ⑤', () => {
  it('프록시 HTML 꼬리에도 조작 조각이 들어간다(로컬 주소 웹 탭)', () => {
    expect(buildPreviewInjectionTail('/iframe-proxy/localhost:3000', 'localhost:3000')).toContain(workspaceSiteControlScript());
  });

  it('웹뷰 실행 문자열은 조각을 세우고 그 요청으로 부른다', () => {
    const code = previewControlExecScript({ action: 'click', args: { ref: 3 } });
    expect(code.startsWith(previewControlBootstrap())).toBe(true);
    expect(code).toContain('__vibisualControlRun');
    expect(code).toContain('{"action":"click","args":{"ref":3}}');
  });
});

describe('injectWorkspaceSiteAgents — 조작 조각', () => {
  it('조작 조각이 맨 앞(<head> 바로 뒤)에 선다 — 페이지 스크립트보다 먼저 콘솔을 받아 두려고', () => {
    const out = injectWorkspaceSiteAgents('<html><head><title>t</title></head><body></body></html>');
    expect(out.indexOf(workspaceSiteControlScript())).toBe('<html><head>'.length);
    expect(out).toContain(PREVIEW_CONTROL_REQUEST);
  });
});

// ─── 주입 조각을 실제로 실행한다 — 최소 가짜 문서 ───

interface FakeEl {
  nodeType: 1;
  tagName: string;
  attrs: Record<string, string>;
  children: FakeEl[];
  text: string;
  parentElement: FakeEl | null;
  isConnected: boolean;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  isContentEditable: boolean;
  events: string[];
  focused: boolean;
}

function el(tag: string, attrs: Record<string, string> = {}, text = '', children: FakeEl[] = []): FakeEl {
  const e: FakeEl = {
    nodeType: 1, tagName: tag.toUpperCase(), attrs, children, text, parentElement: null, isConnected: true,
    isContentEditable: false, events: [], focused: false,
  };
  for (const c of children) c.parentElement = e;
  if (tag === 'input' || tag === 'textarea') e.value = '';
  return e;
}

function runControl(body: FakeEl): {
  ask: (action: string, args?: Record<string, unknown>, fromParent?: boolean) => Record<string, unknown> | null;
  log: (msg: string) => void;
  win: Record<string, unknown>;
} {
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const parent = { posted: [] as unknown[], postMessage(m: unknown) { this.posted.push(m); } };
  const activeRef: { el: FakeEl | null } = { el: null };
  const wrap = (e: FakeEl): unknown => {
    const node: Record<string, unknown> = {
      nodeType: 1,
      tagName: e.tagName,
      get isConnected() { return e.isConnected; },
      get isContentEditable() { return e.isContentEditable; },
      get parentElement() { return e.parentElement ? wrapCached(e.parentElement) : null; },
      get firstElementChild() { return e.children[0] ? wrapCached(e.children[0]) : null; },
      get firstChild() { return e.text ? { nodeType: 3, nodeValue: e.text, nextSibling: null } : null; },
      get innerText() { return e.text; },
      get textContent() { return e.text; },
      get value() { return e.value; },
      set value(v: string | undefined) { e.value = v; },
      get checked() { return e.checked; },
      get disabled() { return e.disabled; },
      get form() { return null; },
      getAttribute: (n: string) => (n in e.attrs ? e.attrs[n] : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10 }),
      dispatchEvent: (ev: { type: string }) => { e.events.push(ev.type); return true; },
      click: () => { e.events.push('click'); },
      focus: () => { e.focused = true; activeRef.el = e; },
      scrollIntoView: () => {},
      __el: e,
    };
    Object.defineProperty(node, 'nextElementSibling', {
      get() {
        const sibs = e.parentElement?.children ?? [];
        const i = sibs.indexOf(e);
        const n = sibs[i + 1];
        return n ? wrapCached(n) : null;
      },
    });
    return node;
  };
  const cache = new Map<FakeEl, unknown>();
  const wrapCached = (e: FakeEl): unknown => {
    let w = cache.get(e);
    if (!w) { w = wrap(e); cache.set(e, w); }
    return w;
  };
  const document = {
    get body() { return wrapCached(body); },
    title: 'Demo',
    documentElement: { scrollHeight: 100, appendChild: () => {} },
    get activeElement() { return activeRef.el ? wrapCached(activeRef.el) : null; },
    createElement: () => ({ style: {}, parentNode: null }),
    execCommand: () => true,
  };
  class Ev { type: string; constructor(type: string) { this.type = type; } }
  class HTMLInputElement {}
  Object.defineProperty(HTMLInputElement.prototype, 'value', {
    set(this: { __el?: FakeEl }, v: string) { if (this.__el) this.__el.value = v; },
    get(this: { __el?: FakeEl }) { return this.__el?.value; },
  });
  const consoleFake = { error: () => {}, warn: () => {}, log: () => {}, info: () => {} };
  const win: Record<string, unknown> = {};
  const script = workspaceSiteControlScript().replace(/^<script>/, '').replace(/<\/script>$/, '');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const run = new Function(
    'window', 'document', 'parent', 'location', 'console', 'addEventListener', 'getComputedStyle',
    'innerWidth', 'innerHeight', 'scrollY', 'scrollBy', 'PointerEvent', 'MouseEvent', 'KeyboardEvent', 'Event', 'InputEvent',
    'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'setTimeout',
    script,
  );
  run(
    win, document, parent, { pathname: '/a.html', search: '', hash: '' }, consoleFake,
    (type: string, fn: (e: unknown) => void) => { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
    () => ({ visibility: 'visible', display: 'block', opacity: '1', cursor: 'auto' }),
    800, 600, 0, () => {}, Ev, Ev, Ev, Ev, Ev,
    HTMLInputElement, HTMLInputElement, HTMLInputElement, () => 0,
  );
  // 주입 조각이 감싼 console 을 부른다 — 페이지의 console.error 와 같은 길.
  const wrappedConsole = consoleFake as unknown as { error: (m: string) => void };
  return {
    ask(action, args = {}, fromParent = true) {
      const before = parent.posted.length;
      for (const fn of listeners.get('message') ?? []) {
        fn({ data: { [PREVIEW_CONTROL_REQUEST]: true, id: 'r1', action, args }, source: fromParent ? parent : {} });
      }
      return (parent.posted[before] as Record<string, unknown> | undefined) ?? null;
    },
    log(msg) { wrappedConsole.error(msg); },
    win,
  };
}

describe('workspaceSiteControlScript — 실제로 돈다', () => {
  const page = (): FakeEl => el('body', {}, '', [
    el('h1', {}, 'Todo'),
    el('input', { type: 'text', placeholder: 'New item' }),
    el('button', {}, 'Add'),
  ]);

  it('snapshot 은 보이는 요소에 번호를 매겨 글로 돌려준다', () => {
    const ctl = runControl(page());
    const res = ctl.ask('snapshot');
    expect(res?.[PREVIEW_CONTROL_RESULT]).toBe(true);
    expect(res?.ok).toBe(true);
    const text = String(res?.text);
    expect(text).toContain('title: Demo');
    expect(text).toContain('[0] h1 "Todo"');
    expect(text).toContain('[1] input[type=text] "New item"');
    expect(text).toContain('[2] button "Add"');
  });

  it('click·type 은 그 요소에 이벤트를 보내고, 옛 번호는 다시 snapshot 하라고 답한다', () => {
    const body = page();
    const ctl = runControl(body);
    ctl.ask('snapshot');
    const clicked = ctl.ask('click', { ref: 2 });
    expect(clicked?.ok).toBe(true);
    expect(body.children[2]?.events).toEqual(expect.arrayContaining(['pointerdown', 'mousedown', 'mouseup', 'click']));
    const typed = ctl.ask('type', { ref: 1, text: 'milk' });
    expect(typed?.ok).toBe(true);
    expect(body.children[1]?.value).toBe('milk');
    expect(body.children[1]?.events).toEqual(expect.arrayContaining(['input', 'change']));
    const missing = ctl.ask('click', { ref: 9 });
    expect(missing?.ok).toBe(false);
    expect(missing?.error).toBe('bad-ref');
  });

  it('console 은 받아 둔 로그를 비우며 읽는다', () => {
    const ctl = runControl(page());
    ctl.log('boom');
    expect(String(ctl.ask('console')?.text)).toContain('[error] boom');
    expect(String(ctl.ask('console')?.text)).toContain('no console output');
  });

  it('웹뷰용 직접 호출(__vibisualControlRun)도 같은 답을 돌려준다 — ⑱ (j) ⑤', () => {
    const ctl = runControl(page());
    const run = ctl.win.__vibisualControlRun as (d: unknown) => { ok: boolean; text: string; error?: string };
    expect(typeof run).toBe('function');
    const snap = run({ action: 'snapshot', args: {} });
    expect(snap.ok).toBe(true);
    expect(snap.text).toContain('[2] button "Add"');
    expect(run({ action: 'click', args: { ref: 99 } })).toMatchObject({ ok: false, error: 'bad-ref' });
  });

  it('부모가 아닌 곳의 메시지에는 답하지 않는다', () => {
    const ctl = runControl(page());
    expect(ctl.ask('snapshot', {}, false)).toBeNull();
  });
});
