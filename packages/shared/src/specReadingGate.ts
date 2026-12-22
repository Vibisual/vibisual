/** 정독 게이트의 설정과 문구(§5.11 · §5.5 #17-44). */
// ─── §5.11 정독 게이트 · §5.5 #17-44 ────────────────────────────────────────────
//
// §3.3 — 여기 있는 값은 전부 설정이다. 로직 안에 숫자를 박지 않는다.

/** 기획 문서 뿌리 후보(권위 순서). `.vibisual/spec.json` 의 `roots` 가 있으면 통째로 대신한다. `docs/` 는 맨 뒤(API 문서·노트가 섞여 절이 폭증). */
export const SPEC_DOC_ROOT_CANDIDATES: readonly string[] = [
  '.kiro/specs',
  'specs',
  'spec',
  '기획',
  'docs/scenario',
  'docs',
];

/** 색인이 훑는 확장자. 마크다운만 본다 — 헤딩으로 절을 자를 수 있는 것이 이 기능의 전제다. */
export const SPEC_DOC_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.mdx'];

/** 뿌리에서 내려가는 최대 깊이. 깊은 트리 전체를 훑으면 색인 한 번이 곧 UI 정지다. */
export const SPEC_DOC_SCAN_MAX_DEPTH = 4;

/** 한 번의 색인에서 읽는 문서 수 상한. */
export const SPEC_DOC_FILE_MAX = 120;

/** 절 id 토큰 기본 정규식(`REQ-14` 류 — 요구사항 ID 역추적 관행). 없으면 헤딩 슬러그. */
export const SPEC_ID_PATTERN_DEFAULT = '(?:REQ|SPEC|FR|NFR)-[A-Za-z0-9_.-]+';

/**
 * 절 본문에서 "요구사항 문장"으로 세는 표지. 절의 무게를 재 라우팅 우선순위를 정한다.
 * 로직 분기 ❌ — 세는 대상은 이 표 하나에서만 온다.
 */
export const SPEC_REQUIREMENT_MARKERS: readonly string[] = [
  'SHALL', 'MUST', 'SHOULD NOT', 'MUST NOT',
  '해야', '한다.', '금지', '하지 마', '필수', '반드시',
];

/** 한 턴 필수 절 상한(§5.5 #17-28 — 전집 요구는 실패한다). 넘치면 요구사항 수가 많은 절부터 자르고 잘린 사실을 프롬프트·화면에 적는다. */
export const SPEC_REQUIRED_MAX = 8;

/**
 * 한 턴 필수 절의 토큰 합 상한 — 개수 상한만으로는 큰 절 몇이 한 턴을 다 먹는다(실측: 8절에 6만~9만 토큰).
 * 큰 절(`oversized`)은 좁혀 여는 것이라 `SPEC_UNIT_TOKEN_MAX` 로 센다. 첫 절은 넘어도 싣는다.
 */
export const SPEC_REQUIRED_TOKEN_BUDGET = 12_000;

/** 프롬프트 축이 자리를 다 채워도 경로 축(건드린 파일을 적어 둔 절) 몫으로 남기는 자리 수. 상한이 작으면 그 1/4 까지만. */
export const SPEC_REQUIRED_PATH_RESERVE = 2;

/** 절 본문에서 "코드 파일 언급"으로 세는 확장자 — 건드린 파일을 그 파일을 적어 둔 절에 잇는 재료. */
export const SPEC_MENTION_EXTENSIONS: readonly string[] = [
  'tsx', 'ts', 'jsx', 'js', 'mjs', 'cjs', 'rs', 'py', 'go', 'java', 'kt', 'swift', 'cs', 'cpp', 'vue', 'svelte',
];

/** 절 하나가 드는 코드 파일 언급 수 상한(§3.2.4 — 절 수천 개가 색인에 선다). */
export const SPEC_UNIT_MENTION_MAX = 32;

/** 이 비율보다 많은 절이 적은 파일 이름(`index`·`types` 류)은 절을 못 가려 경로 축에서 뺀다. `SPEC_RARE_TITLE_MIN_UNITS` 미만 색인은 안 센다. */
export const SPEC_MENTION_DF_RATIO = 0.05;

/** 색인 절 수 상한 — 넘으면 최근 수정 순으로 자르고 `truncated`. 절은 얕은 객체라 4,000개도 싸고 전선엔 개수만 실린다. */
export const SPEC_UNIT_MAX = 4000;

/**
 * 절 하나의 토큰 상한(`estimateTokens`). 헤딩 하나가 27만 토큰인 문서가 있다(실측 2026-09-10).
 * 넘으면 항목·문단에서 다시 자르고, 그래도 넘으면 `oversized`(Grep 으로 좁힌다).
 */
export const SPEC_UNIT_TOKEN_MAX = 2000;

