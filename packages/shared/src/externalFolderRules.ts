/** 외부 폴더 표시 규약 · 웹 버블 묶기 · 도메인 버블 상한(§2.1 · §5.23). */
import type { WebGroupSettings, WebOpenTarget, WebKind } from './types.js';

// ─── 외부 폴더 표시 규약 (§2.1 — 요약 · 예산 · 접기 · 이름) ───

/** 외부 노드 키 표식(`<워크트리 접두>__ext__<절대경로>`). 서버 `EXT_KEY_MARK` 와 §5.1 #2-1 (B) `kindBundle.ts` 가 이 값 하나로 조립·해체한다. */
export const EXTERNAL_NODE_KEY_MARK = '__ext__';

/** (A) 접합 버블이 보이는 자손 이름 칩 수(라벨이 경로뿐이라 안을 말해 준다). 넘치면 `+N`. */
export const EXTERNAL_SUMMARY_CHIPS = 3;

/** (B) 최상위 외부 폴더 예산 기본값 — 개수는 이 값, 무엇이 보일지는 활동이 정한다. 핀(`preservePinned`)은 세지 않는다. */
export const EXTERNAL_TOP_BUDGET_DEFAULT = 12;

/** (B) 사용자가 옵션창에서 예산을 조절할 때의 허용 범위(클램프 경계). */
export const EXTERNAL_TOP_BUDGET_BOUNDS = { MIN: 1, MAX: 40 } as const;

/**
 * 외부 폴더 경로의 앞쪽 N단계가 같으면 한 버블로 모은다. 드라이브·루트·UNC 공유명은 단계에 세지 않는다.
 * 머신 기본값이다 — 프로젝트별 값(`ProjectCheckpoint.externalFolderMergeDepth`)이 있으면 그쪽이 이긴다(§2.1 #5).
 */
export const EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT = 2;

/** `0`은 경로 깊이 통합 끄기. 내부 폴더에는 적용하지 않는다. */
export const EXTERNAL_FOLDER_MERGE_DEPTH_BOUNDS = { MIN: 0, MAX: 20 } as const;

/** (B) 한 부모에서 꺼낼 자식 수 — 없으면 같은 성격의 형제들이 예산을 다 먹어 접합 트리가 무너진다. 남은 예산은 다른 가지로 간다(여러 자리를 넓게). */
export const EXTERNAL_PROMOTION_PER_PARENT = 3;

/**
 * (B) 승격 점수의 최근성 **반감기**. 이 시간이 지날 때마다 같은 접촉 횟수의 무게가 절반이 된다.
 * 계단이 아니라 연속 감쇠라 경계에서 순위가 튀지 않는다(튀면 같은 폴더가 나타났다 사라진다).
 */
export const EXTERNAL_PROMOTION_HALF_LIFE_MS = 30 * 60 * 1000;

/**
 * (C) 살아 있을 수 있는 `external_folder` 총량. 넘치면 **가장 식은 것부터** 걷는다.
 * 핀·활성 에이전트 참조가 있는 폴더는 대상이 아니다(§2.4 TTL 소멸과 같은 성격).
 */
export const EXTERNAL_FOLDER_MAX = 60;

/** (D) 알려진 자리 사전의 한 줄. 화면 문구가 아니라 **i18n 키**를 돌려주기 위한 표다. */
export interface ExternalPlacePattern {
  /** i18n 키 접미사 — 화면 문구는 클라이언트가 `canvas.externalPlace.<key>` 로 고른다. */
  readonly key: string;
  /** 어느 기준 경로에 상대인가. `any` 는 절대경로 전체에서 찾는다. */
  readonly base: 'home' | 'temp' | 'any';
  /** 기준 경로로부터의 상대 경로(또는 `any` 면 절대경로)에 대한 판정. */
  readonly test: RegExp;
}

