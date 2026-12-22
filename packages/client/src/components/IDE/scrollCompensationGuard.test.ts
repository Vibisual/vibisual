import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  guardedCompensation, shouldDropPendingShift, installScrollCompensationGuard,
  PENDING_SHIFT_EXPIRE_MS,
} from './scrollCompensationGuard.js';

describe('guardedCompensation', () => {
  it('keeps the library request when no anchor is known', () => {
    expect(guardedCompensation(120, null)).toBe(120);
    expect(guardedCompensation(-40, null)).toBe(-40);
  });

  it('sends nothing when the anchor did not move (growth below the reading position)', () => {
    expect(guardedCompensation(120, 0)).toBe(0);
    expect(guardedCompensation(120, 0.3)).toBe(0);
  });

  it('sends the actual shift when it is part of the request', () => {
    expect(guardedCompensation(400, 400)).toBe(400);
    expect(guardedCompensation(520, 400)).toBe(400);
    expect(guardedCompensation(-300, -180)).toBe(-180);
  });

  it('never goes further than the library asked', () => {
    expect(guardedCompensation(300, 400)).toBe(300);
    expect(guardedCompensation(-300, -900)).toBe(-300);
  });

  it('drops a shift that points the other way', () => {
    expect(guardedCompensation(300, -100)).toBe(0);
    expect(guardedCompensation(-300, 100)).toBe(0);
  });
});

describe('shouldDropPendingShift', () => {
  it('keeps a fresh shift and ignores sub-pixel noise', () => {
    expect(shouldDropPendingShift(200, 16, 16)).toBe(false);
    expect(shouldDropPendingShift(0.2, 5000, 5000)).toBe(false);
  });

  it('drops a shift that appeared while nobody was looking or stayed uncompensated', () => {
    expect(shouldDropPendingShift(200, PENDING_SHIFT_EXPIRE_MS + 1, 0)).toBe(true);
    expect(shouldDropPendingShift(200, 16, PENDING_SHIFT_EXPIRE_MS + 1)).toBe(true);
  });
});

/** Rows stacked in document order. The scroller's own top is 0, so a row's viewport top is `docTop - scrollTop`. */
class Row {
  isConnected = true;
  constructor(private readonly host: Scroller, public height: number) {}
  getBoundingClientRect() {
    let top = 0;
    for (const row of this.host.rows) {
      if (row === this) break;
      top += row.height;
    }
    return { top: top - this.host.scrollTop };
  }
}

class Scroller extends EventTarget {
  scrollTop = 0;
  rows: Row[] = [];
  calls: unknown[][] = [];
  list = { isConnected: true, children: this.rows };
  getBoundingClientRect() { return { top: 0 }; }
  querySelector(): unknown { return this.list; }
  scrollBy(...args: unknown[]): void {
    this.calls.push(args);
    const opts = args[0] as { top?: number } | undefined;
    if (opts && typeof opts === 'object' && typeof opts.top === 'number') this.scrollTop += opts.top;
  }
}

function fixture(heights: number[], scrollTop: number) {
  const scroller = new Scroller();
  for (const h of heights) scroller.rows.push(new Row(scroller, h));
  scroller.scrollTop = scrollTop;
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const release = installScrollCompensationGuard(scroller as unknown as HTMLElement);
  const scrollTo = (top: number, afterMs = 16): void => {
    now += afterMs;
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event('scroll'));
  };
  /** What the library does when it sees the list height change while scrolling up. */
  const compensate = (top: number): void => scroller.scrollBy({ behavior: 'auto', top });
  return { scroller, release, scrollTo, compensate };
}

