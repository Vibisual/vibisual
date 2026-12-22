/** 바뀔 때마다 판본이 오르는 Map — 바뀐 조각만 다시 만들고 보내기 위한 것. */
// ─── §9 (2d) 슬라이스별 버전 ───

/**
 * §9 (2d) — 버전이 붙은 `Map`: `set`/`delete`/`clear` 를 가로채 스스로 센다(지점마다 손으로 bump 를 심으면 반드시 하나를 빠뜨린다).
 * ⚠ 제자리 변경(`map.get(k)!.push(x)`)은 못 잡는다 — `memoSlice` 의 TTL 안전망과 **한 쌍이다, 한쪽만 남기지 마라.**
 * ⚠ 생성자 초기 항목 금지 — `Map` 생성자가 `set` 을 부를 때 `mapVersion` 필드가 아직 없다(`super()` 뒤에 깔린다). 빈 맵 뒤 `set` 으로 채운다.
 */
export class VersionedMap<K, V> extends Map<K, V> {
  private mapVersion = 0;

  constructor() {
    super();
  }

  /** 변경 시각이 아니라 **횟수**다 — 같은 tick 안의 연속 변경도 구분된다. */
  get version(): number {
    return this.mapVersion;
  }

  override set(key: K, value: V): this {
    this.mapVersion += 1;
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    const existed = super.delete(key);
    // 없는 키를 지우는 호출은 변경이 아니다 — 여기서 올리면 정리 스윕이 돌 때마다 memo 가 빗나간다.
    if (existed) this.mapVersion += 1;
    return existed;
  }

  override clear(): void {
    if (this.size > 0) this.mapVersion += 1;
    super.clear();
  }
}

/** `memoSlice` 가 "안 바뀌었나"를 묻는 대상. `VersionedMap` 이 구조적으로 이 모양이다. */
export interface SliceVersionSource {
  readonly version: number;
}
