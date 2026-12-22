/** 캔버스 본체의 소스 — `BubbleMap.tsx` 와 훅 조각(`canvas/`)을 이어 붙인 한 벌. 소스 글자를 보는 시험은 그 줄이 어느 조각에 사는지 묻지 않는다. */
const files = import.meta.glob(['./BubbleMap.tsx', './canvas/*.{ts,tsx}'], { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

export const bubbleMapSource = Object.values(files).join('\n').replace(/\r\n/g, '\n');
