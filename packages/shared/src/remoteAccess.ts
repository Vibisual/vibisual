/** 모바일 웹 접속 — 포트 · 페어링 · 외부 개방 · 접속 주소의 정체(§4). */
import type { PluginContributionKind } from './types.js';

// §4 모바일 웹 접속 모드

/** 페어링 코드 자릿수 — 데스크톱 모달에 표시되고 폰 브라우저 첫 접속 시 입력한다. */
export const MOBILE_PAIR_CODE_LENGTH = 6;

/** 페어링 실패 허용 횟수 — 초과 시 코드 재생성 전까지 페어링 잠금(무차별 대입 방지). */
export const MOBILE_PAIR_MAX_ATTEMPTS = 10;

/** 동시 유지되는 페어링 세션(기기) 수 상한 — 초과 시 가장 오래된 세션부터 밀어낸다. */
export const MOBILE_SESSION_MAX = 5;

/** 페어링 성공 시 폰 브라우저에 심는 HttpOnly 세션 쿠키 이름. */
export const MOBILE_SESSION_COOKIE = 'vibisual_mobile_session';

/** 세션 수명(ms) — 쿠키 Max-Age 와 같은 값. 서버도 이때 버려야 따로 보관해 둔 쿠키가 계속 통하지 않는다. */
export const MOBILE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** 끊긴 기기의 `/ws` 를 닫는 코드(4000~4999 는 앱 몫). 화면이 재연결 대신 페어링 화면으로 돌아간다. */
export const MOBILE_UNPAIRED_CLOSE_CODE = 4401;

/** 미인증 응답에 붙는 표식 — 화면이 꺼져 있어 닫는 코드를 못 받은 폰도 다음 요청에서 알아챈다. */
export const MOBILE_PAIRING_HEADER = 'x-vibisual-pairing';

/** 집 밖 접속이라 막은 응답의 표식과 오류 코드. 앱 라우트가 내는 403 과 구별한다. */
export const EXTERNAL_BLOCKED_HEADER = 'x-vibisual-blocked';
export const EXTERNAL_BLOCKED_ERROR = 'external-blocked';

// §4 UPnP 외부 개방 + 보안 강화

/** 외부 개방 때 페어링 코드 길이(영숫자) — 공인망이라 무차별 대입 내성이 필요하다. */
export const MOBILE_EXTERNAL_PAIR_CODE_LENGTH = 12;

/** 한 IP 가 페어링 실패 한도를 넘겼을 때 차단하는 시간(ms). 소유자 lockout 없이 공격자만 격리. */
export const MOBILE_PAIR_BAN_MS = 10 * 60 * 1000;

/** UPnP 포트 매핑 임대 시간(초). 이 절반 주기로 갱신해 공유기가 매핑을 지우지 않게 한다. */
export const MOBILE_UPNP_LEASE_S = 3600;

// §4 QR 페어링 티켓

/**
 * QR 페어링 티켓 수명(ms). 발급 후 이 시간이 지나면 스캔해도 무효 —
 * 화면에 잠깐 띄우는 용도라 짧게 잡는다(사진에 찍혀 남아도 곧 죽는다).
 */
export const MOBILE_QR_TICKET_TTL_MS = 3 * 60 * 1000;

/** QR 티켓 토큰 바이트 수(hex 인코딩 전) — 3분 안에 맞힐 수 없는 수준. */
export const MOBILE_QR_TOKEN_BYTES = 24;

/** QR 한 장의 페어링 기기 수 상한 — QR 은 화면 공유·사진으로 새기 쉽다. 닿으면 티켓을 즉시 폐기한다(남기면 만료까지 시도할 수 있다). */
export const MOBILE_QR_MAX_USES = 3;

/** QR 에 담기는 딥링크 경로. `?t=<token>` 을 붙여 스캔 즉시 세션 쿠키를 받는다. */
export const MOBILE_QR_PATH = '/mobile/qr';

/** QR 딥링크의 토큰 쿼리 파라미터 이름. */
export const MOBILE_QR_PARAM = 't';

/** §5.13 (T-3) — 샌드박스 프레임의 하위 요청이 타는 권한 경로 앞머리: `<앞머리>/<권한>/api/app/<앱>/content/…`. */
export const MOBILE_CONTENT_PATH = '/mobile/content';