/** (D) 알려진 자리 사전 — slug·UUID 대신 자리 이름을 라벨로(경로·노드 키는 그대로). 순서가 우선순위. 이 표가 정본이다 — 코드에 자리 이름을 박지 않는다(§3.3). */
export const EXTERNAL_PLACE_PATTERNS: readonly ExternalPlacePattern[] = [
  { key: 'claudeMemory', base: 'home', test: /^\.claude\/projects\/[^/]+\/memory$/ },
  { key: 'claudeProject', base: 'home', test: /^\.claude\/projects\/[^/]+$/ },
  { key: 'claudeProjects', base: 'home', test: /^\.claude\/projects$/ },
  { key: 'claudeSkills', base: 'home', test: /^\.claude\/skills(\/.*)?$/ },
  { key: 'claudeAgents', base: 'home', test: /^\.claude\/agents(\/.*)?$/ },
  { key: 'claudeCache', base: 'home', test: /^\.claude\/cache(\/.*)?$/ },
  { key: 'claudeHome', base: 'home', test: /^\.claude$/ },
  { key: 'codexHome', base: 'home', test: /^\.codex(\/.*)?$/ },
  { key: 'vibisualRules', base: 'home', test: /^\.vibisual\/rules(\/.*)?$/ },
  // 자동 목표의 절차 저장고(`.vibisual/skills`)는 **프로젝트 밑**이라 여기 오지 않는다 — 이 표의
  // 기준은 홈·임시·절대경로뿐이다. 폐기된 홈 `\.vibisual/brain` 자리는 §5.5 ⑲ 에서 뺐다.
  { key: 'vibisualHome', base: 'home', test: /^\.vibisual$/ },
  { key: 'claudeTemp', base: 'temp', test: /^claude(\/.*)?$/ },
  { key: 'tempRoot', base: 'temp', test: /^$/ },
  // `any` — 홈·임시 기준으로는 못 잡는 자리(설치 위치·앱 로그는 OS 마다 경로가 다르다).
  { key: 'appLogs', base: 'any', test: /\/@vibisual\/desktop\/logs$/ },
  { key: 'appInstall', base: 'any', test: /\/(programs\/vibisual|vibisual\.app|opt\/vibisual)(\/.*)?$/i },
];

// ─── 폴더 목록 지연 로딩 (§7.5) ───

/** `GET /api/folder-files` 한 쪽 크기 — 바닥에 닿으면 다음 장. 통째 재귀는 홈 폴더가 61만 항목·83MB 라 창이 멈춘다(§7.5). */
export const FOLDER_FILES_PAGE_SIZE = 100;

/**
 * 클라이언트가 `limit` 을 직접 줄 때 서버가 잘라 내는 상한.
 * 한 번의 요청이 페이지 개념을 무력화하고 통째 열거로 되돌아가는 것을 막는다.
 */
export const FOLDER_FILES_PAGE_MAX = 500;

// ─── 도메인 버블 상한 (§5.23) ───

/** 도메인 버블당 쌓이는 항목 기본 상한. 노드에 `maxWebEntries` 가 없으면 이 값. */
export const DEFAULT_MAX_WEB_ENTRIES = 20;
/** 사용자가 패널에서 도메인별 최대 개수를 편집할 때 허용 범위(클램프 경계). */
export const WEB_ENTRY_MAX_BOUNDS = { MIN: 1, MAX: 100 } as const;
/** 한 항목이 들고 있는 문자열(결과 요약·물음·검색어) 한 칸의 상한 — §3.2.3 C축. */
export const WEB_ENTRY_TEXT_MAX = 2000;
/** 한 검색 항목이 기억하는 결과 호스트 수 상한 — 칩이 줄을 넘기지 않게. */
export const WEB_ENTRY_RESULT_HOSTS_MAX = 8;
/**
 * `WebSearch` 를 모으는 의사 호스트. 검색은 특정 사이트를 부르는 일이 아니라 호스트가 없다 —
 * 결과에 나온 도메인으로 버블을 만들면 캔버스가 검색 결과 목록이 된다(§5.23).
 */
export const WEB_SEARCH_HOST = 'web-search';
/** 도메인 노드 키의 표식 — `__web__<host>`. 키 조립·해체가 한 자리에서 나오게 한다. */
export const WEB_KEY_MARK = '__web__';
/** 도메인 버블을 만드는 도구들. 이 집합 밖은 이 축이 보지 않는다. */
export const WEB_TOOLS: ReadonlySet<string> = new Set(['WebFetch', 'WebSearch']);

