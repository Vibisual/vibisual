/** 그래프 스토어의 소스 — 본체와 조각(`graph/`)을 이어 붙인 한 벌. 소스 글자를 보는 시험은 그 줄이 어느 조각에 사는지 묻지 않는다. */
const files = import.meta.glob(['./graphStore.ts', './graph/*.ts'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

export const graphStoreSource = Object.values(files).join('\n');
