import { describe, expect, it } from 'vitest';
import { normalizeWebAddress, webAddressLabel } from './webAddress.js';

describe('normalizeWebAddress — §5.5 #17-27 ⑱ (j) ④', () => {
  it('http(s) 주소는 그대로 받는다', () => {
    expect(normalizeWebAddress('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(normalizeWebAddress('  http://example.com  ')).toBe('http://example.com/');
  });

  it('스킴이 없으면 도메인은 https, 로컬·IP 는 http 로', () => {
    expect(normalizeWebAddress('example.com')).toBe('https://example.com/');
    expect(normalizeWebAddress('docs.example.co.kr/guide')).toBe('https://docs.example.co.kr/guide');
    expect(normalizeWebAddress('localhost:5173')).toBe('http://localhost:5173/');
    expect(normalizeWebAddress('127.0.0.1:3000/app')).toBe('http://127.0.0.1:3000/app');
    expect(normalizeWebAddress('192.168.0.10')).toBe('http://192.168.0.10/');
  });

  it('http(s) 가 아닌 스킴·파일 이름·검색어는 주소가 아니다', () => {
    expect(normalizeWebAddress('file:///C:/x.html')).toBeNull();
    expect(normalizeWebAddress('javascript:alert(1)')).toBeNull();
    expect(normalizeWebAddress('index.html')).toBeNull();
    expect(normalizeWebAddress('app.js')).toBeNull();
    expect(normalizeWebAddress('hello world')).toBeNull();
    expect(normalizeWebAddress('todo')).toBeNull();
    expect(normalizeWebAddress('')).toBeNull();
  });

  it('탭 라벨은 호스트', () => {
    expect(webAddressLabel('https://example.com/a')).toBe('example.com');
    expect(webAddressLabel('http://localhost:5173/')).toBe('localhost:5173');
  });
});