describe('installScrollCompensationGuard', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('does not move the view when the tail below the reading position grows', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.rows[4]!.height += 120;
    compensate(120);
    expect(scroller.calls).toEqual([]);
    expect(scroller.scrollTop).toBe(240);
  });

  it('does not move the view when the row being read grows at its end', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 1500], 900);
    scrollTo(880);
    scroller.rows[2]!.height += 120;
    compensate(120);
    expect(scroller.calls).toEqual([]);
  });

  it('compensates by the actual shift when a row above grows', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.rows[0]!.height += 400;
    compensate(400);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 400 }]]);
  });

  it('keeps only the part above when rows above and below change together', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.rows[0]!.height += 400;
    scroller.rows[4]!.height += 120;
    compensate(520);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 400 }]]);
  });

  it('carries an uncompensated shift across scroll events', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100, 100, 100, 100], 550);
    scrollTo(540);
    scroller.rows[0]!.height += 300;
    scrollTo(430);
    scrollTo(320);
    compensate(300);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 300 }]]);
  });

  it('starts from the compensated position after each compensation', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.rows[0]!.height += 400;
    compensate(400);
    scroller.rows[4]!.height += 60;
    compensate(60);
    expect(scroller.calls).toHaveLength(1);
  });

  it('forgets a shift the library left uncompensated', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.rows[0]!.height += 400;
    scrollTo(230, PENDING_SHIFT_EXPIRE_MS + 50);
    scroller.rows[4]!.height += 60;
    compensate(60);
    expect(scroller.calls).toEqual([]);
  });

  it('listens in the capture phase so it samples before the list re-renders in its own scroll handler', () => {
    const scroller = new Scroller();
    const add = vi.spyOn(scroller, 'addEventListener');
    const remove = vi.spyOn(scroller, 'removeEventListener');
    const release = installScrollCompensationGuard(scroller as unknown as HTMLElement);
    expect(add).toHaveBeenCalledWith('scroll', expect.any(Function), expect.objectContaining({ capture: true }));
    release();
    expect(remove).toHaveBeenCalledWith('scroll', add.mock.calls[0]![1], expect.objectContaining({ capture: true }));
  });

  it('keeps a shift the list made during the same scroll even when wheel notches are far apart', () => {
    // Without smooth scrolling (remote desktop) each notch is one scroll event, often more than the expiry apart.
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100, 100], 350);
    let grow = 0;
    scroller.addEventListener('scroll', () => { scroller.rows[0]!.height += grow; grow = 0; });
    scrollTo(340);
    grow = 280;
    scrollTo(240, PENDING_SHIFT_EXPIRE_MS + 30);
    compensate(280);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 280 }]]);
  });

  it('passes the request through before any scroll has set an anchor', () => {
    const { scroller, compensate } = fixture([100, 100, 100], 50);
    compensate(80);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 80 }]]);
  });

  it('passes the request through once the anchor row is gone', () => {
    const { scroller, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.rows[2]!.isConnected = false;
    compensate(80);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 80 }]]);
  });

  it('leaves other scrollBy shapes alone', () => {
    const { scroller, scrollTo } = fixture([100, 100, 100, 100, 100], 250);
    scrollTo(240);
    scroller.scrollBy({ top: 30 });
    scroller.scrollBy({ top: -30, left: 4 });
    scroller.scrollBy({ behavior: 'auto', top: 10, left: 0 });
    (scroller.scrollBy as (...a: unknown[]) => void)(0, 12);
    expect(scroller.calls).toEqual([
      [{ top: 30 }],
      [{ top: -30, left: 4 }],
      [{ behavior: 'auto', top: 10, left: 0 }],
      [0, 12],
    ]);
  });

  it('installs one guard per scroller and removes it on the last release', () => {
    const { scroller, release, scrollTo, compensate } = fixture([100, 100, 100, 100, 100], 250);
    const second = installScrollCompensationGuard(scroller as unknown as HTMLElement);
    scrollTo(240);
    scroller.rows[4]!.height += 120;
    compensate(120);
    expect(scroller.calls).toEqual([]);

    release();
    release();
    compensate(120);
    expect(scroller.calls).toEqual([]);

    second();
    expect(Object.prototype.hasOwnProperty.call(scroller, 'scrollBy')).toBe(false);
    compensate(120);
    expect(scroller.calls).toEqual([[{ behavior: 'auto', top: 120 }]]);
  });
});
