import { Radio, ShieldCheck } from '../Icons';
import { useConnectionStore } from '../../store/useConnectionStore';
import styles from './ConnectionStatus.module.css';

export function ConnectionStatus() {
  const { peerState, roomId, route, transfer, fallback, signalingOnline } = useConnectionStore();
  if (!roomId) return null;
  const open = peerState === 'connected' && !!transfer;
  return (
    <div className={styles.network}>
      <span role="status" className={open ? styles.open : styles.state}>
        {open ? <ShieldCheck size={16} /> : <Radio size={16} />}
        {open ? 'SECURE' : peerState.toUpperCase()}
      </span>
      {open && <span>{route ? route + ' connection' : 'Route unknown'}</span>}
      <span>Relay setup · <span>{fallback ? 'Public fallback' : signalingOnline ? 'Metered' : 'Pending'}</span></span>
    </div>
  );
}