// ─── 웹 버블 묶기 (§5.23) ───

/** 묶기 기본값(같은 사이트·비슷한 종류·에이전트마다 6개) — 기본 켬(안 묶으면 버블이 너무 많다). 끄면 호스트마다 하나. */
export const WEB_GROUP_DEFAULTS: Readonly<WebGroupSettings> = { sameSite: true, byKind: true, maxPerAgent: 6 };
/** 묶지 않음 — 그래프 엔진의 씨앗. 앱 기본값은 부팅 때 밀어 넣는다(엔진 시험이 앱 기본값에 끌려가지 않게). */
export const WEB_GROUP_OFF: Readonly<WebGroupSettings> = { sameSite: false, byKind: false, maxPerAgent: 0 };
/** (C) 에이전트마다 따로 세울 웹 버블 수의 범위. `0` = 상한 없음, `1` = 에이전트마다 하나. */
export const WEB_GROUP_MAX_BOUNDS = { MIN: 0, MAX: 40 } as const;

// ─── 웹 버블 더블클릭 (§5.23 「더블클릭」) ───

/** 더블클릭이 고를 수 있는 열 곳 — 옵션창 고르기 칸이 이 순서로 그린다. */
export const WEB_OPEN_TARGETS: readonly WebOpenTarget[] = ['external', 'iframe'];
/** 기본 선택은 바깥 브라우저다. */
export const WEB_OPEN_TARGET_DEFAULT: WebOpenTarget = 'external';
/** 도메인 버블이 여는 iframe 탭의 id 접두 — `web-<버블 id>`. 버블마다 탭 하나(다시 누르면 같은 탭이 옮겨 간다). */
export const WEB_PAGE_TAB_PREFIX = 'web-';
/**
 * 인터넷 페이지 격리 웹뷰 partition. `persist:` ❌ — 쿠키·저장소가 메모리에만 산다. 기본 세션(`vibproxy://`·전부 허락 권한 처리기)과 갈라 두는 것이 격리의 핵심.
 * 렌더러 `<webview partition>`·main `will-attach-webview` 가 같이 쓴다.
 */
export const WEB_PAGE_PARTITION = 'vibisual-web';

/** (A) 끝 두 칸이 사이트가 아닌 접미사(`co.uk`·`github.io` 류) — 한 칸 더 붙여 사이트로 본다. 호스팅을 빼면 남남의 `*.github.io` 가 한 버블에 묶인다. */
export const WEB_SITE_SUFFIXES: ReadonlySet<string> = new Set([
  // 나라별 두 칸 접미사
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk', 'ltd.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'org.nz', 'net.nz', 'ac.nz', 'govt.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'gr.jp', 'ed.jp', 'lg.jp',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr', 'ac.kr', 're.kr', 'pe.kr', 'hs.kr', 'sc.kr', 'es.kr', 'ms.kr', 'kg.kr',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.tw', 'org.tw', 'net.tw', 'edu.tw', 'gov.tw', 'idv.tw',
  'com.hk', 'org.hk', 'net.hk', 'edu.hk', 'gov.hk',
  'com.sg', 'org.sg', 'net.sg', 'edu.sg', 'gov.sg',
  'co.in', 'net.in', 'org.in', 'ac.in', 'gov.in', 'firm.in', 'gen.in', 'ind.in',
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br',
  'com.mx', 'org.mx', 'gob.mx', 'edu.mx', 'net.mx',
  'com.ar', 'org.ar', 'gob.ar', 'net.ar',
  'co.za', 'org.za', 'gov.za', 'ac.za', 'net.za',
  'com.tr', 'org.tr', 'gov.tr', 'edu.tr', 'net.tr',
  'co.id', 'or.id', 'ac.id', 'go.id', 'web.id', 'my.id',
  'com.my', 'org.my', 'net.my', 'edu.my', 'gov.my',
  'com.ph', 'org.ph', 'net.ph', 'gov.ph', 'edu.ph',
  'com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn',
  'co.th', 'or.th', 'ac.th', 'go.th', 'in.th',
  'co.il', 'org.il', 'ac.il', 'gov.il',
  'com.sa', 'com.eg', 'com.pk', 'com.ng', 'com.ua', 'com.co', 'com.pe', 'com.uy', 'com.ec', 'co.ke', 'com.bd',
  // 칸마다 주인이 다른 호스팅
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com',
  'herokuapp.com', 'readthedocs.io', 'blogspot.com', 'azurewebsites.net', 'azurestaticapps.net', 'cloudfront.net',
  'appspot.com', 'glitch.me', 'surge.sh', 'fly.dev', 'onrender.com', 'deno.dev', 'replit.app', 'repl.co',
  'ngrok.io', 'ngrok-free.app', 'csb.app', 'stackblitz.io', 'gitbook.io', 'notion.site', 'neocities.org',
]);

