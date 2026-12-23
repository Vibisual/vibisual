import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    // 준비 단계에서 git 을 여러 번 띄우는 시험이 있다 — 기본값 10초는 전체 시험이 함께 돌 때 모자란다.
    hookTimeout: 30000,
    // better-sqlite3 native binding이 ESM 컨텍스트에서 문제 없도록 pool 제한
    pool: 'forks',
  },
});
