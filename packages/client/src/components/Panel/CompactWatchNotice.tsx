import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_COMPACT_COMMAND } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { requestJson, type RequestFailReason } from '../../utils/apiRequest.js';
import type { CompactWatchLine } from '../../utils/compactWatchView.js';
import { shortSessionId } from '../../utils/insuranceView.js';

// §5.26 (F) — 압축이 늦거나·막혔거나·거절된 세션을 말하고 [압축 보내기]를 준다. 자동으로는 아무것도 하지 않는다.

/** `showSession` 은 여러 세션이 섞이는 눈금에서만 — 한 세션만 보는 창에서 그 이름은 군말이다. */
export function CompactWatchNotice({ lines, showSession }: { lines: readonly CompactWatchLine[]; showSession: boolean }): React.JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-b border-gray-700 px-4 py-2">
      {lines.map((line) => <WatchRow key={line.row.sessionId} line={line} showSession={showSession} />)}
    </div>
  );
}

function WatchRow({ line, showSession }: { line: CompactWatchLine; showSession: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const { row, level, percent, action } = line;
  const label = useGraphStore((s) => (row.subAgentId ? s.subAgentLabels[row.subAgentId] : undefined)) ?? shortSessionId(row.sessionId);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<RequestFailReason | null>(null);

  const send = async (): Promise<void> => {
    setSending(true);
    setFailed(null);
    const result = await requestJson('/api/insurance/compact', 'POST', { subAgentId: row.subAgentId });
    setSending(false);
    if (!result.ok) setFailed(result.reason);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-[12px] leading-relaxed">
      <p className="min-w-0 flex-1 basis-64 break-words text-amber-200">
        {showSession && <span className="mr-1.5 font-semibold text-gray-200">{label}</span>}
        {percent !== null && level !== 'rejected'
          ? t(`panel.insurance.watch.${level}`, { percent })
          : t(`panel.insurance.watch.${level === 'rejected' ? 'rejected' : 'full'}`)}
      </p>
      {action === 'send' && (
        <button
          type="button"
          onClick={() => { void send(); }}
          disabled={sending}
          title={t('panel.insurance.watch.sendTip')}
          className="ml-auto shrink-0 rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-medium text-amber-200 transition-colors hover:bg-amber-500/25 disabled:opacity-50 pointer-coarse:min-h-8 pointer-coarse:px-3"
        >
          {level === 'rejected' ? t('panel.insurance.watch.resend') : t('panel.insurance.watch.send')}
        </button>
      )}
      {action === 'scheduled' && <span className="ml-auto text-gray-300">{t('panel.insurance.watch.scheduled')}</span>}
      {action === 'elsewhere' && <span className="basis-full text-gray-400">{t('panel.insurance.watch.elsewhere', { command: AGENT_COMPACT_COMMAND })}</span>}
      {failed && action === 'send' && (
        <span role="alert" className="basis-full text-red-400">
          {t('panel.insurance.watch.sendFailed', { reason: t(`common.requestFailed.${failed}`) })}
        </span>
      )}
    </div>
  );
}
