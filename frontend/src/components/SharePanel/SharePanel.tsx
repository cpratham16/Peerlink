import QRModule from 'react-qr-code';
import { useRef, useState } from 'react';
import { Check, Copy } from '../Icons';
import styles from './SharePanel.module.css';

const QRCode = 'default' in QRModule ? QRModule.default as typeof QRModule : QRModule;

export function SharePanel({ shareLink }: { shareLink: string }) {
  const [result, setResult] = useState<'copied' | 'manual'>();
  const field = useRef<HTMLInputElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(shareLink);
      setResult('copied');
    } catch {
      field.current?.focus();
      field.current?.select();
      setResult('manual');
    }
  }

  return (
    <section className={styles.panel} aria-label="Room invitation">
      <div className={styles.qr} role="img" aria-label="QR code for the private invite link">
        <QRCode value={shareLink} size={152} level="M" bgColor="#fff" fgColor="#11152c" />
      </div>
      <div className="stack">
        <h2>Invite one person</h2>
        <p>Scan the QR code or share this link only with the intended receiver. The first to accept joins.</p>
        <input aria-label="Private invite link" readOnly ref={field} value={shareLink}
          onFocus={event => event.currentTarget.select()} />
        <button className="primary" type="button" onClick={copy}>
          {result === 'copied' ? <Check size={17} /> : <Copy size={17} />} Copy Link
        </button>
        <span role="status">{result === 'copied' ? 'Link copied.' : result === 'manual'
          ? 'Clipboard unavailable. Copy the selected link manually.' : ''}</span>
      </div>
    </section>
  );
}
