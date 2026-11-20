import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { runEnterKey } from '../../hooks/useEnterSubmit.js';
import { useRunSessions } from '../../stores/runSessions.js';
import { getTerminalTransport } from '../../transport/terminalTransport.js';
import { IME_ENTER_OWNER, isComposingNow } from '../../utils/inputComposition.js';

/** §5.5 #17-20 ④ — Line input for a PTY that is already running. */
export function IDERunInput({ runId, startedAt }: { runId: string; startedAt: number }): React.JSX.Element {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [sendFailed, setSendFailed] = useState(false);

  function sendLine(): void {
    const input = inputRef.current;
    if (!input || isComposingNow(input)) return;

    const { outputRunId, sessions } = useRunSessions.getState();
    const current = sessions[runId];
    if (outputRunId !== runId || current?.status !== 'running' || current.startedAt !== startedAt) return;

    const transport = getTerminalTransport();
    if (!transport) {
      setSendFailed(true);
      return;
    }

    const line = input.value;
    input.value = '';
    setSendFailed(false);
    void transport.write(runId, `${line}\r`).catch(() => {
      if (!input.isConnected) return;
      if (input.value === '') input.value = line;
      setSendFailed(true);
    });
  }

  const label = t('ide.mainArea.inputPlaceholder');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        sendLine();
      }}
      className="shrink-0 border-t border-gray-700 bg-gray-900 px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <input
          {...IME_ENTER_OWNER}
          ref={inputRef}
          name="runInput"
          type="text"
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="send"
          aria-label={label}
          placeholder={label}
          onKeyDown={(event) => runEnterKey(event, sendLine)}
          className="min-w-0 flex-1 rounded border border-gray-700 bg-gray-950 px-2 py-1.5 font-mono text-xs text-gray-100 focus:border-teal-400 focus:outline-none"
        />
        <button type="submit" className="rounded bg-gray-800 px-2 py-1.5 text-xs text-gray-200 hover:bg-gray-700">
          {t('ide.debug.run')}
        </button>
      </div>
      {sendFailed && <p role="alert" className="mt-1 text-xs text-rose-400">{t('ide.mainArea.statusError')}</p>}
    </form>
  );
}
