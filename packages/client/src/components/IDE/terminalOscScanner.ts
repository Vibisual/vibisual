import { CMD_OSC_CARRY_MAX } from '@vibisual/shared';

// §4 (CMD 2차 ⑪(C)) — 뷰가 없는 터미널의 바이트에서 제어열(OSC)과 BEL 만 골라내는 순수 해석기.
// 화면에 선 터미널은 xterm 이 풀어 준다 — 보고 있지 않은 탭에는 xterm 이 없고, 주의 알림이 필요한 곳이 바로 그 탭이다.

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

export type OscScanEvent = { type: 'osc'; ident: number; data: string } | { type: 'bell' };

export class OscScanner {
  /** 조각 끝에서 잘린 제어열 — 다음 조각과 이어 읽는다. */
  private carry = '';

  push(chunk: string): OscScanEvent[] {
    const text = this.carry + chunk;
    this.carry = '';
    const out: OscScanEvent[] = [];
    let at = 0;
    while (at < text.length) {
      const bel = text.indexOf(BEL, at);
      const esc = text.indexOf(ESC, at);
      if (bel < 0 && esc < 0) break;
      if (esc < 0 || (bel >= 0 && bel < esc)) {
        out.push({ type: 'bell' });
        at = bel + 1;
        continue;
      }
      if (esc === text.length - 1) { this.hold(text.slice(esc)); break; }
      if (text[esc + 1] !== ']') { at = esc + 1; continue; }

      const start = esc + 2;
      const end = this.endOf(text, start);
      if (end === null) { this.hold(text.slice(esc)); break; }
      if (end.closed) {
        const m = /^(\d{1,5})(?:;|$)/u.exec(text.slice(start, end.at));
        if (m) out.push({ type: 'osc', ident: Number(m[1]), data: text.slice(start + m[0].length, end.at) });
      }
      at = end.next;
    }
    return out;
  }

  /** 끝(BEL 또는 `ESC \`)을 찾는다. 다른 ESC 가 끼면 그 제어열은 버려진 것이다. 아직 안 왔으면 null. */
  private endOf(text: string, from: number): { at: number; next: number; closed: boolean } | null {
    const bel = text.indexOf(BEL, from);
    const esc = text.indexOf(ESC, from);
    if (bel >= 0 && (esc < 0 || bel < esc)) return { at: bel, next: bel + 1, closed: true };
    if (esc < 0 || esc === text.length - 1) return null;
    return text[esc + 1] === '\\' ? { at: esc, next: esc + 2, closed: true } : { at: esc, next: esc, closed: false };
  }

  private hold(rest: string): void {
    if (rest.length <= CMD_OSC_CARRY_MAX) this.carry = rest;
  }
}
