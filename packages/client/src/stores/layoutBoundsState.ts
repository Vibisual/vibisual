import { LAYOUT_BOUNDS_DEFAULT, WS_BATCH_INTERVAL_MAX } from '@vibisual/shared';
import { structuralShare } from './structuralShare.js';

interface LayoutBounds {
  hw: number;
  hh: number;
}

type BoundsByProject = Record<string, LayoutBounds>;

export interface LayoutBoundsState {
  layoutBoundsByProject: BoundsByProject;
  applyLayoutBoundsByProject: (snapshot: BoundsByProject | undefined) => void;
  setLayoutBoundsSize: (projectName: string, halfWidth: number, halfHeight: number) => void;
  flushLayoutBoundsSize: (projectName: string) => Promise<void>;
}

type ResizeEdit =
  | { bounds: LayoutBounds; phase: 'dragging' | 'saving' }
  | { bounds: LayoutBounds; phase: 'confirmed'; expiresAt: number };

const EMPTY_BOUNDS: BoundsByProject = {};
// 서버·렌더러 배치가 확인 스냅샷을 지연시킬 수 있다. 값이 이미 같거나 다른 창이 다시 바꾸면 유예 뒤 서버 값을 받는다.
const CONFIRMED_BOUNDS_HOLD_MS = WS_BATCH_INTERVAL_MAX * 4;

function sameBounds(a: LayoutBounds | undefined, b: LayoutBounds): boolean {
  return a?.hw === b.hw && a.hh === b.hh;
}

export function createLayoutBoundsState(
  set: (patch: Partial<LayoutBoundsState>) => void,
  get: () => LayoutBoundsState,
): LayoutBoundsState {
  let serverBounds = EMPTY_BOUNDS;
  const edits = new Map<string, ResizeEdit>();
  const requests = new Map<string, Promise<void>>();

  function publishBounds(): void {
    const visible = edits.size > 0
      ? { ...serverBounds, ...Object.fromEntries(Array.from(edits, ([projectName, edit]) => [projectName, edit.bounds])) }
      : serverBounds;
    const previous = get().layoutBoundsByProject;
    const next = structuralShare(previous, visible);
    if (next !== previous) set({ layoutBoundsByProject: next });
  }

  return {
    layoutBoundsByProject: EMPTY_BOUNDS,
    applyLayoutBoundsByProject(snapshot) {
      serverBounds = snapshot ?? EMPTY_BOUNDS;
      const now = Date.now();
      for (const [projectName, edit] of edits) {
        if (edit.phase === 'confirmed' && (sameBounds(serverBounds[projectName], edit.bounds) || now >= edit.expiresAt)) {
          edits.delete(projectName);
        }
      }
      publishBounds();
    },
    setLayoutBoundsSize(projectName, halfWidth, halfHeight) {
      const bounds = {
        hw: Math.min(8000, Math.max(300, Math.round(halfWidth))),
        hh: Math.min(8000, Math.max(300, Math.round(halfHeight))),
      };
      const visible = get().layoutBoundsByProject;
      if (sameBounds(visible[projectName] ?? LAYOUT_BOUNDS_DEFAULT, bounds)) return;
      edits.set(projectName, { bounds, phase: 'dragging' });
      set({ layoutBoundsByProject: { ...visible, [projectName]: bounds } });
    },
    flushLayoutBoundsSize(projectName) {
      const draft = edits.get(projectName);
      if (draft?.phase !== 'dragging') return Promise.resolve();
      const { bounds } = draft;
      const saving: ResizeEdit = { bounds, phase: 'saving' };
      edits.set(projectName, saving);

      async function save(): Promise<void> {
        try {
          const res = await fetch(`/api/layout-bounds/${encodeURIComponent(projectName)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bounds),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (edits.get(projectName) === saving) {
            edits.set(projectName, { bounds, phase: 'confirmed', expiresAt: Date.now() + CONFIRMED_BOUNDS_HOLD_MS });
          }
        } catch (error) {
          console.error('[layoutBounds] save failed', error);
          if (edits.get(projectName) !== saving) return;
          edits.delete(projectName);
          publishBounds();
        }
      }

      const previous = requests.get(projectName);
      const request = previous ? previous.then(save) : save();
      requests.set(projectName, request);
      return request.then(() => {
        if (requests.get(projectName) === request) requests.delete(projectName);
      });
    },
  };
}
