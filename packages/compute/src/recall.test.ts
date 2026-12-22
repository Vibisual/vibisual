import { describe, expect, it } from 'vitest';
import { recallFoldTerm, recallScan, recallScanReference } from './recall.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

function both(hay: string | Uint8Array, terms: string[], cap = 8) {
  const bytes = typeof hay === 'string' ? enc.encode(hay) : hay;
  const folded = terms.map(recallFoldTerm);
  const rust = recallScan(bytes, folded, cap);
  const ref = recallScanReference(bytes, folded, cap);
  const refBuf = recallScanReference(Buffer.from(bytes), folded, cap, Buffer.alloc(bytes.length));
  expect(rust).toEqual(ref);
  expect(refBuf).toEqual(ref);
  const lines = [...rust.ranges].reduce<string[]>((acc, _, i, a) => (i % 2 === 0 ? [...acc, dec.decode(bytes.subarray(a[i]!, a[i + 1]!))] : acc), []);
  return { total: rust.total, lines };
}

describe('recall_scan — compiled Rust against the JS reference', () => {
  it('needs every term in the same line, ASCII case folded', () => {
    expect(both('alpha Beta\nbeta only\nBETA ALPHA\n', ['ALPHA', 'beta'])).toEqual({ total: 2, lines: ['alpha Beta', 'BETA ALPHA'] });
  });

  it('handles empty input, missing newline and a match at the very edges', () => {
    expect(both('', ['a'])).toEqual({ total: 0, lines: [] });
    expect(both('needle', ['needle'])).toEqual({ total: 1, lines: ['needle'] });
    expect(both('\n\nneedle\n', ['needle'])).toEqual({ total: 1, lines: ['needle'] });
    expect(both('x\nneedle', ['NEEDLE'])).toEqual({ total: 1, lines: ['needle'] });
  });

  it('does not let terms straddle a line break', () => {
    expect(both('foo\nbar\n', ['foo', 'bar'])).toEqual({ total: 0, lines: [] });
    expect(both('fo\no', ['foo'])).toEqual({ total: 0, lines: [] });
  });

  it('keeps Hangul and non-BMP bytes exact (no folding outside ASCII)', () => {
    expect(both('{"t":"세션 장부 😀 OK"}\n{"t":"세션"}\n', ['세션', '😀', 'ok'])).toEqual({ total: 1, lines: ['{"t":"세션 장부 😀 OK"}'] });
    expect(both('À la carte\nà la\n', ['à'])).toEqual({ total: 1, lines: ['à la'] });
  });

  it('keeps only the latest lines when over capacity, in ascending order', () => {
    const hay = Array.from({ length: 11 }, (_, i) => `hit ${i}`).join('\n');
    expect(both(hay, ['hit'], 3)).toEqual({ total: 11, lines: ['hit 8', 'hit 9', 'hit 10'] });
    expect(both(hay, ['hit'], 0)).toEqual({ total: 11, lines: [] });
  });

  it('agrees with the reference on random mixed-script lines', () => {
    const words = ['alpha', 'BETA', 'Gamma', '세션', '장부', '😀', 'x', '"', '\\'];
    let seed = 7;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 50; round++) {
      const lines = Array.from({ length: 40 }, () => Array.from({ length: rnd(6) }, () => words[rnd(words.length)]).join(' '));
      const terms = Array.from({ length: 1 + rnd(3) }, () => words[rnd(words.length)]!);
      both(lines.join('\n'), terms, 1 + rnd(10));
    }
  });

  it('rejects empty terms before entering Wasm', () => {
    expect(() => recallScan(enc.encode('a'), [], 1)).toThrow(RangeError);
    expect(() => recallScan(enc.encode('a'), [new Uint8Array(0)], 1)).toThrow(RangeError);
  });
});
