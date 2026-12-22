/**
 * §9 「훅 입구를 메인 스레드에서 떼어 낸다」 (B) — 멈춤 줄에 붙는 "그 사이 메인에서 돈 일" 요약.
 * 고리·자르기·겹침 몫은 손으로 넣은 구간으로, 미들웨어 이름은 가짜 요청과 실제 Express 로 고정한다.
 */
import type { Server } from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  __resetMainTasksForTest,
  apiTaskLabel,
  bootStageMarker,
  collapseApiPath,
  MAIN_TASK_MIN_MS,
  MAIN_TASK_RING_SIZE,
  mainTaskMiddleware,
  recordMainTask,
  runMainTask,
  summarizeMainTasks,
  type MainTaskRequest,
} from './mainTaskLog.js';

afterEach(() => {
  __resetMainTasksForTest();
  vi.restoreAllMocks();
});

/** performance.now 를 차례로 이 값들로 돌려준다(다 쓰면 마지막 값). */
function clockSequence(...values: number[]): void {
  let i = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => values[Math.min(i++, values.length - 1)] ?? 0);
}

describe('고리', () => {
  it('문턱보다 짧은 일·뒤집힌 구간·NaN 은 적지 않는다', () => {
    recordMainTask('tiny', 0, MAIN_TASK_MIN_MS - 0.01);
    recordMainTask('reversed', 10, 5);
    recordMainTask('nan', Number.NaN, 5);
    expect(summarizeMainTasks(-1, 100)).toBe('');
    recordMainTask('edge', 0, MAIN_TASK_MIN_MS);
    expect(summarizeMainTasks(-1, 100)).toBe('edge 0ms×1');
  });

  it('꽉 차면 가장 오래된 칸부터 덮는다', () => {
    for (let i = 0; i < 10; i += 1) recordMainTask('old', i, i + 1);
    for (let i = 10; i < MAIN_TASK_RING_SIZE + 10; i += 1) recordMainTask('new', i, i + 1);
    expect(summarizeMainTasks(0, Number.POSITIVE_INFINITY)).toBe(`new ${MAIN_TASK_RING_SIZE}ms×${MAIN_TASK_RING_SIZE}`);
    recordMainTask('newest', MAIN_TASK_RING_SIZE + 10, MAIN_TASK_RING_SIZE + 15);
    expect(summarizeMainTasks(0, Number.POSITIVE_INFINITY, 5)).toBe(`new ${MAIN_TASK_RING_SIZE - 1}ms×${MAIN_TASK_RING_SIZE - 1}, newest 5ms×1`);
  });
});

describe('요약', () => {
  it('창에 걸친 몫만 잘라 센다 — 창 밖의 일은 빠진다', () => {
    recordMainTask('before', 0, 90);
    recordMainTask('straddle-start', 80, 130);
    recordMainTask('inside', 140, 160);
    recordMainTask('straddle-end', 190, 260);
    recordMainTask('after', 300, 400);
    expect(summarizeMainTasks(100, 200, 10)).toBe('straddle-start 30ms×1, inside 20ms×1, straddle-end 10ms×1');
  });

  it('창 전체를 덮은 일도 창 길이만큼만', () => {
    recordMainTask('sweep', 0, 1000);
    expect(summarizeMainTasks(400, 650)).toBe('sweep 250ms×1');
  });

  it('이름별로 더해 긴 순 상위 limit 개 — 같으면 횟수가 많은 쪽', () => {
    recordMainTask('checkpoint', 0, 120);
    for (let i = 0; i < 42; i += 1) recordMainTask('api:POST /api/hook-event', 200 + i * 10, 200 + i * 10 + 4);
    recordMainTask('snapshot', 700, 900);
    recordMainTask('snapshot', 1000, 1100);
    recordMainTask('snapshot', 1200, 1312);
    recordMainTask('sweep', 1400, 1410);
    recordMainTask('a', 1500, 1510);
    recordMainTask('b', 1600, 1605);
    recordMainTask('b', 1610, 1615);
    expect(summarizeMainTasks(0, 2000)).toBe('snapshot 412ms×3, api:POST /api/hook-event 168ms×42, checkpoint 120ms×1');
    expect(summarizeMainTasks(0, 2000, 1)).toBe('snapshot 412ms×3');
    expect(summarizeMainTasks(1400, 2000)).toBe('b 10ms×2, a 10ms×1, sweep 10ms×1');
  });

  it('안에서 돈 일은 바깥에서 빼고 센다 — 합이 창 길이를 넘지 않는다', () => {
    recordMainTask('snapshot', 10, 70);
    recordMainTask('api:POST /api/hook-event', 0, 100);
    expect(summarizeMainTasks(0, 100)).toBe('snapshot 60ms×1, api:POST /api/hook-event 40ms×1');
  });

  it('어긋나게 겹친 일도 한 ms 를 두 번 세지 않는다', () => {
    recordMainTask('outer', 0, 10);
    recordMainTask('a', 1, 5);
    recordMainTask('b', 3, 7);
    // outer [0,1]+[7,10], a [1,3], b [3,7] — 합 10.
    expect(summarizeMainTasks(0, 10)).toBe('b 4ms×1, outer 4ms×1, a 2ms×1');
  });

  it('빈 창·뒤집힌 창·limit 0 은 빈 글', () => {
    recordMainTask('x', 0, 10);
    expect(summarizeMainTasks(20, 30)).toBe('');
    expect(summarizeMainTasks(10, 0)).toBe('');
    expect(summarizeMainTasks(0, 10, 0)).toBe('');
  });
});

