import { useState, useEffect, useRef } from 'react';
import { ArrowDownToLine, ArrowUpRight, LockKeyhole, ShieldCheck } from './components/Icons';
import { useConnectionStore } from './store/useConnectionStore';
import { receiverAccess, useWebRTC } from './hooks/useWebRTC';
import { ConnectionStatus } from './components/ConnectionStatus/ConnectionStatus';
import { ErrorPanel } from './components/ErrorPanel/ErrorPanel';

import { ThemeToggle } from './components/ThemeToggle/ThemeToggle';
import { DropZone } from './components/DropZone/DropZone';
import { SharePanel } from './components/SharePanel/SharePanel';
import { useFileTransfer } from './hooks/useFileTransfer';
import { TransferProgress } from './components/TransferProgress/TransferProgress';
import { TransferHistory } from './components/TransferHistory/TransferHistory';

import { ReselectFile } from './components/ReselectFile';
import { identify, rememberSender, restoreSender, forgetSender } from './services/SenderRecovery';
import { createRoom } from './services/Api';
import './index.css';

function App() {
  const store = useConnectionStore();
  const { startTransfer, transferStatus } = useFileTransfer();

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch { /* Use the device theme if storage is disabled. */ }
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  
  // Routing state
  const isReceiveView = window.location.pathname.startsWith('/receive/');
  const supported = window.isSecureContext && typeof RTCPeerConnection === 'function'
    && typeof crypto.randomUUID === 'function';
  const urlRoomId = isReceiveView ? window.location.pathname.split('/receive/')[1] : null;

  const [accepted, setAccepted] = useState(() => {
    try { return !!urlRoomId && !!sessionStorage.getItem('peerlink:receiver:' + urlRoomId); }
    catch { return false; }
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const { connect, retry, disconnect } = useWebRTC();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    try { localStorage.setItem('theme', nextTheme); } catch { /* This tab still switches. */ }
  };

  const pendingFiles = useRef<File[]>([]);
  const stopRecording = useRef<(() => void) | undefined>(undefined);
  const [storageWarning, setStorageWarning] = useState(false);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    if (!supported) return;
    if (urlRoomId && accepted) connect(receiverAccess(urlRoomId));
    else if (!isReceiveView) {
      const access = restoreSender();
      if (access) {
        stopRecording.current = rememberSender(access, () => setStorageWarning(true));
        connect(access);
      }
    }
    return () => stopRecording.current?.();
  }, [urlRoomId, connect, accepted, isReceiveView, supported]);

  useEffect(() => {
    if (store.roomId) heading.current?.focus();
  }, [store.roomId]);

  useEffect(() => {
    if (store.isInitiator && (store.error?.code === 'INVALID_ROOM' || store.error?.code === 'PARTNER_LEFT')) {
      stopRecording.current?.();
      forgetSender();
    }
  }, [store.error, store.isInitiator]);

  const handleCreateRoom = async (files: File[]) => {
    if (useConnectionStore.getState().peerState === 'connecting') return;
    if (!files.length) return;
    pendingFiles.current = files;
    setPreparing(true);
    useConnectionStore.setState({ peerState: 'connecting', error: null });
    let checked = false;
    try {
      const sources = [];
      for (const file of files) sources.push(await identify(file));
      checked = true;
      const { roomId, ownerToken } = await createRoom();
      const access = { roomId, role: 'sender' as const, token: ownerToken };
      startTransfer(files, sources);
      stopRecording.current = rememberSender(access, () => setStorageWarning(true));
      connect(access);
      pendingFiles.current = [];
    } catch {
      useConnectionStore.setState({
        peerState: 'failed', error: { code: 'GENERIC_ERROR', message: checked ? 'Could not create a room. Check your connection and try again.' : 'Could not read the selection. Choose the files again.' },
      });
    } finally {
      setPreparing(false);
    }
  };

  const handleRetry = () => {
    if (pendingFiles.current.length) void handleCreateRoom(pendingFiles.current);
    else retry();
  };

  const handleCreateNew = () => {
    if (!isReceiveView) {
      stopRecording.current?.();
      forgetSender();
    }
    disconnect(true);
    window.location.href = '/';
  };

  const shareLink = store.roomId ? `${window.location.origin}/receive/${store.roomId}` : '';

  const invitation = isReceiveView && !accepted;
  const title = isReceiveView ? 'Receive files' : store.roomId ? 'Share your files' : 'Send files';

  return (
    <>
      <a className="skip" href="#transfer">Skip to transfer</a>
      <header className="topbar">
        <div className="wrap bar">
          <div className="brand"><img src="/favicon.svg" width="38" height="38" alt="" />PeerLink</div>
          <a className="history-link" href="#activity">Activity</a>
          <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
        </div>
      </header>
      <div className="wrap workspace">
        <main id="transfer" tabIndex={-1}>
          <div className="section-heading">
            <h1 ref={heading} tabIndex={-1}>{title}</h1>
            {store.roomId && <button onClick={handleCreateNew}>{isReceiveView ? 'Leave room' : 'End room'}</button>}
          </div>
          <ConnectionStatus />
          <ErrorPanel onRetry={handleRetry} onCreateNew={handleCreateNew} />
          {!supported ? (
            <section className="card stack" role="alert">
              <h2>File transfer unavailable</h2>
              <p>{window.isSecureContext
                ? 'Open this link in a browser that supports WebRTC and secure file transfers.'
                : 'Open PeerLink over HTTPS to transfer files securely.'}</p>
            </section>
          ) : invitation ? (
            <section className="card stack">
              <ArrowDownToLine size={32} className="accent" />
              <h2>Do you trust the sender?</h2>
              <p>Accept to receive all files in this room. PeerLink keeps copies in this browser and requests automatic downloads for files below 100 MiB.</p>
              <p>Your peer may see your network address. A relay may carry encrypted traffic.</p>
              <p>{'showSaveFilePicker' in window ? 'Large files need enough free browser storage.' : 'This browser can receive files up to 256 MiB each.'}</p>
              <div className="actions">
                <button className="primary" onClick={() => setAccepted(true)}>Accept files</button>
                <a href="/">Decline</a>
              </div>
            </section>
          ) : isReceiveView ? (
            <>
              {transferStatus === 'idle' && store.peerState !== 'failed' && (
                <p role="status">{store.peerState === 'connected' ? 'Connected. Waiting for files…' : 'Waiting for the sender…'}</p>
              )}
              <TransferProgress />
            </>
          ) : !store.roomId ? (
            <>
              <p className="intro">Share with one person using a private link or QR code.</p>
              {preparing ? <p className="card" role="status">Checking files for recovery…</p> : <DropZone onFilesSelected={handleCreateRoom} />}
              <div className="hint-row"><LockKeyhole size={17} />
                <span>Encrypted in transit. A relay may carry traffic. PeerLink’s server never stores your files.</span>
              </div>
              <details className="guide">
                <summary>How sharing works</summary>
                <ol>
                  <li>Choose files and wait for PeerLink to check them.</li>
                  <li>Send the link to one trusted person. The first person to accept gets the receiver slot.</li>
                  <li>Keep both tabs open until delivery is confirmed. The receiver can save verified files from Activity.</li>
                </ol>
                <p>Available browser storage limits file size. Receivers without a streaming file picker can accept up to 256 MiB per file.</p>
              </details>
            </>
          ) : (
            <>
              {store.signalingOnline
                ? <SharePanel shareLink={shareLink} />
                : <p role="status">{store.peerState === 'connected' ? 'Signaling unavailable. Transfer channel open.' : 'Room link unavailable.'}</p>}
              {storageWarning && <p role="alert">Tab storage unavailable. Keep this tab open to finish sending.</p>}
              {store.peerState !== 'failed' && <ReselectFile />}
              <TransferProgress />
            </>
          )}
          {store.roomId && <div className="hint-row"><ShieldCheck size={18} />
            <span>Keep this tab open. If disconnected, return within 90 seconds to resume.</span>
          </div>}
        </main>
        <aside id="activity" tabIndex={-1} aria-label="Activity">
          <TransferHistory />
          {isReceiveView && <a className="home" href="/" target="_blank" rel="noopener">Send files in a new tab <ArrowUpRight size={16} /></a>}
        </aside>
      </div>
    </>
  );
}

export default App;
