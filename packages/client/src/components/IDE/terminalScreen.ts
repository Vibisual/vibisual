import { Terminal } from '@xterm/xterm';
import { Unicode11Addon } from '@xterm/addon-unicode11';

// §4 (CMD 2차 ⑪(E)) — 막힘 판정이 읽는 **실제 화면 글자**. 바이트를 이어 붙인 꼬리로는 모자란다: Windows ConPTY 는 바뀐 칸만 보내고 같은 글자가
// 이미 있던 칸은 건너뛴다 — 질문 창의 "enter to select" 가 "en er to sele t" 로 왔다(실측).

const CSI = `${String.fromCharCode(27)}[`;

type ScreenSource = Pick<Terminal, 'buffer' | 'rows'>;

/** 지금 화면의 줄들(위 → 아래). 폭에 걸려 꺾인 줄은 하나로 잇는다. */
export function readScreenLines(term: ScreenSource): string[] {
  const buffer = term.buffer.active;
  const out: string[] = [];
  for (let y = 0; y < term.rows; y += 1) {
    const line = buffer.getLine(buffer.baseY + y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && out.length > 0) out[out.length - 1] += text;
    else out.push(text);
  }
  return out;
}

/** 화면을 그대로 되살리는 글자열 — 색은 버리고 글자와 커서 자리만 옮긴다. 자리가 어긋나면 뒤따르는 "바뀐 칸만" 출력이 엉뚱한 곳에 앉는다. */
function screenSeed(term: ScreenSource): string {
  const buffer = term.buffer.active;
  const rows: string[] = [];
  for (let y = 0; y < term.rows; y += 1) {
    const text = buffer.getLine(buffer.baseY + y)?.translateToString(true);
    if (text) rows.push(`${CSI}${y + 1};1H${text}`);
  }
  return `${buffer.type === 'alternate' ? `${CSI}?1049h` : ''}${rows.join('')}${CSI}${buffer.cursorY + 1};${buffer.cursorX + 1}H`;
}

/** 뷰가 떠난 터미널의 화면을 이어 그리는 **보이지 않는** 사본. DOM 에 열지 않으므로 그리는 값은 없고 한 화면만 든다. */
export class BackgroundScreen {
  private readonly term: Terminal;

  constructor(view: ScreenSource & Pick<Terminal, 'cols'>) {
    this.term = new Terminal({ cols: view.cols, rows: view.rows, scrollback: 0, allowProposedApi: true });
    this.term.loadAddon(new Unicode11Addon());
    this.term.unicode.activeVersion = '11';
    this.term.write(screenSeed(view));
  }

  write(data: string): void {
    this.term.write(data);
  }

  lines(): string[] {
    return readScreenLines(this.term);
  }

  dispose(): void {
    this.term.dispose();
  }
}
