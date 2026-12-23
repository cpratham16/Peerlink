import { useConnectionStore } from '../../store/useConnectionStore';
import styles from './ErrorPanel.module.css';

interface ErrorPanelProps {
  onRetry: () => void;
  onCreateNew: () => void;
}

export function ErrorPanel({ onRetry, onCreateNew }: ErrorPanelProps) {
  const { error, peerState } = useConnectionStore();

  if (!error || (peerState !== 'failed' && peerState !== 'disconnected')) {
    return null;
  }

  const getErrorContent = () => {
    switch (error.code) {
      case 'ROOM_FULL':
        return {
          heading: "Room full",
          body: "This link already has a receiver. Ask the sender for a new room.",
          actionLabel: "Go home",
          actionFn: onCreateNew
        };
      case 'ICE_FAILED':
        return {
          heading: "Connection Failed",
          body: "Unable to establish a direct connection. This may be caused by a restrictive network.",
          actionLabel: "Try Again",
          actionFn: onRetry
        };
      case 'WS_CLOSED':
        return {
          heading: "Connection Lost",
          body: "The signaling connection was interrupted. Your partner may have closed their browser.",
          actionLabel: "Try Again",
          actionFn: onRetry
        };
      case 'INVALID_ROOM':
        return {
          heading: "Room Not Found",
          body: "This room doesn't exist or has expired. Ask your partner for a new link.",
          actionLabel: "Create New Room",
          actionFn: onCreateNew
        };
      case 'PARTNER_LEFT':
        return {
          heading: "Partner Disconnected",
          body: "Your partner has left the session.",
          actionLabel: "Create New Room",
          actionFn: onCreateNew
        };
      case 'GENERIC_ERROR':
      default:
        return {
          heading: "Something Went Wrong",
          body: "An unexpected error occurred. Please try again.",
          actionLabel: "Try Again",
          actionFn: onRetry
        };
    }
  };

  const content = getErrorContent();

  return (
    <div className={styles.errorPanel} role="alert">
      <div className={styles.iconWrapper}>
        <span className={styles.icon}>⚠</span>
      </div>
      <div className={styles.content}>
        <h3 className={styles.heading}>{content.heading}</h3>
        <p className={styles.body}>{content.body}</p>
        <button className={styles.actionButton} onClick={content.actionFn}>
          {content.actionLabel}
        </button>
      </div>
    </div>
  );
}