describe('runMainTask', () => {
  it('fn 의 값을 돌려주고 그 구간을 적는다', () => {
    clockSequence(10, 15);
    expect(runMainTask('snapshot', () => 7)).toBe(7);
    vi.restoreAllMocks();
    expect(summarizeMainTasks(0, 100)).toBe('snapshot 5ms×1');
  });

  it('fn 이 던져도 그대로 올리고 구간은 적는다', () => {
    clockSequence(10, 13);
    expect(() => runMainTask('checkpoint', () => { throw new Error('disk full'); })).toThrow('disk full');
    vi.restoreAllMocks();
    expect(summarizeMainTasks(0, 100)).toBe('checkpoint 3ms×1');
  });
});

describe('부팅 구간', () => {
  it('다음 구간을 열 때 앞 구간을 적고, 끝을 알리면 마지막 구간까지 적는다', () => {
    const at = performance.now();
    const spin = (): void => { const until = performance.now() + 3; while (performance.now() < until); };
    const stage = bootStageMarker();
    stage('routes');
    spin();
    stage('projects');
    spin();
    stage(null);
    stage(null);
    const text = summarizeMainTasks(at, performance.now());
    expect(text).toContain('boot:routes');
    expect(text).toContain('boot:projects');
  });
});

describe('요청 이름', () => {
  it('맞은 경로 틀을 쓴다 — 하위 라우터면 붙은 자리까지', () => {
    expect(apiTaskLabel({ method: 'POST', baseUrl: '', route: { path: '/api/hook-event' } })).toBe('api:POST /api/hook-event');
    expect(apiTaskLabel({ method: 'GET', baseUrl: '/api/projects', route: { path: '/:id' } })).toBe('api:GET /api/projects/:id');
    expect(apiTaskLabel({ method: 'GET', baseUrl: '/api/projects', route: { path: '/' } })).toBe('api:GET /api/projects');
  });

  it('틀이 없으면 id 같은 마디를 접은 앞 세 마디 — 요청마다 이름이 새로 생기지 않는다', () => {
    expect(collapseApiPath('/api/sessions/5f2c9a7e-1b2c-4d3e-8f90-123456789abc/events/42?x=1')).toBe('/api/sessions/:id/*');
    expect(collapseApiPath('/api/agents/1733651234567')).toBe('/api/agents/:id');
    expect(collapseApiPath('/assets/index-DdA3x9Qa.js')).toBe('/assets/:id');
    expect(collapseApiPath('/api/file/C%3A%5Cwork')).toBe('/api/file/:id');
    expect(collapseApiPath('/api/app/vibi3d')).toBe('/api/app/vibi3d');
    expect(collapseApiPath('/')).toBe('/');
    expect(collapseApiPath('')).toBe('/');
    // 정규식 틀(문자열이 아닌 route.path)도 접은 경로로.
    expect(apiTaskLabel({ method: 'GET', originalUrl: '/api/x/123', route: { path: /^\/api\/x/ } })).toBe('api:GET /api/x/:id');
  });
});

