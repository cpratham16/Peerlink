import React, { useEffect, useState } from 'react';
import { useTransferStore } from '../../store/useTransferStore';
import { deleteTransferSession, getSessionHistory } from '../../services/TransferDatabase';
import type { TransferSession } from '../../types/transfer';
import './TransferHistory.css';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTimeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

interface TransferHistoryProps {
  onResume?: (transferId: string, roomId: string) => void;
}

export function TransferHistory({ onResume }: TransferHistoryProps) {
  const pausedTransfers = useTransferStore((s) => s.pausedTransfers);
  const loadPausedTransfers = useTransferStore((s) => s.loadPausedTransfers);
  const removePausedTransfer = useTransferStore((s) => s.removePausedTransfer);
  const queue = useTransferStore((s) => s.queue); // depend on queue so completed transfers trigger a refresh

  const [history, setHistory] = useState<TransferSession[]>([]);

  useEffect(() => {
    loadPausedTransfers();
    getSessionHistory().then(setHistory).catch(console.error);
  }, [loadPausedTransfers, queue]);

  if (pausedTransfers.length === 0 && history.length === 0) return null;

  const handleDiscard = async (transferId: string) => {
    await deleteTransferSession(transferId);
    removePausedTransfer(transferId);
    setHistory((prev) => prev.filter((t) => t.id !== transferId));
  };

  return (
    <div className="transfer-history">
      <div className="transfer-history__header">
        <span className="transfer-history__title">Session History</span>
        <span className="transfer-history__count">{pausedTransfers.length + history.length}</span>
      </div>
      <div className="transfer-history__list">
        
        {/* Resumable/Paused Transfers */}
        {pausedTransfers.map((t) => (
          <div key={t.id} className="transfer-history__item">
            <div className="transfer-history__info">
              <span className="transfer-history__filename">{t.fileName}</span>
              <span className="transfer-history__meta">
                {formatSize(t.receivedChunks * t.chunkSize)} / {formatSize(t.fileSize)} · {formatTimeAgo(t.updatedAt)}
              </span>
            </div>
            <div className="transfer-history__progress-bar">
              <div
                className="transfer-history__progress-fill"
                style={{ width: `${Math.round((t.receivedChunks / t.totalChunks) * 100)}%` }}
              />
            </div>
            <div className="transfer-history__actions">
              {onResume && (
                <button
                  className="transfer-history__btn transfer-history__btn--resume"
                  onClick={() => onResume(t.id, t.roomId)}
                >
                  ↻ Resume
                </button>
              )}
              <button
                className="transfer-history__btn transfer-history__btn--discard"
                onClick={() => handleDiscard(t.id)}
              >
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
                {formatSize(t.fileSize)} · {formatTimeAgo(t.updatedAt)}
              </span>
            </div>
            <div className="transfer-history__progress-bar" style={{ backgroundColor: 'var(--success-color)', opacity: 0.2 }}>
              <div
                className="transfer-history__progress-fill"
                style={{ width: '100%', backgroundColor: 'var(--success-color)' }}
              />
            </div>
            <div className="transfer-history__actions">
              <span className="transfer-history__btn transfer-history__btn--resume" style={{ cursor: 'default', color: 'var(--success-color)' }}>
                ✓ Completed
              </span>
              <button
                className="transfer-history__btn transfer-history__btn--discard"
                onClick={() => handleDiscard(t.id)}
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
