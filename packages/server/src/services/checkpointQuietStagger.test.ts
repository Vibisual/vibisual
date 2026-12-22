/**
 * §9 (C) — 훅 경로(dirtyOnly) 저장은 조용한 프로젝트의 주기 재구축을 한 번에 하나만 한다(가장 오래 기다린 것).
 * 같이 연 탭들은 기한이 같은 순간에 와 한 저장이 전부 재구축·직렬화했다. 실제 `saveCheckpoint` 본문을 떼어 돌린다.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');
const source = fs.readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.ES2022, true);
function productionFunction(name: string): string {
  let found: import('typescript').FunctionDeclaration | undefined;
  function visit(node: import('typescript').Node): void {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) found = node;
    ts.forEachChild(node, visit);
  }
  visit(tree);
  if (!found) throw new Error(`Missing production ${name}`);
  return found.getText(tree);
}
const production = ts.transpileModule(`${productionFunction('saveCheckpoint')}
return saveCheckpoint;`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

type SaveFn = (opts?: { dirtyOnly?: boolean; projectNames?: readonly string[] }) => void;

function setup(names: string[]) {
  let clock = 1_000_000;
  const versions = new Map(names.map((n) => [n, 1]));
  const saved: string[][] = [];
  const graphManager = {
    getPrimaryProjectName: () => names[0],
    getProjectNames: () => [...names],
    isProjectReadOnly: () => false,
    getProjectMutationVersion: (n: string) => versions.get(n) ?? null,
    incrementSeqForProjects: () => undefined,
    toProjectCheckpoint: (n: string) => ({ project: { name: n } }),
    getStubProjects: () => ({}),
    getProjects: () => ({}),
    getVisibleTopLevelProjects: () => [],
  };
  const saveScheduler = {
    forceCheckpoint: (cp: { project: { name: string } }) => { saved.push([cp.project.name]); },
    forceCheckpointAll: (cps: Array<{ project: { name: string } }>) => { saved.push(cps.map((c) => c.project.name)); },
  };
  const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const save = new Function('graphManager', 'saveScheduler', 'lastSavedProjectState', 'CHECKPOINT_QUIET_SWEEP_MS',
    'pruneOrphanWorktreeDirs', 'appStateAddOpenProject', 'logger', 'Date', production)(
    graphManager, saveScheduler, new Map(), 10_000, () => 0, () => false, logger, { now: () => clock },
  ) as SaveFn;
  return {
    save,
    saved,
    advance: (ms: number) => { clock += ms; },
    touch: (name: string) => { versions.set(name, (versions.get(name) ?? 0) + 1); },
    last: () => saved.at(-1),
  };
}

describe('saveCheckpoint — quiet projects are re-saved one at a time', () => {
  it('saves every project the first time it sees them', () => {
    const s = setup(['a', 'b', 'c']);
    s.save({ dirtyOnly: true });
    expect(s.saved).toEqual([['a', 'b', 'c']]);
  });

  it('spreads quiet re-saves over successive saves', () => {
    const s = setup(['a', 'b', 'c']);
    s.save({ dirtyOnly: true });
    s.advance(10_000);
    s.save({ dirtyOnly: true });
    s.advance(100);
    s.save({ dirtyOnly: true });
    s.advance(100);
    s.save({ dirtyOnly: true });
    expect(s.saved.slice(1)).toEqual([['a'], ['b'], ['c']]);
    s.advance(100);
    s.save({ dirtyOnly: true });
    expect(s.saved).toHaveLength(4);
  });

  it('takes the longest-waiting quiet project first', () => {
    const s = setup(['a', 'b', 'c']);
    s.save({ dirtyOnly: true });
    s.advance(4_000);
    s.touch('a');
    s.save({ dirtyOnly: true });
    expect(s.last()).toEqual(['a']);
    s.advance(6_000);
    s.save({ dirtyOnly: true });
    expect(s.last()).toEqual(['b']);
    s.advance(4_000);
    // a 도 기한(10초)이 됐지만 c 가 더 오래 기다렸다.
    s.save({ dirtyOnly: true });
    expect(s.last()).toEqual(['c']);
  });

  it('still saves every changed project at once, plus at most one quiet one', () => {
    const s = setup(['a', 'b', 'c', 'd']);
    s.save({ dirtyOnly: true });
    s.advance(10_000);
    s.touch('b');
    s.touch('d');
    s.save({ dirtyOnly: true });
    expect(s.last()).toEqual(['b', 'd', 'a']);
  });

  it('leaves full saves and explicit project saves as they were', () => {
    const s = setup(['a', 'b', 'c']);
    s.save({ dirtyOnly: true });
    s.advance(10_000);
    s.save();
    expect(s.last()).toEqual(['a', 'b', 'c']);
    s.save({ projectNames: ['b'] });
    expect(s.last()).toEqual(['b']);
  });
});
