import type { Terminal } from '@xterm/xterm';

// §4 (CMD 2차 ⑫(J)) — Windows 에서 창 크기를 바꿀 때 스크롤백이 사라지지 않게 한다. ConPTY 는 크기가 바뀌면 제 화면을 통째로 다시 그리는데, xterm 은 줄바꿈을
// 다시 접으면서 스크롤백 줄을 화면으로 끌어내린다 — 그 줄들이 다시 그린 화면에 덮여 없어진다(폭을 넓힐 때마다 실측).

type Resizable = Pick<Terminal, 'buffer' | 'options' | 'registerMarker' | 'rows' | 'write'>;

const CSI = `${String.fromCharCode(27)}[`;

/** 크기를 바꾸기 전 화면 맨 윗줄이 바꾼 뒤에도 맨 윗줄이게 — 끌려 내려온 만큼 도로 올린다. ConPTY 가 아니면 그대로 바꾼다. */
export function resizeKeepingTop(term: Resizable, resize: () => void): void {
  const view = term.buffer.active;
  if (!term.options.windowsPty?.backend || view.type !== 'normal' || view.baseY === 0) {
    resize();
    return;
  }
  const top = term.registerMarker(-view.cursorY);
  resize();
  const pulled = top.line - view.baseY; // `view` 는 살아 있는 창이라 여기부터는 바꾼 뒤의 값이다.
  top.dispose();
  if (pulled <= 0) return;
  term.write(`${CSI}${term.rows};1H${'\n'.repeat(pulled)}${CSI}${Math.max(0, view.cursorY - pulled) + 1};${view.cursorX + 1}H`);
}
