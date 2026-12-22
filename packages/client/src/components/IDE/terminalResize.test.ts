import { describe, expect, it } from 'vitest';
import xterm from '@xterm/xterm';
import { resizeKeepingTop } from './terminalResize.js';

// §4 (CMD 2차 ⑫(J)) — ConPTY 는 크기가 바뀌면 제 화면을 처음부터 다시 그린다. 그때 화면으로 끌려 내려와 있던 스크롤백 줄은 덮여 사라진다.

const { Terminal } = xterm;
const ESC = String.fromCharCode(27);
type Term = InstanceType<typeof Terminal>;

const write = (term: Term, data: string): Promise<void> => new Promise((done) => { term.write(data, done); });
const all = (term: Term): string[] => {
  const buffer = term.buffer.active;
  const out: string[] = [];
  for (let y = 0; y < buffer.length; y += 1) {
    const line = buffer.getLine(y)!;
    const text = line.translateToString(true);
    if (line.isWrapped && out.length > 0) out[out.length - 1] += text;
    else out.push(text);
  }
  return out;
};
const top = (term: Term): string => term.buffer.active.getLine(term.buffer.active.baseY)!.translateToString(true);

const OLD = Array.from({ length: 12 }, (_, i) => `old ${i}`);
/** 20칸에서 두 줄로 꺾이고 40칸에서는 한 줄인 글 — 넓히면 화면에 빈자리가 생기는 까닭이다. */
const LONG = Array.from({ length: 3 }, (_, i) => `long line number ${i} that wraps`);

async function setup(conpty: boolean): Promise<Term> {
  const term = new Terminal({
    cols: 20, rows: 8, scrollback: 200, allowProposedApi: true,
    ...(conpty ? { windowsPty: { backend: 'conpty' as const, buildNumber: 26100 } } : {}),
  });
  await write(term, [...OLD, 'top of the screen', ...LONG, '$ '].join('\r\n'));
  return term;
}

describe('resizeKeepingTop', () => {
  it('ConPTY — 넓혀도 화면 맨 윗줄과 커서 줄이 그대로이고, 다시 그려도 잃는 줄이 없다', async () => {
    const term = await setup(true);
    const before = top(term);
    resizeKeepingTop(term, () => term.resize(40, 8));
    await write(term, '');
    expect(top(term)).toBe(before);
    const { baseY, cursorY, cursorX } = term.buffer.active;
    expect(term.buffer.active.getLine(baseY + cursorY)!.translateToString(true).trimEnd()).toBe('$');
    expect(cursorX).toBe(2);

    // ConPTY 가 새 폭으로 다시 그려 보내는 화면.
    await write(term, `${ESC}[H${[before, ...LONG, '$ '].map((l) => `${l}${ESC}[K`).join('\r\n')}${ESC}[J`);
    const lines = all(term).map((l) => l.trimEnd()).filter(Boolean);
    expect(lines).toEqual([...OLD, 'top of the screen', ...LONG, '$']);
  });

  it('그냥 바꾸면 스크롤백 줄이 화면으로 끌려 내려온다 — 이 함수가 있는 이유', async () => {
    const term = await setup(true);
    const before = top(term);
    term.resize(40, 8);
    expect(top(term)).not.toBe(before);
  });

  it('ConPTY 가 아니면 크기만 바꾼다', async () => {
    const term = await setup(false);
    const plain = await setup(false);
    resizeKeepingTop(term, () => term.resize(40, 8));
    plain.resize(40, 8);
    await write(term, '');
    expect(all(term)).toEqual(all(plain));
  });

  it('줄이거나, 스크롤백이 없거나, 대체 화면이면 덧쓰지 않는다', async () => {
    const term = await setup(true);
    resizeKeepingTop(term, () => term.resize(20, 5));
    await write(term, '');
    expect(all(term).map((l) => l.trimEnd()).filter(Boolean)).toEqual([...OLD, 'top of the screen', ...LONG, '$']);

    const fresh = new Terminal({ cols: 20, rows: 8, allowProposedApi: true, windowsPty: { backend: 'conpty', buildNumber: 26100 } });
    await write(fresh, '$ ');
    resizeKeepingTop(fresh, () => fresh.resize(40, 8));
    await write(fresh, '');
    expect(fresh.buffer.active.baseY).toBe(0);

    await write(term, `${ESC}[?1049h${ESC}[Hmenu`);
    resizeKeepingTop(term, () => term.resize(60, 8));
    await write(term, '');
    expect(term.buffer.active.type).toBe('alternate');
    expect(all(term)[0]).toBe('menu');
  });
});
