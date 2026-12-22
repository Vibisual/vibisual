import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * §5.26 (P) — index.ts 배선. 끈 세션(기본)은 조립·스폰 인자·체크포인트가 종전과 같아야 한다:
 * 판정은 스위치를 맨 먼저 보고 돌아가며(파일·마커를 읽지 않는다), 교대 블록은 교대 중 표식이 있는 탭에만 실린다.
 */
const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function fnBody(name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  const end = source.indexOf('\n  }\n', start);
  return source.slice(start, end);
}

describe('§5.26 (P) 배선 — 스위치를 끈 세션은 종전 그대로', () => {
  it('판정은 스위치가 꺼져 있으면 파일·마커를 읽기 전에 돌아간다', () => {
    const body = fnBody('maybeBeginSessionRollover');
    const off = body.indexOf('if (!sw.enabled) return;');
    expect(off).toBeGreaterThan(-1);
    for (const io of ['ledgerFileSize(', 'latestCompactMarker(', 'settleCompactOutcomeNow(', 'beginRollover(']) {
      expect(body.indexOf(io), io).toBeGreaterThan(off);
    }
  });

  it('판정은 조용한 선행 압축보다 먼저 돈다', () => {
    const body = fnBody('processNextCommand');
    const roll = body.indexOf('maybeBeginSessionRollover(queue, sessionId);');
    const pre = body.indexOf('injectSilentPreCompact(queue, sessionId);');
    expect(roll).toBeGreaterThan(-1);
    expect(pre).toBeGreaterThan(roll);
  });

  it('교대 블록은 교대 중이고 아직 새 id 가 없는 탭에만 실린다', () => {
    const body = fnBody('assembleContextParts');
    expect(body).toMatch(/if \(sub\?\.rolloverFrom && !claudeSid\) \{[\s\S]*?buildRolloverBlock\(src\)/);
  });

  it('토큰 절약 PUT 이 교대 두 키를 받는다', () => {
    expect(source).toMatch(/\[\.\.\.Object\.keys\(DEFAULT_TOKEN_SAVER_SETTINGS\), 'sessionRollover', 'sessionRolloverMB'\]/);
  });

  it('교대를 위한 선행 압축은 스위치를 켠 세션에서만, 판정이 턴 도중 압축이라 할 때만 건다', () => {
    const body = fnBody('maybeBeginSessionRollover');
    const off = body.indexOf('if (!sw.enabled) return;');
    const add = body.indexOf('pendingPreCompact.add(sub.id);');
    expect(add).toBeGreaterThan(off);
    expect(body).toMatch(/if \(!plan\.roll && plan\.reason === 'mid-turn-compact' && marker\) \{[\s\S]*?pendingPreCompact\.add\(sub\.id\);[\s\S]*?rolloverPreCompactMarkers\.set\(sub\.id, marker\.id\);/);
    // 같은 꼬리에 두 번 걸지 않는다 — 건 마커가 아직 최근 마커면 'tried'(포기)로 판정된다.
    expect(fnBody('rolloverProbes')).toMatch(/preCompactForMarker: !asked \? 'none' : pendingPreCompact\.has\(subAgentId\) \? 'pending' : 'tried'/);
    // 끼우는 것은 종전 조용한 선행 압축 그 길이다(같은 processNextCommand 안에서 바로 뒤에 돈다).
    const pnc = fnBody('processNextCommand');
    expect(pnc.indexOf('injectSilentPreCompact(queue, sessionId);')).toBeGreaterThan(pnc.indexOf('maybeBeginSessionRollover(queue, sessionId);'));
  });

  it('조립 직전 재료가 사라졌으면 옛 세션으로 되돌린다 — 조립 함수 안이 아니라 보내는 자리에서', () => {
    const pnc = fnBody('processNextCommand');
    const abort = pnc.indexOf('subAgentManager.abortRollover(rollSub.id)');
    expect(abort).toBeGreaterThan(-1);
    expect(pnc.slice(0, abort)).toContain('shouldAbortRollover({');
    expect(pnc.indexOf('const assembled = assembleContextParts({')).toBeGreaterThan(abort);
    expect(fnBody('assembleContextParts')).not.toContain('abortRollover(');
  });

  it('교대 실패 마커는 다시 시도하지 않게 적힌다', () => {
    expect(source).toMatch(/setOnRolloverFailed\(\(_sub, from\) => \{\s*rolloverFailedMarkers\.add\(from\.markerId\)/);
    expect(fnBody('maybeBeginSessionRollover')).toContain('rolloverFailedMarkers.has(marker.id)');
  });
});
