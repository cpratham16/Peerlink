import { useConnectionStore } from '../../store/useConnectionStore';
import styles from './ConnectionStatus.module.css';

export function ConnectionStatus() {
  const { peerState, roomId, isInitiator, dataChannel, fallback, signalingOnline } = useConnectionStore();

  const getStatusProps = () => {
    switch (peerState) {
      case 'idle':
        return { color: 'var(--status-idle)', label: 'IDLE', pulse: false };
      case 'waiting':
        return { color: 'var(--status-connecting)', label: 'WAITING', pulse: true };
      case 'reconnecting':
        return { color: 'var(--status-connecting)', label: 'RECONNECTING', pulse: true };
      case 'connecting':
        return { color: 'var(--status-connecting)', label: 'CONNECTING', pulse: true };
      case 'connected':
        return { color: 'var(--status-connected)', label: 'SECURE', pulse: false };
      case 'disconnected':
        return { color: 'var(--status-failed)', label: 'OFFLINE', pulse: false };
      case 'failed':
        return { color: 'var(--status-failed)', label: 'FAILED', pulse: false };
      default:
        return { color: 'var(--status-idle)', label: 'IDLE', pulse: false };
    }
  };

  const status = getStatusProps();

  return (
    <div className={styles.card}>
      <div className={styles.badge} style={{ color: status.color }}>
        <span className={`${styles.dot} ${status.pulse ? styles.pulse : ''}`} style={{ backgroundColor: status.color }} />
        <span className={styles.label}>{status.label}</span>
      </div>

      <div className={styles.info}>
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>Session ID</span>
          <span className={styles.infoValueMono}>{roomId ? (roomId.length > 10 ? roomId.substring(0, 10) + '...' : roomId) : 'None'}</span>
        </div>
        <div className={styles.infoRow}>
          <span className={styles.infoLabel}>Node Role</span>
          <span className={styles.infoValue}>{isInitiator ? 'Initiator' : 'Receiver'}</span>
        </div>
      </div>

      <div className={styles.details}>
        <div className={styles.detailRow}>
          <span className={styles.detailLabel}>Encryption</span>
          <span className={styles.detailValue} style={{ color: 'var(--status-connected)' }}>{dataChannel?.readyState === 'open' ? 'DTLS Active' : 'Pending'}</span>
        </div>
        <div className={styles.detailRow}>
          <span className={styles.detailLabel}>Network</span>
          <span className={styles.detailValue}>{dataChannel?.readyState === 'open' ? 'Channel open' : signalingOnline ? 'Signaling' : 'Offline'}</span>
        </div>
        {roomId && <div className={styles.detailRow}>
          <span className={styles.detailLabel}>Relay config</span>
          <span className={styles.detailValue}>{fallback ? 'Public fallback' : signalingOnline ? 'Metered' : 'Pending'}</span>
        </div>}
      </div>
    </div>
  );
}
