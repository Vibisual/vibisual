import { useState, type JSX } from 'react';
import { MemoDialog } from './MemoDialog.js';
import { isUrl } from './textEditing.js';
import { INPUT, MemoButton, type MemoText } from './ui.js';

interface MemoLinkDialogProps { tr: MemoText; close: () => void; apply: (url: string) => void }

export function MemoLinkDialog({ tr, close, apply }: MemoLinkDialogProps): JSX.Element {
  const [url, setUrl] = useState('');
  const [invalid, setInvalid] = useState(false);
  const submit = (): void => {
    const text = url.trim();
    try {
      const parsed = new URL(text);
      if (isUrl(text) && (parsed.hostname || (parsed.protocol === 'mailto:' && parsed.pathname))) {
        apply(parsed.href.replace(/[()<>|]/g, char => `%${char.charCodeAt(0).toString(16)}`));
        return;
      }
    } catch { /* Invalid address. */ }
    setInvalid(true);
  };
  return <MemoDialog title={tr('format.link')} closeLabel={tr('close')} close={close}>
    <form onSubmit={event => { event.preventDefault(); submit(); }} className="space-y-3">
      <label className="block space-y-1 text-sm">
        <span>{tr('contextMenu.linkUrl')}</span>
        <input autoFocus value={url} inputMode="url" aria-invalid={invalid} className={`${INPUT} w-full`}
          onChange={event => { setUrl(event.target.value); setInvalid(false); }} />
      </label>
      {invalid && <p role="alert" className="text-sm text-rose-300">{tr('contextMenu.linkInvalid')}</p>}
      <div className="flex justify-end gap-2">
        <MemoButton onClick={close}>{tr('cancel')}</MemoButton>
        <MemoButton type="submit" variant="primary">{tr('contextMenu.addLink')}</MemoButton>
      </div>
    </form>
  </MemoDialog>;
}
