/** 목표 단계에 붙는 그림 종류의 도감과 고정한 행동(§5.5 #17-17). */
import type { BashEntry, SessionGoal, VisualKindCard, GoalActionCard, VisualKindPreset } from '@vibisual/shared';
import {
  sanitizeGlyphPath,
  sanitizeScenePaths,
  normalizeKindSurface,
  sanitizeKindBlurb,
  applySceneTemplate,
  VISUAL_KIND_SEEDS,
  VISUAL_KIND_STARTERS,
  VISUAL_KIND_MAX,
  VISUAL_KIND_DORMANT_REF,
  VISUAL_KIND_TRASH_DAYS,
  isExpiredByDays,
  buildGoalActions,
} from '@vibisual/shared';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type VisualKindsHost = Pick<ProjectGraph, 'memoSlice' | 'bumpMutationVersion' | 'history' | 'goals' | 'getSkillUsageCountsFlat'>;

export class VisualKinds {
  constructor(private readonly graph: VisualKindsHost) {}

  /** §5.5 #17-17 ⑪(a) — 단계의 "종류" 카드. 키 축은 프로젝트 하나(종류는 탭이 바뀌어도 같다). 에이전트가 만들고 안 쓰이면 시들어 휴지통으로. 영속(체크포인트 + identity.json). */
  visualKinds = new VersionedMap<string, VisualKindCard>();
  /** §5.5 #17-17 ⑫(b) — 사용자가 팔레트에서 고정한 행동 카드 id. 팔레트는 파생이지만 고정은 재계산으로 못 살려 체크포인트 + identity.json 까지 간다(§3.2.2). */
  pinnedGoalActions = new Set<string>();
  /**
   * ⑫(a) — 팔레트 집계 결과의 짧은 캐시. 원천이 넷이라 버전 memo 를 쓸 수 없다(그 이유는
   * `getGoalActionsList` 주석). 고정을 누르면 즉시 무효화된다.
   */
  goalActionsMemo: { at: number; value: GoalActionCard[] | undefined } | null = null;

  /** §5.5 #17-17 ⑫(a) — 팔레트 집계를 다시 짓는 간격(자주 쓰는 것은 몇 초 사이에 안 바뀐다 — 대신 명령 이력 전량 순회가 스냅샷마다 돌지 않는다). */
  private static readonly GOAL_ACTIONS_TTL = 5_000;

  // ─── §5.5 #17-17 ⑪ 살아 있는 단계 지도 — 시각 종류 카드 ───

