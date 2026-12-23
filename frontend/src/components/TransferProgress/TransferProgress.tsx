import { cancelTransfer } from '../../hooks/useFileTransfer';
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

export function TransferProgress() {
  const queue = useTransferStore((s) => s.queue);
  const activeTransferId = useTransferStore((s) => s.activeTransferId);
  const activeItem = queue.find((i) => i.id === activeTransferId);

  // Overall queue metrics
  const totalFiles = queue.length;
  if (!activeItem) return totalFiles ? <TransferQueue /> : null;
  const currentFileIndex = queue.indexOf(activeItem) + 1;
  const onCancel = () => cancelTransfer(activeItem.id);
  let content;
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
          {direction === 'send' ? 'Delivery confirmed by receiver' : 'File ready to save'}
        </div>
        {verificationStatus === 'verified' && (
          <div className="transfer-progress__verification verification-success">
            ✓ Integrity Verified
          </div>
        )}
        {fileMetadata && (
          <div className="transfer-progress__stat" style={{ marginTop: '8px' }}>
            {fileMetadata.fileName} — {formatSize(fileMetadata.fileSize)}
          </div>
        )}
      </div>
    );
  } else if (status === 'cancelled') {
    content = <p role="status">Transfer cancelled</p>;
  } else if (direction === 'send' && !activeItem.file && activeItem.source && !['cancelled', 'failed'].includes(status)) {
    content = <p>Waiting for the original file.</p>;
  } else if (status === 'paused') {
    content = (
      <>
        <p role="status">{error || (direction === 'receive'
          ? 'Transfer paused. Waiting for the sender…' : 'Transfer paused. Waiting for reconnection…')}</p>
        {direction === 'receive' && <p>{formatSize(activeItem.committedBytes ?? 0)} stored on this device</p>}
        {direction === 'send' && error &&
          <button onClick={() => useTransferStore.getState().retry(activeItem.id)}>Retry transfer</button>}
        {direction === 'send' && <button onClick={onCancel}>Cancel</button>}
      </>
    );
  } else if (status === 'failed') {
    content = <div role="alert">Transfer failed. {error}</div>;
  } else {
    // Bytes in the transport are distinct from final delivery.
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
              <span className="transfer-progress__stat-label">{direction === 'send' ? 'Queued' : 'Received'}</span>
              <span className="transfer-progress__stat-value">{formatSize(progress.bytesTransferred)}</span>
            </div>
            <div className="transfer-progress__stat-card">
              <span className="transfer-progress__stat-label">Mode</span>
              <span className="transfer-progress__stat-value">P2P Direct</span>
            </div>
          </div>

          {direction === 'receive' && <p>{formatSize(activeItem.committedBytes ?? 0)} stored on this device</p>}
          {status === 'completing' && (
            <p role="status">{direction === 'send' ? 'Waiting for receiver confirmation…' : 'Verifying integrity…'}</p>
          )}
          <div className="transfer-progress__active-actions">
            <button className="transfer-progress__cancel" onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </>
    );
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
