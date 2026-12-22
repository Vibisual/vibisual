/** §5.4 #43 — 명령 찾기 줄의 아이콘(lucide 톤 stroke). 무엇을 하는 줄인지만 가른다. */
const PATHS = {
  command: <><path d="m7 8 4 4-4 4" /><path d="M13 16h5" /></>,
  options: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>,
  guide: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></>,
  app: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18" /></>,
  board: <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="10" rx="1" /><rect x="17" y="4" width="4" height="13" rx="1" /></>,
  project: <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />,
  agent: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.5" /></>,
} as const;

export type PaletteIconName = keyof typeof PATHS;

export function PaletteIcon({ name }: { name: PaletteIconName }): React.JSX.Element {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