describe('mainTaskMiddleware', () => {
  it('next() 의 동기 구간을 next 뒤에 정해진 경로 틀 이름으로 적는다', () => {
    clockSequence(100, 104);
    const req: MainTaskRequest = { method: 'POST', originalUrl: '/api/hook-event', baseUrl: '' };
    const next = vi.fn(() => { req.route = { path: '/api/hook-event' }; });
    mainTaskMiddleware()(req, {}, next);
    vi.restoreAllMocks();
    expect(next).toHaveBeenCalledOnce();
    expect(summarizeMainTasks(0, 1000)).toBe('api:POST /api/hook-event 4ms×1');
  });

  it('문턱 아래 요청은 이름도 만들지 않는다', () => {
    clockSequence(100, 100.1);
    let reads = 0;
    const req = { get method(): string { reads += 1; return 'GET'; }, originalUrl: '/api/health' };
    mainTaskMiddleware()(req, {}, () => {});
    vi.restoreAllMocks();
    expect(reads).toBe(0);
    expect(summarizeMainTasks(0, 1000)).toBe('');
  });

  it('요청이 이상해도 던지지 않는다 — next 는 한 번', () => {
    clockSequence(0, 5);
    const req = {
      get method(): string { throw new Error('broken request'); },
      get originalUrl(): string { throw new Error('broken request'); },
    };
    const next = vi.fn();
    expect(() => mainTaskMiddleware()(req, {}, next)).not.toThrow();
    expect(next).toHaveBeenCalledOnce();
  });

  it('처리기가 던진 것은 삼키지 않고 올린다 — 그 시간은 적는다', () => {
    clockSequence(0, 6);
    const req: MainTaskRequest = { method: 'GET', originalUrl: '/api/boom' };
    expect(() => mainTaskMiddleware()(req, {}, () => { throw new Error('handler failed'); })).toThrow('handler failed');
    vi.restoreAllMocks();
    expect(summarizeMainTasks(0, 100)).toBe('api:GET /api/boom 6ms×1');
  });

  describe('실제 Express', () => {
    let server: Server | null = null;

    afterEach(async () => {
      const s = server;
      server = null;
      if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
    });

    /** 메인 스레드를 잠깐 붙잡는 처리기 — 문턱을 확실히 넘게. */
    function busy(ms: number): void {
      const until = performance.now() + ms;
      while (performance.now() < until) { /* 일부러 돈다 */ }
    }

    it('전역 본문 파서 뒤에 걸면 처리기의 경로 틀로 적힌다 — 하위 라우터는 붙은 자리까지', async () => {
      const app = express();
      app.use(express.json());
      app.use(mainTaskMiddleware());
      app.post('/api/hook-event', (_req, res) => { busy(2); res.json({ ok: true }); });
      const projects = express.Router();
      projects.get('/:projectId/graph', (_req, res) => { busy(2); res.json({ ok: true }); });
      app.use('/api/projects', projects);
      await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
      const address = server?.address();
      if (!address || typeof address === 'string') throw new Error('no port');
      const base = `http://127.0.0.1:${address.port}`;

      const t0 = performance.now();
      const hook = await fetch(`${base}/api/hook-event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' });
      expect(hook.status).toBe(200);
      const graph = await fetch(`${base}/api/projects/c0ffee1234/graph`);
      expect(graph.status).toBe(200);
      const missing = await fetch(`${base}/api/nothing/here/98765/deeper`);
      expect(missing.status).toBe(404);

      const summary = summarizeMainTasks(t0, performance.now(), 10);
      expect(summary).toMatch(/api:POST \/api\/hook-event \d+ms×1/);
      expect(summary).toMatch(/api:GET \/api\/projects\/:projectId\/graph \d+ms×1/);
      expect(summary).not.toContain('c0ffee1234');
    });
  });
});
