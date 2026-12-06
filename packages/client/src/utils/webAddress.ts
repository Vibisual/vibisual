/**
 * §5.5 #17-27 ⑱ (j) ④ — 주소 칸에 친 글자를 웹 주소로 바꾼다(아니면 null).
 * 스킴이 있으면 http(s) 만, 없으면 도메인·IP·localhost 모양일 때만 — `index.html` 같은 파일 이름은 주소가 아니다(최상위 도메인이 숫자·확장자 모양이 아니어도 걸러지도록 공백·모양으로 가른다).
 */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const LOCAL_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d{1,5})?$/i;
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/;
const DOMAIN_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9](?::\d{1,5})?$/i;
/** 파일 확장자로 흔히 쓰이는 끝 — `index.html`·`app.js` 를 주소로 읽지 않는다. */
const FILE_LIKE_TLD = /\.(html?|xhtml|js|mjs|cjs|ts|tsx|jsx|css|json|md|txt|png|jpe?g|gif|svg|pdf)$/i;

export function normalizeWebAddress(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  let candidate = s;
  if (SCHEME.test(s) && !/^[^/:]+:\d{1,5}(?:[/?#]|$)/.test(s)) {
    if (!/^https?:\/\//i.test(s)) return null;
  } else {
    const host = s.split(/[/?#]/, 1)[0] ?? '';
    const local = LOCAL_HOST.test(host);
    const ip = IPV4_HOST.test(host);
    const domain = DOMAIN_HOST.test(host) && !FILE_LIKE_TLD.test(host.replace(/:\d+$/, ''));
    if (!local && !ip && !domain) return null;
    candidate = `${local || ip ? 'http' : 'https'}://${s}`;
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** 탭 라벨 — 호스트(없으면 주소 그대로). */
export function webAddressLabel(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