/** §5.13 (T-3) — 리스너가 코어에 넘기는 권한 경로 앞머리. 코어가 CSP 와 문서에 적으므로 바깥에서 온 같은 머리는 리스너가 지운다. */
export const MOBILE_CONTENT_BASE_HEADER = 'x-vibisual-content-base';

/** 리스너의 재디스패치는 응답을 통째로 모은다 — 끝이 열린 구간은 이만큼으로 묶는다(소리 8초 조각이 한 번에 들어오는 크기). */
export const MOBILE_RANGE_CHUNK_BYTES = 4 * 1024 * 1024;

const MOBILE_CONTENT_BASE_RE = /^\/mobile\/content\/[A-Za-z0-9_-]{43}$/;

/** 권한 경로 앞머리의 모양인가(코어가 문서에 적기 전에 본다). */
export function isMobileContentBase(value: string): boolean {
  return MOBILE_CONTENT_BASE_RE.test(value);
}

// ─── §4 (판올림 번호 발급 대기) 접속 주소의 정체 ──────────────────────────────

/**
 * 어댑터 이름 사전의 한 줄. `label` 은 i18n 키가 아니라 제품 이름 그대로(사용자가 본 글자와 같아야 한다).
 * `test` 는 소문자 이름에 맞추고, OS 마다 다른 이름(Windows `Tailscale` · macOS `utun3` · Linux `tailscale0`)을 한 줄에 모은다.
 */
export interface MobileAdapterPattern {
  /** 어댑터 이름(소문자)에 대한 판정. */
  readonly test: RegExp;
  /** 화면에 그대로 띄울 제품 이름. */
  readonly label: string;
}

/** VPN 어댑터 사전(폰이 같은 망이면 열린다). 순서 = 우선순위. 끝의 `utun`/`tun` 은 macOS·Linux 공용 이름이라 `label` 을 비운다(종류만 말한다). */
export const MOBILE_VPN_ADAPTERS: readonly MobileAdapterPattern[] = [
  { test: /tailscale/, label: 'Tailscale' },
  { test: /zerotier|^zt[0-9a-z]{6,}$/, label: 'ZeroTier' },
  { test: /wireguard|^wg\d+$/, label: 'WireGuard' },
  { test: /nordlynx|nordvpn/, label: 'NordVPN' },
  { test: /protonvpn|proton vpn/, label: 'Proton VPN' },
  { test: /mullvad/, label: 'Mullvad' },
  { test: /twingate/, label: 'Twingate' },
  { test: /zscaler/, label: 'Zscaler' },
  { test: /anyconnect|cisco secure client/, label: 'Cisco AnyConnect' },
  { test: /globalprotect/, label: 'GlobalProtect' },
  { test: /hamachi/, label: 'Hamachi' },
  { test: /radmin/, label: 'Radmin VPN' },
  { test: /openvpn|tap-windows/, label: 'OpenVPN' },
  { test: /^(?:utun|tun|ppp|ipsec)\d*$/, label: '' },
];

/** 가상 어댑터 사전(VM·컨테이너·WSL) — 폰에서는 안 열린다. 감추지 않고(진짜로 되는 경우까지 사라진다) "안 됩니다" 쪽으로 접는다. */
export const MOBILE_VIRTUAL_ADAPTERS: readonly MobileAdapterPattern[] = [
  { test: /\bwsl\b/, label: 'WSL' },
  { test: /vethernet|hyper-v|default switch/, label: 'Hyper-V' },
  { test: /vmware|^vmnet\d*$|^vmenet\d*$/, label: 'VMware' },
  { test: /virtualbox|^vboxnet\d*$/, label: 'VirtualBox' },
  { test: /parallels|^prl_/, label: 'Parallels' },
  { test: /^docker\d*$|^br-[0-9a-f]{12}$/, label: 'Docker' },
  { test: /^virbr\d*|libvirt/, label: 'libvirt' },
  { test: /^(?:veth|cni|flannel|podman|lxcbr|cali)/, label: 'Container' },
  { test: /^bridge\d+$/, label: '' },
  { test: /^(?:npcap|loopback)/, label: '' },
  { test: /bluetooth/, label: 'Bluetooth' },
];

