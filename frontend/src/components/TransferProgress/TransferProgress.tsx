import React from 'react';
import { useTransferStore, initialProgress } from '../../store/useTransferStore';
import { TransferQueue } from '../TransferQueue/TransferQueue';
import './TransferProgress.css';

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec.toFixed(0)} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatEta(seconds: number): string {
  if (!isFinite(seconds) || seconds <= 0) return '--:--';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

interface TransferProgressProps {
  onCancel?: () => void;
  onResume?: () => void;
  onPause?: () => void;
}

export function TransferProgress({ onCancel, onResume, onPause }: TransferProgressProps) {
  const queue = useTransferStore((s) => s.queue);
  const activeTransferId = useTransferStore((s) => s.activeTransferId);
  const activeItem = queue.find((i) => i.id === activeTransferId);

  // Overall queue metrics
  const totalFiles = queue.length;
  // Calculate completed by index instead of just 'completed' status, so if we are on file 3, we say "2 of 3"
  const doneCount = queue.filter(
    (i) => i.status === 'completed' || i.status === 'history' || i.status === 'failed' || i.status === 'cancelled'
  ).length;
  const currentFileIndex = activeItem ? queue.findIndex((i) => i.id === activeTransferId) + 1 : doneCount;

  // Render components
  let content = null;

  if (!activeItem) {
    if (totalFiles > 0 && doneCount === totalFiles) {
      // All files done
      content = (
        <div className="transfer-progress__complete">
          <div className="transfer-progress__complete-icon verification-success">✓</div>
          <div className="transfer-progress__complete-text">
            All files transferred
          </div>
        </div>
      );
    } else {
      return null;
    }
  } else {
    const status = activeItem.status;
    const direction = activeItem.direction;
    const fileMetadata = activeItem.metadata;
    const progress = activeItem.progress || initialProgress;
    const error = activeItem.error;
    const verificationStatus = activeItem.verificationStatus;

    if (status === 'completed' || status === 'history') {
      content = (
        <div className="transfer-progress__complete">
          <div className="transfer-progress__complete-icon verification-success">✓</div>
          <div className="transfer-progress__complete-text">
            {direction === 'send' ? 'File sent successfully' : 'File received successfully'}
          </div>
          {verificationStatus === 'verified' && (
            <div className="transfer-progress__verification verification-success">
              ✓ Integrity Verified
            </div>
          )}
          {verificationStatus === 'unverified' && (
            <div className="transfer-progress__verification" style={{ color: 'var(--status-connecting)' }}>
              ⚠ Unverified — sender provided no checksum
            </div>
          )}
          {verificationStatus === 'mismatch' && (
            <div className="transfer-progress__verification" style={{ color: 'var(--status-failed)' }}>
              ✗ Checksum mismatch — do not trust this file
            </div>
          )}
          {fileMetadata && (
            <div className="transfer-progress__stat" style={{ marginTop: '8px' }}>
              {fileMetadata.fileName} — {formatSize(fileMetadata.fileSize)}
            </div>
          )}
        </div>
      );
    } else if (status === 'resuming') {
      content = (
        <div className="transfer-progress__complete">
          <div className="transfer-progress__complete-icon transfer-progress__verifying">↻</div>
          <div className="transfer-progress__complete-text">Reconnecting to peer...</div>
        </div>
      );
    } else if (status === 'paused') {
      content = (
        <div className="transfer-progress__complete">
          <div className="transfer-progress__complete-icon" style={{ color: 'var(--accent-secondary)' }}>⏸</div>
          <div className="transfer-progress__complete-text">Transfer Paused</div>
          {fileMetadata && (
            <div className="transfer-progress__stat" style={{ marginTop: '4px' }}>
              {fileMetadata.fileName} — {formatSize(progress.bytesTransferred)} / {formatSize(progress.totalBytes)}
            </div>
          )}
          <div className="transfer-progress__resume-actions">
            {onResume && (
              <button className="transfer-progress__resume" onClick={onResume}>
                ↻ Resume
              </button>
            )}
            {onCancel && (
              <button className="transfer-progress__cancel" onClick={onCancel}>
                Discard
              </button>
            )}
          </div>
        </div>
      );
    } else if (status === 'failed') {
      if (verificationStatus === 'mismatch') {
        content = (
          <div className="transfer-progress__complete" style={{ color: 'var(--status-failed)' }}>
            <div className="transfer-progress__complete-icon" style={{ backgroundColor: 'var(--status-failed)' }}>⚠</div>
            <div className="transfer-progress__complete-text">Checksum Mismatch</div>
            <div className="transfer-progress__error" style={{ color: 'var(--text-secondary)' }}>
              File corruption detected. Do not trust this file.
            </div>
          </div>
        );
      } else {
        content = (
          <div className="transfer-progress__complete">
            <div className="transfer-progress__complete-icon" style={{ backgroundColor: 'var(--status-failed)' }}>✗</div>
            <div className="transfer-progress__complete-text" style={{ color: 'var(--status-failed)' }}>Transfer Failed</div>
            <div className="transfer-progress__error">{error || 'Unknown connection error'}</div>
            {onResume && (
              <button className="transfer-progress__resume" onClick={onResume}>
                ↻ Retry Transfer
              </button>
            )}
          </div>
        );
      }
    } else {
      // transferring, preparing, waiting
      const radius = 80;
      const circumference = 2 * Math.PI * radius;
      const offset = circumference - (progress.percentage / 100) * circumference;

      content = (
        <>
          <div className="transfer-progress__header">
            <div>
              <div className="transfer-progress__filename">
                {fileMetadata?.fileName || activeItem.file?.name || 'Preparing...'}
              </div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)', marginTop: '4px' }}>
                {totalFiles > 1 ? `File ${currentFileIndex} of ${totalFiles}` : formatSize(progress.totalBytes)}
              </div>
            </div>
            <div className="transfer-progress__direction">
              {direction === 'send' ? 'Sending' : 'Receiving'}
            </div>
          </div>

          <div className="transfer-progress__radial-container">
            <div className="radial-progress">
              <svg width="180" height="180">
                <circle className="bg" cx="90" cy="90" r={radius} />
                <circle 
                  className="meter" 
                  cx="90" 
                  cy="90" 
                  r={radius} 
                  strokeDasharray={circumference}
                  strokeDashoffset={offset}
                />
              </svg>
              <div className="radial-progress__text">
                <span className="radial-progress__percentage">{progress.percentage}%</span>
                <span className="radial-progress__label">Syncing</span>
              </div>
            </div>

            <div className="transfer-progress__stats-grid">
              <div className="transfer-progress__stat-card">
                <span className="transfer-progress__stat-label">Speed</span>
                <span className="transfer-progress__stat-value">{formatSpeed(progress.speed)}</span>
              </div>
              <div className="transfer-progress__stat-card">
                <span className="transfer-progress__stat-label">Remaining</span>
                <span className="transfer-progress__stat-value">{formatEta(progress.eta)}</span>
              </div>
              <div className="transfer-progress__stat-card">
                <span className="transfer-progress__stat-label">Transferred</span>
                <span className="transfer-progress__stat-value">{formatSize(progress.bytesTransferred)}</span>
              </div>
              <div className="transfer-progress__stat-card">
                <span className="transfer-progress__stat-label">Mode</span>
                <span className="transfer-progress__stat-value">P2P Direct</span>
              </div>
            </div>

            {verificationStatus === 'verifying' ? (
              <div className="transfer-progress__verifying">
                <span style={{ marginRight: '8px' }}>⚡</span> Verifying Integrity...
              </div>
            ) : (
              <div className="transfer-progress__active-actions">
                {onPause && status === 'transferring' && (
                  <button className="transfer-progress__pause" onClick={onPause}>
                    Pause
                  </button>
                )}
                {onCancel && (status === 'transferring' || status === 'preparing') && (
                  <button className="transfer-progress__cancel" onClick={onCancel}>
                    Cancel
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      );
    }
  }

  return (
    <div className="transfer-progress-wrapper" style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', width: '100%' }}>
      <div className="transfer-progress">
        {content}
      </div>
      
      {totalFiles > 1 && <TransferQueue />}
    </div>
  );
}