/** 헤딩 없는 긴 절을 자르는 항목 줄(척추 §5 목차 찾기 정규식과 같은 꼴 — `17-44.`·`1)`·`(a)`·`①` 등, 앞의 `- `·`**` 은 건너뜀). 줄 단위로 검사한다(`m` ❌). */
export const SPEC_ITEM_PATTERN_DEFAULT =
  '^\\s{0,8}(?:[-*+]\\s+)?(?:\\*\\*)?(?:\\d+(?:[.\\-]\\d+)*[.)]|\\([A-Za-z0-9]{1,3}\\)|[\u2460-\u2473\u3251-\u325F])(?=[\\s*\\-]|$)';

/** 재분할이 내려가는 최대 깊이(항목 → 하위 항목 → …). 그 아래는 문단으로 묶는다. */
export const SPEC_RESPLIT_DEPTH_MAX = 4;

/**
 * 재분할 절 제목의 항목 표지 길이(표시용). 헤딩은 검색 낱말이 꼬리에 있어 낱말 경계에서 자르고, 매칭은 자르지 않은 `SpecUnit.matchText` 로 한다
 * (실측: 40자일 때 `정독` 이 `정` 으로 잘려 그 절을 못 찾았다).
 */
export const SPEC_ITEM_LABEL_MAX = 60;

/**
 * 항목 표지를 찾기 글(`SpecUnit.matchText`)로 쓰는 길이 상한. 본문까지 한 줄에 적힌 항목은 줄 전체가 표지가 돼
 * 어떤 프롬프트에도 걸린다(실측: 6만 자 한 줄이 서로 다른 요청 열 중 일곱에 섰다). 제목은 앞머리에 있다.
 */
export const SPEC_ITEM_MATCH_MAX = 240;

/**
 * 제목 겹침 문턱(점수). 개수가 아니라 무게를 센다 — 접착제 0 · 드문 낱말 `SPEC_RARE_TITLE_HIT_WEIGHT` · 나머지 1
 * (실측: 1 이면 무관한 절 8개, 개수로 세면 접착제 둘로 섰다). id·문서 경로 직접 지목은 문턱과 무관.
 */
export const SPEC_TITLE_MIN_HITS = 2;

/** 드문 낱말 하나가 대신하는 겹침 수 — 기능 이름을 정확히 부른 프롬프트가 짝이 없어 떨어지지 않게. */
export const SPEC_RARE_TITLE_HIT_WEIGHT = 2;

/**
 * 드문 낱말의 df 비율 상한(고정 개수면 색인 크기마다 뜻이 바뀐다). 부모 제목이 조각에 이어져 df 가 부풀어 넉넉히 잡는다
 * (실측 2026-09-11, 절 1,038: 도메인 낱말 df 10~46, 흔한 낱말 56~375).
 */
export const SPEC_RARE_TITLE_DF_RATIO = 0.05;

/**
 * 희귀도를 재기 시작하는 색인 크기(df 는 모집단이 있어야 뜻이 있다). df 바닥값으로 바꾸지 마라 —
 * 작은 색인에선 모든 낱말이 드물어 문턱이 사라진다(실측: 절 2개에서 한 낱말이 절을 세웠다).
 */
export const SPEC_RARE_TITLE_MIN_UNITS = 20;

/**
 * 드문 낱말이 혼자 절을 세우려면 제목 사슬 앞 이만큼 안에서 맞아야 한다 — df 로는 도메인 낱말과 동사가 안 갈린다(실측 2026-09-11: `오늘` df 4).
 * 절의 주제 낱말은 절 제목에, 지나가는 말은 말단 표지에 선다. 말단에서만 맞으면 1 로 센다.
 */
export const SPEC_TITLE_HEAD_PARTS = 2;

/** 제목 겹침에서 세지 않는 낱말(언어 표 — `KO_PARTICLES` 와 같은 규율). 작은 저장소에서 접착제가 드문 낱말이 되는 것을 막는다. 명사만 — 기능 이름이 될 낱말은 넣지 마라. */
export const SPEC_TITLE_STOPWORDS: readonly string[] = [
  // 한국어 — 지시·시점·수량·정도
  '지금', '이번', '다음', '처음', '나중', '먼저', '아까', '여기', '거기', '저기',
  '이것', '그것', '저것', '하나', '둘째', '전부', '모두', '각각', '따로', '함께',
  // 한국어 — 문장 접착제
  '기능', '내용', '경우', '부분', '때문', '사실', '정말', '그냥', '조금', '아주',
  '우리', '너가', '내가', '대로', '만큼', '정도', '이상', '이하', '위에', '아래',
  '새로', '기존', '종전', '다시', '계속', '이제', '아직', '역시', '물론', '혹시',
  // 영어 — 지시·전치사·잡동사니
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'when', 'what',
  'how', 'why', 'use', 'using', 'add', 'fix', 'make', 'new', 'old', 'all',
];

/** 색인에서 빼는 폴더 이름(소문자 견줌 — 이름 판정이라 안전). 없으면 백업 사본이 원본을 상한 밖으로 민다(실측: 349장 중 229장 탈락). */
export const SPEC_DOC_SKIP_SEGMENTS: readonly string[] = [
  'backup', 'backups', 'bak', 'archive', 'archives', 'archived', '_archive', '_backup',
  'old', 'temp', 'tmp', 'trash', 'deprecated',
];