/** (B) 종류의 정본 순서 — 같은 크기의 묶음은 이 순서로 선다(스냅샷마다 흔들리지 않게). */
export const WEB_KINDS: readonly WebKind[] = ['search', 'docs', 'code', 'package', 'qa', 'spec', 'article', 'video'];

/**
 * (B) **호스트 그대로**의 종류 — 같은 사이트 안에서도 하는 일이 다른 호스트(`pkg.go.dev` 는 패키지, `go.dev` 는
 * 문서)와 검색 엔진처럼 **사이트로 넓히면 틀리는** 것만 둔다(`cloud.google.com` 은 검색이 아니다).
 */
export const WEB_KIND_HOSTS: Readonly<Record<string, WebKind>> = {
  'google.com': 'search', 'www.google.com': 'search', 'bing.com': 'search', 'www.bing.com': 'search',
  'duckduckgo.com': 'search', 'html.duckduckgo.com': 'search', 'lite.duckduckgo.com': 'search',
  'search.brave.com': 'search', 'kagi.com': 'search', 'search.yahoo.com': 'search', 'search.naver.com': 'search',
  'www.baidu.com': 'search', 'yandex.com': 'search', 'perplexity.ai': 'search', 'www.perplexity.ai': 'search',
  'www.ecosia.org': 'search', 'www.startpage.com': 'search', 'startpage.com': 'search',
  'pkg.go.dev': 'package', 'cdnjs.cloudflare.com': 'package', 'repo.maven.apache.org': 'package',
  'search.maven.org': 'package', 'central.sonatype.com': 'package',
  'news.ycombinator.com': 'qa', 'groups.google.com': 'qa',
  'html.spec.whatwg.org': 'spec', 'datatracker.ietf.org': 'spec',
};

/** (B) 하위 도메인 머리의 종류(`docs.`·`blog.`, `www` 는 건너뜀). 모호한 머리(`api.`·`code.`·`dev.`)는 일부러 뺐다 — `code.claude.com` 은 문서다(경로 판정이 맡는다). */
export const WEB_KIND_SUBDOMAINS: Readonly<Record<string, WebKind>> = {
  docs: 'docs', doc: 'docs', developer: 'docs', developers: 'docs', learn: 'docs', reference: 'docs',
  manual: 'docs', guide: 'docs', guides: 'docs', documentation: 'docs', devdocs: 'docs', help: 'docs',
  support: 'docs', wiki: 'docs', kb: 'docs', tutorial: 'docs', tutorials: 'docs',
  blog: 'article', blogs: 'article', news: 'article', engineering: 'article', press: 'article',
  forum: 'qa', forums: 'qa', discuss: 'qa', discussion: 'qa', discourse: 'qa', community: 'qa', answers: 'qa',
  ask: 'qa', bugs: 'qa', issues: 'qa', bugzilla: 'qa', tracker: 'qa',
  spec: 'spec', specs: 'spec', standards: 'spec', drafts: 'spec',
  git: 'code', gitlab: 'code', raw: 'code', gist: 'code', svn: 'code', hg: 'code',
  registry: 'package', pkg: 'package', packages: 'package', repo: 'package',
  video: 'video', videos: 'video',
};

/**
 * (B) **사이트(와 그 위 접미사)**의 종류 — 사이트 전체가 한 가지 일을 하는 곳. 사이트에서 시작해 접미사로
 * 올라가며 찾는다(`x.readthedocs.io` → `readthedocs.io`).
 */
