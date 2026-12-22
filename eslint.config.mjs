// 규칙은 넷뿐이다 — 훅 규칙 둘, 기다리지 않은 Promise, 쓰지 않는 예외 표시. 모양·따옴표·줄바꿈 규칙은 넣지 않는다.
// 이미 있던 위반은 eslint-suppressions.json 에 얼려 두고 새로 생기는 것만 막는다. 쓰는 법은 `pnpm lint` / `pnpm lint:baseline`.
import reactHooks from 'eslint-plugin-react-hooks';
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

export default [
  { ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', 'packages/compute/src/generated/**'] },
  {
    files: [SOURCES],
    plugins: { '@typescript-eslint': tseslint.plugin },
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