/** 색인에서 빼는 **파일 이름** 꼴(소문자로 견줌) — `x.bak.md`·`x_old.md`·`x-copy.md`·`x (copy).md`. */
export const SPEC_DOC_SKIP_FILE_PATTERN = '(?:[-_.](?:backup|bak|old|orig|copy)|\\s\\(copy\\))\\.(?:md|markdown|mdx)$';

/** 뿌리마다 후보로 모으는 문서 수 — 최근 수정 순으로 고르려면 상한(`SPEC_DOC_FILE_MAX`)보다 넉넉히 봐야 한다. */
export const SPEC_DOC_LIST_MAX = 500;

/** 상태에 싣는 "못 실은 문서" 목록 길이(수는 따로 센다 — 목록은 화면용, 수는 판정용). */
export const SPEC_INDEX_SKIPPED_LIST_MAX = 20;

/** 인용 대조 결과에 붙이는 파일 원문 길이 — 나란히 보기(§5.5 #17-44 ③(b))의 재료. */
export const SPEC_CITATION_ACTUAL_MAX = 300;

/** 이 줄 수를 넘는 파일의 `offset` 없는 통째 Read 는 부분 열람으로 강등한다(도구가 앞부분만 돌려준다). */
export const SPEC_FULL_READ_LINE_MAX = 4000;

/** `Grep` 매치 한 건이 덮는 것으로 치는 줄 수(문맥 인자가 없을 때). */
export const SPEC_GREP_CONTEXT_LINES = 4;

/** 절이 `satisfied` 가 되기 위한 최소 구간 커버 비율. */
export const SPEC_COVER_SATISFIED_RATIO = 0.8;

/** 기본 `Stop` 되돌림 횟수(세션당). */
export const SPEC_STOP_RETRY_DEFAULT = 1;

/** 되돌림 횟수 상한 — 사용자가 올려도 여기까지다. 막힌 채 끝나는 것이 최악이다. */
export const SPEC_STOP_RETRY_LIMIT = 3;

/** 히트맵이 파일당 들고 있는 열람 구간 수(§3.2.4 F′ — 키 개수 캡). */
export const SPEC_SPANS_PER_FILE_MAX = 200;

/** 원장이 드는 세션 수 상한. 넘으면 가장 오래 안 만진 세션부터 버린다. */
export const SPEC_LEDGER_SESSION_MAX = 200;

/** 세션당 게이트 이력 줄 수. */
export const SPEC_GATE_EVENT_MAX = 50;

/** 세션당 히트맵이 드는 파일 수. */
export const SPEC_LEDGER_FILE_MAX = 60;

/** 원장이 드는 프롬프트 앞부분 길이(할 일은 앞머리에 있다). 통째로 들면 붙여넣은 로그가 세션 수만큼 곱해진다(§3.2.4). */
export const SPEC_PROMPT_KEEP_CHARS = 4_000;

/** 세션당 기억하는 "건드린 경로" 수 — 경로 축 라우팅의 재료라 최근 것만 있으면 된다. */
export const SPEC_TOUCHED_PATH_MAX = 60;

/** 세션당 들고 있는 인용 대조 결과 수. 넘으면 오래된 것부터 버린다. */
export const SPEC_CITATION_SESSION_MAX = 120;

/** 전선에 싣는 히트맵 파일 수(원장의 `SPEC_LEDGER_FILE_MAX` 와 다르다 — §9 전선 예산). 필수 절이 가리키는 파일은 늘 싣는다. */
export const SPEC_WIRE_FILE_MAX = 24;

/** 전선에 싣는 파일당 구간 수. 겹친 구간은 원장에서 이미 합쳐져 있어 이 수면 한 문서를 다 그린다. */
export const SPEC_WIRE_SPANS_PER_FILE = 40;

/** 색인 캐시 수명 — 실시간 append 문서는 mtime 만으로 매 턴 빗나가 동기 읽기가 반복된다(§5.11). */
export const SPEC_INDEX_TTL_MS = 30_000;

/** 인용으로 인정하는 최소 글자 수 — 너무 짧으면 아무 문장에나 걸린다. */
export const SPEC_CITATION_MIN_CHARS = 12;

/** 인용 대조에서 한 번에 보는 최대 글자 수(긴 인용은 앞부분만 대조). */
export const SPEC_CITATION_MAX_CHARS = 600;

/** 프로젝트가 직접 지정하는 설정 파일(팀이 git 으로 공유할 수 있는 자리). */
export const SPEC_SETTINGS_FILE = '.vibisual/spec.json';

/** 화면 드롭다운이 쓰는 강도 목록 — 순서가 곧 강해지는 순서다. */
export const SPEC_GATE_STRENGTHS = ['observe', 'warn', 'enforce'] as const;

/** §5.5 #17-44 ⑧ — 층별 덮어쓰기 맵 칸 상한(세션이 사라져도 칸이 남아 늘기만 한다 — §3.2.4). 넘치면 먼저 적힌 칸부터 버린다. */
export const SPEC_SCOPE_ENTRY_MAX = 200;
