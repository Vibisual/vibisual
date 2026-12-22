/** §3.2.4 J축 — main → 각 창 preload: 렌더러 캐시를 비워라(`webFrame.clearCache()`). electron 무의존이라 preload 가 같은 상수를 쓴다. */
export const QUIET_PURGE_RENDERER_CHANNEL = 'vibisual:memory:quiet-purge';