/** 완료음 창 간 중복 차단(ms) — WS 를 듣는 창마다 울리므로 먼저 울린 창이 localStorage 에 시각을 남긴다(막히면 재생, fail-open). */
export const COMPLETION_CHIME_DEDUPE_MS = 1_500;

/**
 * §5.10 v2 (C) — 회상 발췌에서 가리는 것(다른 세션 모델에게 가므로 안 가리면 시크릿 배포 경로가 된다). 오탐이 더 나빠 셋만:
 * ① 헤더 이름 뒤 값 ② 48자 이상 연속 hex(토큰 = `randomBytes(24)`, 커밋 해시 40자는 일부러 통과) ③ 접두사가 뚜렷한 API 키.
 */
export const SECRET_REDACTION_PATTERNS: readonly RegExp[] = [
  /(x-vibisual-hook-token\s*:\s*)[^\s"'\\]+/gi,
  /\b[0-9a-f]{48,}\b/gi,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
];

/** 가린 자리에 남기는 표시 — 지워진 것이 아니라 가려진 것임을 읽는 쪽이 알아야 한다. */
export const SECRET_REDACTION_MASK = '[redacted]';

/** 위 패턴을 가린다(순수 함수). 헤더는 이름을 남기고 값만 — 무엇이 가려졌는지 알아야 한다. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const re of SECRET_REDACTION_PATTERNS) {
    // 전역 플래그가 붙은 정규식은 `lastIndex` 가 남으므로 매번 초기화한다(같은 배열을 재사용한다).
    re.lastIndex = 0;
    // 그룹 없는 정규식이면 `String.replace` 의 둘째 인자는 일치 위치(number)다 — 문자열일 때만 접두로 쓴다(아니면 `token=6[redacted]`).
    out = out.replace(re, (_match: string, prefix: unknown) =>
      typeof prefix === 'string' ? `${prefix}${SECRET_REDACTION_MASK}` : SECRET_REDACTION_MASK);
  }
  return out;
}

// 플러그인 커널 (§5.11)

/** 호스트가 슬롯을 연 기여 종류. 목록 밖 기여는 거부가 아니라 "미지원" 표시다. 슬롯을 열 때 여기 한 줄 추가. */
export const PLUGIN_SUPPORTED_CONTRIBUTIONS: readonly PluginContributionKind[] = [
  'bubbleBadge',
  'panelSection',
  'settingsSection',
  // 헤더 기여 — 동작을 가질 수 있는 슬롯이며, 동작은 호스트가 연 `PluginActions` 만.
  'headerItem',
  // 집행 슬롯 — 보여 주기가 아니라 에이전트가 실제로 그렇게 일하게 하는 자리(매 턴 프롬프트 블록).
  'agentPrompt',
];

/** 플러그인 id 규약 — kebab-case. 네임스페이스 4종(REST·WS·버블타입·설정키)의 공통 키. */
export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** 플러그인 REST 기여의 유일한 마운트 지점 — `/api/plugins/<id>/*` 밖으로 나갈 수 없다. */
export const PLUGIN_API_PREFIX = '/api/plugins';

/** §5.13 (P) — 내부 앱 REST 네임스페이스(`/api/app/<앱id>/…`, 플러그인과 같은 규약). 코어가 앱 이름 없이 앱 경로를 판정한다. */
export const APP_API_PREFIX = '/api/app';

/**
 * §5.13 (T-3)(T-11) ② — 내부 앱 iframe 정적 콘텐츠 경로. 패키지 앱은 `file://` 출처라 iframe 의 `/api/…` 가 깨져 `vibproxy://proxy` 로 낸다.
 * vibproxy 허용 목록·프레임 이동 금지가 이 판정 하나를 쓴다. API 는 이 길로 내지 않는다.
 */
export const APP_CONTENT_SEGMENT = 'content';

const APP_CONTENT_PATH_RE = /^\/api\/app\/[a-z0-9][a-z0-9-]{0,40}\/content\//;

/** 경로(pathname)가 내부 앱의 정적 콘텐츠인가. 쿼리·해시는 떼고 준다. */
export function isAppContentPath(pathname: string): boolean {
  return APP_CONTENT_PATH_RE.test(pathname);
}