  /**
   * ⑪(a)(i) — 없는 것만 심는다. 뿌리 씨앗(`seed:true`)은 시들지 않고, 시작 카드(`starter:true`)는 보통 카드처럼 시든다.
   * 휴지통 카드(`trashed`)는 맵에 남아 되심지 않는다 — 열 때마다 되심으면 못 버린다.
   */
  ensureVisualKindSeeds(): void {
    const now = Date.now();
    const plant = (preset: VisualKindPreset, root: boolean): void => {
      if (this.visualKinds.has(preset.key)) return;
      this.visualKinds.set(preset.key, {
        key: preset.key,
        label: preset.label,
        glyph: preset.glyph,
        color: preset.color,
        ...(preset.scene ? { scene: [...preset.scene] } : {}),
        ...(preset.surface ? { surface: preset.surface } : {}),
        ...(root ? { seed: true } : { starter: true }),
        refCount: 0,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
    };
    for (const seed of VISUAL_KIND_SEEDS) plant(seed, true);
    for (const starter of VISUAL_KIND_STARTERS) plant(starter, false);
  }

  /** ⑪(i) — 주입 블록에 실을 지금 종류 키 목록(휴지통 제외). 없으면 모델이 새 키를 지어내(`fix`·`fixing` …) 카드가 상한까지 불어나 서로를 휴지통으로 민다. */
  getVisualKindKeys(): string[] {
    const out: string[] = [];
    for (const [key, card] of this.visualKinds) {
      if (card.status === 'trashed') continue;
      out.push(key);
    }
    return out;
  }

  getVisualKindsRecord(): Record<string, VisualKindCard> | undefined {
    return this.graph.memoSlice('visualKinds', this.visualKinds, () => {
      if (this.visualKinds.size === 0) return undefined;
      const out: Record<string, VisualKindCard> = {};
      for (const [k, v] of this.visualKinds) out[k] = v;
      return out;
    });
  }

  /** ⑪(a)(b) — 에이전트가 종류를 만들거나 손본다. 글리프는 `sanitizeGlyphPath` 를 통과한 것만 — 못 통과하면 글리프만 버리고 카드는 만든다. 휴지통의 같은 키가 다시 쓰이면 되살아난다. */
  upsertVisualKind(input: {
    key: string;
    label?: string;
    glyph?: string;
    color?: string;
    /** ⑪(i) — 무대 배경 그림(96 좌표계 path 들). 깨진 path 만 버리고 나머지는 살린다. */
    scene?: unknown;
    /** ⑪(i) — 이 종류가 펴는 화면 골격. 모르는 값은 없는 것으로 접는다. */
    surface?: unknown;
    /** ⑪(i) — 그 단계에 들어설 때 미리 뜨는 한 줄. */
    blurb?: unknown;
    /**
     * ⑪(m) — **밑그림 이름**(`window`·`wave`·`branch` …). 카드가 그림을 갖는 가장 싼 길이다.
     * 카드가 직접 낸 값이 언제나 이기고, 안 낸 칸만 템플릿이 채운다(`applySceneTemplate`).
     */
    from?: unknown;
  }): VisualKindCard | undefined {
    const key = input.key.trim().slice(0, 40);
    if (!key) return undefined;
    const now = Date.now();
    const cur = this.visualKinds.get(key);
    const label = input.label?.trim().slice(0, 40);
    const blurb = sanitizeKindBlurb(input.blurb);
    // ⑪(i) — 넷 다 글리프와 같은 규율(못 통과한 것만 버리고 카드는 만든다). ⑪(m) — 검증을 먼저, 밑그림은 그 뒤에 —
    // 거꾸로면 `color: "red"` 같은 못 쓸 값이 템플릿의 멀쩡한 색까지 밀어내 카드가 무채색이 된다.
    const merged = applySceneTemplate(
      {
        glyph: sanitizeGlyphPath(input.glyph),
        color: /^#[0-9a-fA-F]{6}$/.test(input.color ?? '') ? input.color : undefined,
        scene: sanitizeScenePaths(input.scene),
        surface: normalizeKindSurface(input.surface),
      },
      input.from,
    );
    const glyph = merged.glyph;
    const color = merged.color;
    const scene = merged.scene && merged.scene.length > 0 ? [...merged.scene] : undefined;
    const surface = merged.surface;

    if (cur) {
      const next: VisualKindCard = {
        ...cur,
        ...(label ? { label } : {}),
        ...(glyph ? { glyph } : {}),
        ...(color ? { color } : {}),
        ...(scene ? { scene } : {}),
        ...(surface ? { surface } : {}),
        ...(blurb ? { blurb } : {}),
        // 다시 쓰였으니 되살린다(씨앗은 애초에 내려가지 않는다).
        status: 'active',
        trashedAt: undefined,
        updatedAt: now,
      };
      this.visualKinds.set(key, next);
      this.graph.bumpMutationVersion();
      return next;
    }

    // 새 카드 — 상한을 넘으면 가장 식은 것부터 휴지통으로 보내고 자리를 낸다.
    this.evictColdVisualKinds();
    const next: VisualKindCard = {
      key,
      label: label || key,
      ...(glyph ? { glyph } : {}),
      ...(color ? { color } : {}),
      ...(scene ? { scene } : {}),
      ...(surface ? { surface } : {}),
      ...(blurb ? { blurb } : {}),
      refCount: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.visualKinds.set(key, next);
    this.graph.bumpMutationVersion();
    return next;
  }

  /**
   * §5.5 #17-17 ⑫(a) — 무대 팔레트. 집계는 shared `buildGoalActions` 한 벌(두 벌이면 화면과 시험이 갈린다). TTL memo 를 쓴다(버전 memo ❌) —
   * 원천이 넷이라 bump 를 넷에 심으면 하나가 빠져 조용히 옛 답이 난다. 고정을 누를 때만 즉시 무효화한다.
   */
  getGoalActionsList(): GoalActionCard[] | undefined {
    const now = Date.now();
    if (this.goalActionsMemo && now - this.goalActionsMemo.at < VisualKinds.GOAL_ACTIONS_TTL) {
      return this.goalActionsMemo.value;
    }
    const bashHistory: Record<string, BashEntry[]> = {};
    for (const [k, v] of this.graph.history.bashHistory) bashHistory[k] = v;
    const sessionGoals: Record<string, SessionGoal> = {};
    for (const [k, v] of this.graph.goals.sessionGoals) sessionGoals[k] = v;
    const visualKinds: Record<string, VisualKindCard> = {};
    for (const [k, v] of this.visualKinds) visualKinds[k] = v;
    const cards = buildGoalActions({
      skillUsage: this.graph.getSkillUsageCountsFlat() ?? {},
      bashHistory,
      sessionGoals,
      visualKinds,
      pinned: [...this.pinnedGoalActions],
    });
    const value = cards.length > 0 ? cards : undefined;
    this.goalActionsMemo = { at: now, value };
    return value;
  }

  /**
   * ⑫(b) — 팔레트 한 칸을 고정/해제한다. **고정만 사용자 소유라 저장된다**(팔레트 자체는 파생).
   *
   * 고정된 카드는 되풀이 문턱 아래여도 남는다 — 우리 산식이 사용자가 고른 것을 지우면 안 된다.
   */
  setGoalActionPinned(id: string, pinned: boolean): boolean {
    const clean = id.trim();
    if (!clean) return false;
    const had = this.pinnedGoalActions.has(clean);
    if (pinned === had) return had;
    if (pinned) this.pinnedGoalActions.add(clean);
    else this.pinnedGoalActions.delete(clean);
    this.goalActionsMemo = null; // 사용자가 결과를 눈으로 기다리는 유일한 자리라 즉시 무효화한다.
    this.graph.bumpMutationVersion();
    return pinned;
  }

  /** ⑫(b) — 고정 목록(체크포인트·identity 직렬화용). 빈 목록이면 `undefined`. */
  getPinnedGoalActions(): string[] | undefined {
    return this.pinnedGoalActions.size > 0 ? [...this.pinnedGoalActions] : undefined;
  }

  /** ⑪(c) — 사용자가 고정/해제한다. 고정한 카드는 시들지 않는다. */
  setVisualKindPinned(key: string, pinned: boolean): VisualKindCard | undefined {
    const cur = this.visualKinds.get(key);
    if (!cur) return undefined;
    const next: VisualKindCard = { ...cur, pinned, updatedAt: Date.now() };
    this.visualKinds.set(key, next);
    this.graph.bumpMutationVersion();
    return next;
  }

  /** ⑪(c) — 휴지통으로 보내거나 꺼낸다. **씨앗은 버려지지 않는다**(지도가 백지가 되므로). */
  setVisualKindTrashed(key: string, trashed: boolean): VisualKindCard | undefined {
    const cur = this.visualKinds.get(key);
    if (!cur) return undefined;
    if (trashed && cur.seed) return cur;
    const now = Date.now();
    const next: VisualKindCard = {
      ...cur,
      status: trashed ? 'trashed' : 'active',
      ...(trashed ? { trashedAt: now } : { trashedAt: undefined }),
      updatedAt: now,
    };
    this.visualKinds.set(key, next);
    this.graph.bumpMutationVersion();
    return next;
  }

  /**
   * ⑪(c) — 이 종류가 실제로 **도움이 됐다**고 신고한다(§5.10 랭킹의 시청시간에 대응).
   * 도움 신고가 오면 침전에서 되살아난다.
   */
  markVisualKindHelpful(key: string): void {
    const cur = this.visualKinds.get(key);
    if (!cur) return;
    const now = Date.now();
    this.visualKinds.set(key, {
      ...cur,
      helpfulCount: (cur.helpfulCount ?? 0) + 1,
      lastHelpfulAt: now,
      status: cur.status === 'trashed' ? cur.status : 'active',
      updatedAt: now,
    });
    this.graph.bumpMutationVersion();
  }

  /**
   * ⑪(c) — 목표 단계에 쓰인 종류의 노출을 센 뒤 침전·휴지통 판정(§5.10 랭킹): `refCount` 는 오르는데 `helpfulCount` 가 0 이면 침전,
   * 침전한 채 `VISUAL_KIND_TRASH_DAYS` 를 넘기면 휴지통. 씨앗·고정은 제외.
   */
  sweepVisualKinds(usedKeys: Iterable<string>): void {
    const now = Date.now();
    let changed = false;
    for (const key of usedKeys) {
      const cur = this.visualKinds.get(key);
      if (!cur) continue;
      this.visualKinds.set(key, { ...cur, refCount: cur.refCount + 1 });
      changed = true;
    }
    for (const [key, card] of this.visualKinds) {
      if (card.seed || card.pinned || card.status === 'trashed') continue;
      const helpful = card.helpfulCount ?? 0;
      if (card.status === 'active' && card.refCount >= VISUAL_KIND_DORMANT_REF && helpful === 0) {
        this.visualKinds.set(key, { ...card, status: 'dormant', updatedAt: now });
        changed = true;
        continue;
      }
      if (card.status === 'dormant' && isExpiredByDays(card.updatedAt, VISUAL_KIND_TRASH_DAYS, now)) {
        this.visualKinds.set(key, { ...card, status: 'trashed', trashedAt: now, updatedAt: now });
        changed = true;
      }
    }
    if (changed) this.graph.bumpMutationVersion();
  }

  /** ⑪(a) — 상한을 넘으면 가장 식은 것(씨앗·고정 제외)부터 휴지통으로 보낸다. */
  private evictColdVisualKinds(): void {
    const live = [...this.visualKinds.values()].filter((c) => c.status !== 'trashed');
    if (live.length < VISUAL_KIND_MAX) return;
    const victims = live
      .filter((c) => !c.seed && !c.pinned)
      .sort((a, b) => (a.lastHelpfulAt ?? a.updatedAt) - (b.lastHelpfulAt ?? b.updatedAt));
    const now = Date.now();
    for (const v of victims.slice(0, live.length - VISUAL_KIND_MAX + 1)) {
      this.visualKinds.set(v.key, { ...v, status: 'trashed', trashedAt: now, updatedAt: now });
    }
  }
}
