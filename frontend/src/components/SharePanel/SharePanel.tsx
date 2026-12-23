import QRModule from 'react-qr-code';
import { useState } from 'react';
import styles from './SharePanel.module.css';

// Vite may expose the CommonJS wrapper rather than the component in development.
const QRCode = 'default' in QRModule ? QRModule.default as typeof QRModule : QRModule;

interface SharePanelProps {
  roomId: string;
  shareLink: string;
}

export const SharePanel = ({ roomId, shareLink }: SharePanelProps) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy text: ', err);
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <h3 className={styles.title}>Scan to Receive files</h3>
      </div>
      
      <div className={styles.qrContainer}>
        <QRCode 
          value={shareLink} 
          size={200} 
          level="H" 
          bgColor="#1c1b1c"
          fgColor="#e5e2e3"
        />
      </div>

      <div className={styles.info}>
        <p className={styles.roomCodeLabel}>Code: <span className={styles.code}>{roomId}</span></p>
      </div>
      
      <button 
        className={`${styles.copyBtn} ${copied ? styles.copied : ''}`} 
        onClick={handleCopy}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={styles.icon}>
          {copied ? (
            <>
              <polyline points="20 6 9 17 4 12"></polyline>
            </>
          ) : (
            <>
              <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
            </>
          )}
        </svg>
        {copied ? 'Copied!' : 'Copy Link'}
      </button>
    </div>
  );
};
