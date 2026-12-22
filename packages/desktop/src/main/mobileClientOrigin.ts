/** §4 — 접속이 집 안(LAN·로컬)에서 왔는지의 판정. 소켓의 상대 주소만 본다 — 헤더(`X-Forwarded-For` 등)는 상대가 지어 보낼 수 있다. */

/** 외부에서 실제로 라우팅되는 IPv4 공인 주소인지 — 사설(RFC1918)·CGNAT(100.64/10)·링크로컬·루프백은 false. */
export function isPubliclyRoutable(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10) return false; // 10/8
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16/12
  if (a === 192 && b === 168) return false; // 192.168/16
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64/10 CGNAT
  if (a === 169 && b === 254) return false; // 링크로컬
  if (a === 127) return false;
  return true;
}

/** IPv4-mapped IPv6(`::ffff:a.b.c.d`) 접두를 벗겨 순수 주소로. */
export function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/** 자기 LAN/로컬 접속인가. 공인 IP(인터넷·UPnP 경유)와 읽지 못한 주소는 false — 셸·PC 명령이 닫힌다. */
export function isLanClient(ip: string): boolean {
  const a = normalizeIp(ip).toLowerCase();
  if (a === '::1' || a === 'localhost') return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(a)) return !isPubliclyRoutable(a);
  if (a.startsWith('fe80:')) return true; // link-local
  if (a.startsWith('fc') || a.startsWith('fd')) return true; // ULA (fc00::/7)
  return false;
}
