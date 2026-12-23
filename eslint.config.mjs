// 규칙은 여섯뿐이다 — 훅 규칙 둘, 기다리지 않은 Promise, 쓰지 않는 예외 표시, 앱을 영영 멈출 수 있는 정규식·시간 제한 없는 동기 자식 프로세스(§9 「끝나지 않는 멈춤」).
// 모양·따옴표·줄바꿈 규칙은 넣지 않는다.
// 이미 있던 위반은 eslint-suppressions.json 에 얼려 두고 새로 생기는 것만 막는다. 쓰는 법은 `pnpm lint` / `pnpm lint:baseline`.
import reactHooks from 'eslint-plugin-react-hooks';
import redos from 'eslint-plugin-redos';
import tseslint from 'typescript-eslint';

const SOURCES = 'packages/*/src/**/*.{ts,tsx}';
/** React 를 쓰는 패키지. 나머지에서는 이름이 `use` 로 시작하는 평범한 함수를 훅으로 잘못 본다. */
const REACT_SOURCES = 'packages/{client,memo,plugins}/src/**/*.{ts,tsx}';

/** 그 패키지의 tsconfig 가 빼 둔 파일 — 타입 정보가 없어 타입이 필요한 규칙은 돌 수 없고, 나머지 셋만 본다. */
const OUTSIDE_TSCONFIG = [
  'packages/desktop/src/preload/index.d.ts',
  'packages/{audio,compute,memo,plugins,video}/src/**/*.test.{ts,tsx}',
  'packages/memo/src/server/testHost.ts',
  'packages/plugins/src/testkit/**',
  'packages/server/src/**/__tests__/**',
  'packages/shared/src/__tests__/**',
];

/** 메인 스레드에서 도는 코드. 여기서 끝나지 않는 동기 호출은 앱 전체를 세운다. */
const MAIN_THREAD_SOURCES = 'packages/{server,shared,plugins,memo}/src/**/*.ts';
const DESKTOP_MAIN_SOURCES = 'packages/desktop/src/main/**/*.ts';

export default [
  { ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', 'packages/compute/src/generated/**'] },
  {
    files: [SOURCES],
    plugins: { '@typescript-eslint': tseslint.plugin, redos },
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', {
        // 동기 콜백을 준 `act` 도 타입은 Promise 라 전부 걸린다. 비동기 콜백을 안 기다리면 React 가 실행 중에 경고한다.
        allowForKnownSafeCalls: [
          { from: 'package', package: 'react', name: 'act' },
          { from: 'package', package: 'react-test-renderer', name: 'act' },
        ],
      }],
      // 지수로 느려지는 것만 막는다 — 제곱은 실행 중에 V8 의 선형 엔진이 받는다(`desktop/src/main/regexpGuard.ts`).
      'redos/no-vulnerable': ['error', { permittableComplexities: ['polynomial'], timeout: 5000 }],
    },
  },
  {
    files: [MAIN_THREAD_SOURCES, DESKTOP_MAIN_SOURCES],
    ignores: ['**/*.test.ts', '**/testkit/**', '**/*testHelpers.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "CallExpression[callee.name=/^(execSync|execFileSync|spawnSync)$/]:not(:has(ObjectExpression > Property[key.name='timeout']))",
        message: '동기 자식 프로세스에는 timeout 을 준다 — 답하지 않는 프로그램 하나가 앱 전체를 세운다.',
      }],
    },
  },
  {
    files: [REACT_SOURCES],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: OUTSIDE_TSCONFIG,
    languageOptions: { parserOptions: { projectService: false } },
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
];
