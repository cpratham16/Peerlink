import { useState } from 'react';
import { cancelTransfer } from '../hooks/useFileTransfer';
import { reselectFile } from '../services/SenderRecovery';
import { terminal, useTransferStore } from '../store/useTransferStore';
import type { TransferItem } from '../types/transfer';
import { formatBytes } from '../utils/formatters';

export function ReselectFile() {
  const next = useTransferStore(state => state.queue.find(entry => !terminal(entry.status)));
  return next?.source && !next.file ? <FilePrompt key={next.id} entry={next} /> : null;
}

function FilePrompt({ entry }: { entry: TransferItem }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const original = entry.source!;

  async function select(file: File) {
    setBusy(true);
    setError('');
    try {
      await reselectFile(entry, file);
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes('differs from the original') ? cause.message : 'Unable to read this file. Check file permissions and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <h2>Resume transfer</h2>
      <p>Choose {original.fileName} ({formatBytes(original.fileSize)}). PeerLink will check the contents before resuming.</p>
      <input type="file" aria-label="Reselect original file" disabled={busy}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void select(file);
        }} />
      <button onClick={() => cancelTransfer(entry.id)}>Skip file</button>
      {busy && <p role="status">Checking file…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
