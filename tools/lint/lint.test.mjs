import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeSuppressions, orderPackages, planPool, suppressionsOf } from './lint.mjs';

const GB = 1024 ** 3;

test('오래 걸리는 패키지를 먼저 시작한다', () => {
  assert.deepEqual(orderPackages(['audio', 'shared', 'server', 'client']), ['client', 'server', 'audio', 'shared']);
});

test('코어와 메모리 중 적은 쪽에 맞추고, 작은 PC 에서도 하나는 돈다', () => {
  assert.deepEqual(planPool(32, 64 * GB), { processes: 16, threadsForHeavy: 2 });
  assert.deepEqual(planPool(4, 16 * GB), { processes: 3, threadsForHeavy: 1 });
  assert.deepEqual(planPool(16, 8 * GB), { processes: 2, threadsForHeavy: 1 });
  assert.deepEqual(planPool(1, 2 * GB), { processes: 1, threadsForHeavy: 1 });
});

test('패키지마다 제 몫만 받고, 합치면 이름순으로 원래대로 돌아온다', () => {
  const all = {
    'packages/client/src/a.tsx': { rule: { count: 1 } },
    'packages/client-extra/src/b.ts': { rule: { count: 2 } },
    'packages/server/src/c.ts': { rule: { count: 3 } },
  };
  const parts = ['server', 'client-extra', 'client'].map((name) => suppressionsOf(all, name));
  assert.deepEqual(Object.keys(parts[2]), ['packages/client/src/a.tsx']);
  assert.equal(JSON.stringify(mergeSuppressions(parts)), JSON.stringify({
    'packages/client-extra/src/b.ts': all['packages/client-extra/src/b.ts'],
    'packages/client/src/a.tsx': all['packages/client/src/a.tsx'],
    'packages/server/src/c.ts': all['packages/server/src/c.ts'],
  }));
});
