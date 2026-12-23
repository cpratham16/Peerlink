import { useEffect, useState } from 'react';
import { useTransferStore } from '../../store/useTransferStore';
import { liveQuery } from 'dexie';
import { acquireTransfer, capacity } from '../../services/TransferStorage';
import { formatBytes } from '../../utils/formatters';
import { saveFile } from '../../services/ReceiverService';
import { deleteTransferSession, getSessionHistory, getPausedTransfers } from '../../services/TransferDatabase';
import type { TransferSession } from '../../types/transfer';
import './TransferHistory.css';

function formatTimeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

export function TransferHistory() {
  const [space, setSpace] = useState<number>();
  const [notice, setNotice] = useState('');
  const [pausedTransfers, setPaused] = useState<TransferSession[]>([]);
  const [history, setHistory] = useState<TransferSession[]>([]);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');

  useEffect(() => {
    const sub = liveQuery(async () => [await getPausedTransfers(), await getSessionHistory()]).subscribe({
      next: ([paused, completed]) => {
        setPaused(paused);
        setHistory(completed);
        void capacity().then(setSpace);
      },
      error: () => setError('Transfer history unavailable'),
    });
    return () => sub.unsubscribe();
  }, []);

  if (!error && !pausedTransfers.length && !history.length) return null;

  async function discard(session: TransferSession) {
    const release = await acquireTransfer(session.id);
    try {
      await deleteTransferSession(session.id, session.status);
      useTransferStore.getState().forgetCopy(session.id);
    } finally { release(); }
  }

  async function run(id: string, action: () => Promise<void | string>) {
    setBusy(id);
    setError('');
    setNotice('');
    try {
      setNotice(await action() || 'Stored copy deleted.');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') setNotice('Save cancelled. Your copy is still available.');
      else setError(err instanceof Error ? err.message : 'Unable to access the stored copy.');
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <div className="transfer-history">
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="transfer-history__header">
        <span className="transfer-history__title">Session History</span>
        <span className="transfer-history__count">{pausedTransfers.length + history.length}</span>
      </div>
      <div className="transfer-history__meta">
        {space !== undefined && <p>About {formatBytes(space)} available in browser storage.</p>}
        <p>Copies stay in this browser until deleted or cleared. Save a copy to disk before removing it.</p>
      </div>
      <div className="transfer-history__list">

        {/* Resumable/Paused Transfers */}
        {pausedTransfers.map((t) => (
          <div key={t.id} className="transfer-history__item">
            <div className="transfer-history__info">
              <span className="transfer-history__filename">{t.fileName}</span>
              <span className="transfer-history__meta">
                {formatBytes(t.receivedBytes ?? Math.min(t.fileSize, t.receivedChunks * t.chunkSize))} / {formatBytes(t.fileSize)} · {formatTimeAgo(t.updatedAt)}
              </span>
            </div>
            <div className="transfer-history__progress-bar">
              <div
                className="transfer-history__progress-fill"
                style={{ width: `${Math.round((t.receivedChunks / (t.totalChunks || 1)) * 100)}%` }}
              />
            </div>
            <div className="transfer-history__actions">
              <span>Paused</span>
              <button disabled={!!busy} title="Delete partial copy"
                className="transfer-history__btn transfer-history__btn--discard"
                onClick={() => run(t.id, () => discard(t))}>
                ✕
              </button>
            </div>
          </div>
        ))}

        {/* Completed History Transfers */}
        {history.map((t) => (
          <div key={t.id} className="transfer-history__item" style={{ opacity: 0.85 }}>
            <div className="transfer-history__info">
              <span className="transfer-history__filename" style={{ color: 'var(--success-color)' }}>{t.fileName}</span>
              <span className="transfer-history__meta">
                {formatBytes(t.fileSize)} · {formatTimeAgo(t.updatedAt)}
              </span>
            </div>
            <div className="transfer-history__progress-bar" style={{ backgroundColor: 'var(--success-color)', opacity: 0.2 }}>
              <div
                className="transfer-history__progress-fill"
                style={{ width: '100%', backgroundColor: 'var(--success-color)' }}
              />
            </div>
            <div className="transfer-history__actions">
              {t.status === 'completed' && (
                <button disabled={!!busy} className="transfer-history__btn transfer-history__btn--resume"
                  onClick={() => run(t.id, () => saveFile(t))}>
                  Save
                </button>
              )}
              <button
                className="transfer-history__btn transfer-history__btn--discard"
                disabled={!!busy}
                title="Delete stored copy"
                onClick={() => run(t.id, () => discard(t))}
              >
                ✕
              </button>
            </div>
          </div>
        ))}

      </div>
    </div>
  );
}