export const WEB_KIND_SITES: Readonly<Record<string, WebKind>> = {
  // 코드 저장소·놀이터
  'github.com': 'code', 'githubusercontent.com': 'code', 'gitlab.com': 'code', 'bitbucket.org': 'code',
  'codeberg.org': 'code', 'sourceforge.net': 'code', 'sourcegraph.com': 'code', 'googlesource.com': 'code',
  'sr.ht': 'code', 'gitee.com': 'code', 'gitea.com': 'code', 'launchpad.net': 'code', 'codepen.io': 'code',
  'jsfiddle.net': 'code', 'codesandbox.io': 'code', 'stackblitz.com': 'code', 'replit.com': 'code',
  'glitch.com': 'code', 'huggingface.co': 'code',
  // 패키지
  'npmjs.com': 'package', 'npmjs.org': 'package', 'yarnpkg.com': 'package', 'pypi.org': 'package',
  'crates.io': 'package', 'rubygems.org': 'package', 'packagist.org': 'package', 'nuget.org': 'package',
  'mvnrepository.com': 'package', 'maven.org': 'package', 'jsdelivr.com': 'package', 'jsdelivr.net': 'package',
  'unpkg.com': 'package', 'bundlephobia.com': 'package', 'packagephobia.com': 'package', 'libraries.io': 'package',
  'deno.land': 'package', 'jsr.io': 'package', 'hex.pm': 'package', 'pub.dev': 'package', 'cocoapods.org': 'package',
  'anaconda.org': 'package', 'conda-forge.org': 'package', 'chocolatey.org': 'package', 'brew.sh': 'package',
  'snapcraft.io': 'package', 'flathub.org': 'package', 'socket.dev': 'package', 'npmtrends.com': 'package',
  'skypack.dev': 'package', 'esm.sh': 'package', 'cdnjs.com': 'package',
  // 질문·토론
  'stackoverflow.com': 'qa', 'stackexchange.com': 'qa', 'superuser.com': 'qa', 'serverfault.com': 'qa',
  'askubuntu.com': 'qa', 'mathoverflow.net': 'qa', 'reddit.com': 'qa', 'redd.it': 'qa', 'quora.com': 'qa',
  'lobste.rs': 'qa',
  // 표준·명세
  'w3.org': 'spec', 'whatwg.org': 'spec', 'tc39.es': 'spec', 'ietf.org': 'spec', 'rfc-editor.org': 'spec',
  'ecma-international.org': 'spec', 'unicode.org': 'spec', 'iso.org': 'spec', 'khronos.org': 'spec',
  'json-schema.org': 'spec', 'semver.org': 'spec', 'commonmark.org': 'spec', 'csswg.org': 'spec',
  'webassembly.org': 'spec', 'opengroup.org': 'spec', 'iana.org': 'spec', 'chromestatus.com': 'spec',
  'caniuse.com': 'spec',
  // 글·위키·논문
  'wikipedia.org': 'article', 'wikimedia.org': 'article', 'wikiwand.com': 'article', 'medium.com': 'article',
  'dev.to': 'article', 'substack.com': 'article', 'hashnode.com': 'article', 'hashnode.dev': 'article',
  'velog.io': 'article', 'tistory.com': 'article', 'brunch.co.kr': 'article', 'zenn.dev': 'article',
  'qiita.com': 'article', 'note.com': 'article', 'freecodecamp.org': 'article', 'smashingmagazine.com': 'article',
  'css-tricks.com': 'article', 'infoq.com': 'article', 'thenewstack.io': 'article', 'hackernoon.com': 'article',
  'baeldung.com': 'article', 'geeksforgeeks.org': 'article', 'arxiv.org': 'article', 'acm.org': 'article',
  'ieee.org': 'article', 'techcrunch.com': 'article', 'theverge.com': 'article', 'arstechnica.com': 'article',
  // 영상
  'youtube.com': 'video', 'youtu.be': 'video', 'vimeo.com': 'video', 'twitch.tv': 'video', 'bilibili.com': 'video',
  'loom.com': 'video',
  // 문서
  'readthedocs.io': 'docs', 'readthedocs.org': 'docs', 'gitbook.io': 'docs', 'github.io': 'docs', 'devdocs.io': 'docs',
  'docs.rs': 'docs', 'go.dev': 'docs', 'nodejs.org': 'docs', 'nodejs.dev': 'docs', 'python.org': 'docs',
  'react.dev': 'docs', 'reactjs.org': 'docs', 'vuejs.org': 'docs', 'angular.dev': 'docs', 'angular.io': 'docs',
  'svelte.dev': 'docs', 'nextjs.org': 'docs', 'vitejs.dev': 'docs', 'vite.dev': 'docs', 'vitest.dev': 'docs',
  'webpack.js.org': 'docs', 'rollupjs.org': 'docs', 'typescriptlang.org': 'docs', 'electronjs.org': 'docs',
  'electron.build': 'docs', 'tailwindcss.com': 'docs', 'web.dev': 'docs', 'v8.dev': 'docs', 'chromium.org': 'docs',
  'webkit.org': 'docs', 'rust-lang.org': 'docs', 'cppreference.com': 'docs', 'cplusplus.com': 'docs',
  'man7.org': 'docs', 'gnu.org': 'docs', 'ss64.com': 'docs', 'w3schools.com': 'docs', 'tutorialspoint.com': 'docs',
  'javatpoint.com': 'docs', 'swift.org': 'docs', 'kotlinlang.org': 'docs', 'dart.dev': 'docs', 'flutter.dev': 'docs',
  'php.net': 'docs', 'ruby-lang.org': 'docs', 'postgresql.org': 'docs', 'sqlite.org': 'docs', 'redis.io': 'docs',
  'kubernetes.io': 'docs', 'nginx.org': 'docs', 'expressjs.com': 'docs', 'nestjs.com': 'docs', 'fastify.dev': 'docs',
  'bun.sh': 'docs', 'pnpm.io': 'docs', 'eslint.org': 'docs', 'prettier.io': 'docs', 'jestjs.io': 'docs',
  'playwright.dev': 'docs', 'testing-library.com': 'docs', 'reactflow.dev': 'docs', 'xyflow.com': 'docs',
  'tanstack.com': 'docs', 'redux.js.org': 'docs', 'threejs.org': 'docs', 'd3js.org': 'docs', 'motion.dev': 'docs',
  'gsap.com': 'docs', 'remotion.dev': 'docs', 'pixijs.com': 'docs', 'babylonjs.com': 'docs',
  'godotengine.org': 'docs',
};

