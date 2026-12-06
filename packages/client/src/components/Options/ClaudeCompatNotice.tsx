import type React from 'react';
import { useTranslation } from 'react-i18next';
import type { ManagedEngineStatus, StreamDriftEntry } from '@vibisual/shared';

/**
 * §4 (CLI 사양 추종) (7)(8) — Version 탭의 호환 칸. 서버가 대조한 그대로 그린다(§3.1). 둘 다 비면 아무것도 그리지 않는다.
 * ① 지금 판이 기본으로 켜는데 우리 목록에 없어 Vibisual 에이전트에게는 없는 도구 ② 이번 실행에서 처리하지 못해 버린 출력 종류.
 */
export function ClaudeCompatNotice({
  toolCheck,
  streamDrift,
}: {
  toolCheck: ManagedEngineStatus['toolCheck'];
  streamDrift: readonly StreamDriftEntry[] | undefined;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const missing = toolCheck?.missingTools ?? [];
  const drift = streamDrift ?? [];
  if (missing.length === 0 && drift.length === 0) return null;
  // 블록 종류는 줄 종류와 이름이 겹칠 수 있어 앞에 `assistant:` 를 붙인다(코드 글자라 번역하지 않는다).
  const kinds = drift.map((d) => `${d.kind === 'block' ? `assistant:${d.name}` : d.name} ×${d.count}`).join(', ');

  return (
    <div className="flex min-w-0 flex-col gap-1 rounded border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-[12px] text-amber-200">
      {missing.length > 0 && toolCheck && (
        <span className="flex min-w-0 items-start gap-1.5">
          <InfoIcon />
          <span className="min-w-0 break-words">
            {t('panel.options.version.compat.missingTools', {
              version: toolCheck.version,
              tools: missing.join(', '),
              defaultValue: 'Claude Code {{version}} has built-in tools Vibisual doesn’t offer yet: {{tools}}. Agents started from Vibisual can’t use them until Vibisual is updated.',
            })}
          </span>
        </span>
      )}
      {drift.length > 0 && (
        <span className="flex min-w-0 items-start gap-1.5 text-amber-200/80">
          <InfoIcon />
          <span className="min-w-0 break-words">
            {t('panel.options.version.compat.streamDrift', {
              kinds,
              defaultValue: 'Claude Code output that Vibisual doesn’t show yet (seen since the app started): {{kinds}}.',
            })}
          </span>
        </span>
      )}
    </div>
  );
}

function InfoIcon(): React.JSX.Element {
  return (
    <svg className="mt-0.5 h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}
