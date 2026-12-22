/** 메인 탭 본문의 소스 — `IDEMainArea.tsx` 와 거기서 나온 조각을 이어 붙인 한 벌. 소스 글자를 보는 시험은 그 줄이 어느 조각에 사는지 묻지 않는다. */
const files = import.meta.glob(
  ['./IDEMainArea.tsx', './mainAreaEntries.ts', './mainAreaLines.tsx', './TerminalInput.tsx', './StreamStatusBar.tsx', './ImageLightboxHost.tsx'],
  { eager: true, query: '?raw', import: 'default' },
) as Record<string, string>;

export const mainAreaSource = Object.values(files).join('\n').replace(/\r\n/g, '\n');
