import { cancelTransfer } from '../../hooks/useFileTransfer';
import { useTransferStore } from '../../store/useTransferStore';
import { formatBytes } from '../../utils/formatters';
import styles from './TransferQueue.module.css';

export const TransferQueue = () => {
  const queue = useTransferStore((s) => s.queue);
  const activeTransferId = useTransferStore((s) => s.activeTransferId);

  if (queue.length === 0) return null;

  return (
    <div className={styles.queueContainer}>
      <h2 className={styles.queueTitle}>Transfer queue · {queue.filter(entry => entry.status === 'completed').length} of {queue.length} delivered</h2>
      <ul className={styles.queueList}>
        {queue.map((item) => {
          const name = item.file?.name || item.source?.fileName || item.metadata?.fileName || 'Unknown file';
          const isActive = item.id === activeTransferId;
          const isPending = item.status === 'waiting' || item.status === 'preparing';
          const isDone = item.status === 'completed' || item.status === 'history';
          const isFailed = item.status === 'failed' || item.status === 'cancelled';
          const canCancel = isPending || item.status === 'transferring' || item.status === 'completing';

          return (
            <li
              key={item.id}
              className={`${styles.queueItem} ${isActive ? styles.active : ''}`}
            >
              <div className={styles.itemInfo}>
                <div className={styles.fileName}>
                  <bdi>{name}</bdi>
                </div>
                <div className={styles.fileMeta}>
                  {formatBytes(item.metadata?.fileSize || item.file?.size || item.source?.fileSize || 0)}
                  <span className={`${styles.statusBadge} ${styles[item.status]}`}>
                    • {item.status}
                  </span>
                </div>
              </div>

              <div className={styles.itemActions}>
                {isActive && (
                  <div className={styles.progress}>
                    {item.progress.percentage}%
                  </div>
                )}
                {isDone && <span className={styles.doneIcon}>✓</span>}
                {isFailed && <span className={styles.failedIcon}>✗</span>}

                {item.status === 'failed' && item.direction === 'send' && !isActive &&
                  <button aria-label={'Retry ' + name} onClick={() => useTransferStore.getState().resend(item.id)}>Retry</button>}
                {canCancel && (
                  <button
                    className={styles.cancelBtn}
                    onClick={() => cancelTransfer(item.id)}
                    title="Cancel transfer"
                    aria-label={'Cancel transfer of ' + name}
                  >
                    ×
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
