import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Clock3, Download, Trash2 } from '../Icons';
import { liveQuery } from 'dexie';
import { useTransferStore } from '../../store/useTransferStore';
import { acquireTransfer, capacity } from '../../services/TransferStorage';
import { formatBytes } from '../../utils/formatters';
import { saveFile } from '../../services/ReceiverService';
import { db, deleteTransferSession, getSessionHistory, getPausedTransfers, type SentReceipt } from '../../services/TransferDatabase';
import type { TransferSession } from '../../types/transfer';
import './TransferHistory.css';

type Row = TransferSession | SentReceipt;
const pageSize = 5;

async function loadHistory() {
  const [paused, completed, sent] = await Promise.all([
    getPausedTransfers(), getSessionHistory(), db.sent.toArray(),
  ]);
  return [...paused, ...completed, ...sent].sort((a, b) => b.updatedAt - a.updatedAt);
}

function saveError(error: unknown) {
  if (error instanceof Error && error.name === 'NotAllowedError') {
    return 'Save permission denied. Your browser copy is still available. Choose another destination or allow access.';
  }
  if (error instanceof Error && ['Missing or truncated stored chunk', 'Stored copy failed verification',
    'Verified copy unavailable'].includes(error.message)) {
    return 'This browser copy is missing or damaged. Ask the sender to send the file again.';
  }
  if (error instanceof Error && error.message.startsWith('This copy is in use')) return error.message;
  if (error instanceof Error && (error.name === 'QuotaExceededError' || error.message === 'Destination full')) {
    return 'Destination full. Choose another drive or free space and try again.';
  }
  if (error instanceof Error && error.message.includes('256 MiB')) return error.message;
  return 'Could not access the copy. Check storage and permissions, then try again.';
}

export function TransferHistory() {
  const [space, setSpace] = useState<number>();
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const historyError = useTransferStore(s => s.historyError);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const sub = liveQuery(loadHistory).subscribe({
      next: records => {
        setHistory(records);
        void capacity().then(setSpace);
      },
      error: () => setError('History unavailable. Allow site storage, then reload this tab.'),
    });
    return () => sub.unsubscribe();
  }, []);

  async function discard(row: Row) {
    if (row.direction === 'send') {
      await db.sent.delete(row.id);
      return 'Sent receipt removed.';
    }
    const release = await acquireTransfer(row.id);
    try {
      await deleteTransferSession(row.id, row.status);
      useTransferStore.getState().forgetCopy(row.id);
      return 'Stored copy removed.';
    } finally { release(); }
  }

  async function run(action: () => Promise<string>, after?: HTMLElement | null) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') setNotice('Save cancelled. Your copy is still available.');
      else setError(saveError(err));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => (after?.isConnected ? after : title.current)?.focus());
    }
  }

  const last = Math.max(0, Math.ceil(history.length / pageSize) - 1);
  const current = Math.min(page, last);
  const visible = history.slice(current * pageSize, (current + 1) * pageSize);
  return (
    <section className="card history">
      <h2 ref={title} tabIndex={-1}><Clock3 size={20} />Activity</h2>
      {historyError && <p>Delivery confirmed, but the sent receipt could not be saved.</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {!history.length && !error && (
        <div className="empty">
          <div className="directions" aria-hidden="true"><ArrowUpRight /><ArrowDownLeft /></div>
          <h3>No transfers yet</h3>
          <p>Files you send and receive will appear here on this device.</p>
        </div>
      )}
      <ul>
        {visible.map(row => {
          const sent = row.direction === 'send';
          const paused = row.status === 'paused';
          const label = sent ? 'Sent' : paused ? 'Paused' : row.status === 'history' ? 'Received' : 'Ready to save';
          const size = paused ? row.receivedBytes ?? Math.min(row.fileSize, row.receivedChunks * row.chunkSize) : row.fileSize;
          return (
            <li key={row.direction + row.id}>
              <div className="record">
                {sent ? <ArrowUpRight size={19} /> : <ArrowDownLeft size={19} />}
                <div>
                  <bdi>{row.fileName}</bdi>
                  <p>{label} · {formatBytes(size)}{paused && ' of ' + formatBytes(row.fileSize)}</p>
                  <time dateTime={new Date(row.updatedAt).toISOString()}>{new Date(row.updatedAt).toLocaleString()}</time>
                </div>
              </div>
              <div className="actions">
                {row.status === 'completed' && (
                  <button disabled={busy} onClick={event => run(() => saveFile(row), event.currentTarget)}
                    aria-description={row.fileName}><Download size={16} />Save</button>
                )}
                <button disabled={busy} title={sent ? 'Remove sent receipt' : paused ? 'Delete partial copy' : 'Delete stored copy'}
                  aria-label={(sent ? 'Remove receipt for ' : 'Delete local copy of ') + row.fileName}
                  onClick={() => run(() => discard(row))}><Trash2 size={17} /></button>
              </div>
            </li>
          );
        })}
      </ul>
      {last > 0 && (
        <div className="actions">
          <button disabled={!current} onClick={() => setPage(current - 1)}>Newer</button>
          <span>{current + 1} / {last + 1}</span>
          <button disabled={current === last} onClick={() => setPage(current + 1)}>Older</button>
        </div>
      )}
      <div className="storage">
        {space !== undefined && <strong>{formatBytes(space)} available in browser</strong>}
        <p>Save received files to disk before deleting them or clearing site data.</p>
      </div>
    </section>
  );
}
