import { CheckCircle2, FileText } from '../Icons';
import { cancelTransfer } from '../../hooks/useFileTransfer';
import { useTransferStore } from '../../store/useTransferStore';
import { formatBytes, formatSpeed, formatEta } from '../../utils/formatters';
import { TransferQueue } from '../TransferQueue/TransferQueue';
import './TransferProgress.css';

function failure(error: string | null) {
  if (error?.includes('256 MiB')) return 'This browser can receive up to 256 MiB per file. Use a browser with a streaming file picker.';
  if (error?.includes('timed out')) return 'The peer stopped responding. Check both connections before retrying.';
  if (error?.includes('Checksum')) return 'The file did not pass verification. Ask the sender to send the original again.';
  if (error?.includes('Receiver')) return 'The receiver could not store or verify the file. Check available space on their device.';
  return 'The file could not be delivered. Check the connection, original file and available browser storage.';
}

export function TransferProgress() {
  const queue = useTransferStore((s) => s.queue);
  const activeId = useTransferStore((s) => s.activeTransferId);
  const active = queue.find(entry => entry.id === activeId);
  if (!active) return queue.length ? <TransferQueue /> : null;
  const { id, status, direction, progress, metadata, source, error } = active;
  const name = metadata?.fileName ?? source?.fileName ?? 'File';
  const total = metadata?.fileSize ?? source?.fileSize ?? 0;
  const send = direction === 'send';
  const complete = status === 'completed';
  const transferring = status === 'transferring';
  const verifying = status === 'completing';
  const paused = status === 'paused';
  const failed = status === 'failed';
  const pending = transferring || verifying || status === 'preparing';
  const reselect = send && !active.file && (paused || status === 'waiting');
  const percent = complete ? 100 : progress.percentage;
  const label = complete ? (send ? 'Delivery confirmed by receiver' : 'File ready to save')
    : failed ? 'Transfer failed' : status === 'cancelled' ? 'Transfer cancelled'
    : reselect ? 'Waiting for the original file'
    : paused ? 'Transfer paused' : verifying ? (send ? 'Waiting for receiver confirmation…' : 'Verifying integrity…')
    : transferring ? (send ? 'Sending' : 'Receiving') : 'Preparing transfer';
  const milestone = transferring ? ' · ' + Math.floor(percent / 25) * 25 + '%' : '';
  return (
    <>
      <section className="card stack transfer" aria-label="Current transfer">
        <div className="file-summary">
          {complete ? <CheckCircle2 className="success" /> : <FileText className="accent" />}
          <div><h2><bdi>{name}</bdi></h2>
            <p>{formatBytes(total)}{queue.length > 1 && ' · File ' + (queue.indexOf(active) + 1) + ' of ' + queue.length}</p>
          </div>
        </div>
        <div className="progress-heading">
          <strong className={complete ? 'success' : undefined}>{label}</strong>
          {(pending || paused || complete) && <span>{percent}%</span>}
        </div>
        <span role="status" aria-atomic="true" className="sr-only">{name} · {label}{milestone}</span>
        {(pending || paused || complete) && (
          <progress aria-label={send ? 'File bytes queued' : 'File bytes received'} value={percent} max={100} />
        )}
        {complete && <div className="actions">
          <span className="success">Integrity Verified</span>
          {!send && <a href="#activity">Save from Activity</a>}
        </div>}
        {(pending || paused) && !reselect && (
          <>
            <dl>
              <div><dt>{send ? 'Queued' : 'Received'}</dt><dd>{formatBytes(progress.bytesTransferred)}</dd></div>
              <div><dt>Speed</dt><dd>{transferring && progress.speed ? formatSpeed(progress.speed) : '—'}</dd></div>
              <div><dt>Time left</dt><dd>{transferring && progress.eta ? formatEta(Math.ceil(progress.eta)) : '—'}</dd></div>
            </dl>
            {!send && <p>{formatBytes(active.committedBytes ?? 0)} stored on this device</p>}
            {paused && <p>{error || 'Waiting for reconnection…'}</p>}
            <div className="actions">
              {send && paused && error &&
                <button className="primary" onClick={() => useTransferStore.getState().retry(id)}>Retry transfer</button>}
              {(!paused || send) && <button onClick={() => cancelTransfer(id)}>Cancel</button>}
            </div>
          </>
        )}
        {failed && <>
          <p role="alert">{failure(error)}</p>
          {send && <button onClick={() => useTransferStore.getState().resend(id)}>Select file to retry</button>}
        </>}
      </section>
      {queue.length > 1 && <TransferQueue />}
    </>
  );
}