/** (B) 주소 경로의 종류(표에 없는 사이트용). 순서가 우선순위 — 넓은 문서 판정이 맨 뒤라야 `/blog/` 가 글로 남는다. 한 호스트의 주소들은 다수결, 같으면 최근 것. */
export const WEB_KIND_PATHS: readonly { readonly kind: WebKind; readonly test: RegExp }[] = [
  // `/TR/` 는 W3C 의 대문자 경로라 대소문자를 가린다(`/tr/` 는 터키어 로케일 경로다).
  { kind: 'spec', test: /\/(?:specs?|rfcs?|standards?)(?:[/.?#]|$)|\/TR\// },
  { kind: 'qa', test: /\/(?:questions|discussions?|forums?|threads?|issues|community|t)(?:[/?#]|$)/i },
  { kind: 'code', test: /\/(?:blob|tree|commits?|pull|compare|raw)\//i },
  { kind: 'package', test: /\/(?:package|packages|crates?|gems?)\//i },
  { kind: 'video', test: /\/(?:watch|videos?|embed)(?:[/?#]|$)/i },
  { kind: 'article', test: /\/(?:blogs?|posts?|articles?|news|stories|story|@[^/]+)(?:[/?#]|$)/i },
  {
    kind: 'docs',
    test: /\/(?:docs?|documentation|reference|references|api|apis|manuals?|man|guides?|learn|tutorials?|handbook|how-?to|cookbook|getting-started|quickstart|library|sdk|kb|help|wiki)(?:[/.?#]|$)/i,
  },
];
