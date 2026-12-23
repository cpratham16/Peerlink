import { useState, useEffect, useRef } from 'react';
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

  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
  );
  
  // Routing state
  const isReceiveView = window.location.pathname.startsWith('/receive/');
  const urlRoomId = isReceiveView ? window.location.pathname.split('/receive/')[1] : null;

  const { connect, retry, disconnect } = useWebRTC();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('theme', nextTheme);
  };

  const pendingFiles = useRef<File[]>([]);
  const stopRecording = useRef<(() => void) | undefined>(undefined);
  const [storageWarning, setStorageWarning] = useState(false);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    if (urlRoomId) connect(receiverAccess(urlRoomId));
    else {
      const access = restoreSender();
      if (access) {
        stopRecording.current = rememberSender(access, () => setStorageWarning(true));
        connect(access);
      }
    }
    return () => stopRecording.current?.();
  }, [urlRoomId, connect]);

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
    try {
      const sources = [];
      for (const file of files) sources.push(await identify(file));
      const { roomId, ownerToken } = await createRoom();
      const access = { roomId, role: 'sender' as const, token: ownerToken };
      startTransfer(files, sources);
      stopRecording.current = rememberSender(access, () => setStorageWarning(true));
      connect(access);
      pendingFiles.current = [];
    } catch {
      useConnectionStore.setState({
        peerState: 'failed', error: { code: 'GENERIC_ERROR', message: 'Could not create a room.' },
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

  return (
    <div className="app-layout">
      <aside className="sidebar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: 'var(--space-md)' }}>
          <div style={{ 
            width: '32px', 
            height: '32px', 
            backgroundColor: 'var(--accent-primary)', 
            borderRadius: 'var(--radius-md)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 0 15px var(--accent-glow)'
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="18" cy="5" r="3"></circle>
              <circle cx="6" cy="12" r="3"></circle>
              <circle cx="18" cy="19" r="3"></circle>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
            </svg>
          </div>
          <h1 style={{ fontSize: '1.25rem' }}>PeerLink</h1>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-sm)' }}>
          <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
          <ConnectionStatus />
        </div>

        <div style={{ marginTop: 'auto' }}>
          <TransferHistory />
        </div>
      </aside>

      <main className="main-stage">
        {!isReceiveView ? (
          <div style={{ maxWidth: '800px', margin: '0 auto', width: '100%', animation: 'fadeIn 0.6s ease-out' }}>
            {!store.roomId ? (
              preparing ? <p role="status">Checking files for recovery…</p> : <DropZone onFilesSelected={handleCreateRoom} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
                 {store.signalingOnline
                   ? <SharePanel roomId={store.roomId} shareLink={shareLink} />
                   : <p role="status">{store.peerState === 'connected' ? 'Signaling unavailable. Transfer channel open.' : 'Room link unavailable.'}</p>}
                 <button onClick={handleCreateNew}>End room</button>
                 {storageWarning && <p role="alert">Tab storage unavailable. Keep this tab open to finish sending.</p>}
                 {store.peerState !== 'failed' && <ReselectFile />}
                 <TransferProgress />
              </div>
            )}
          </div>
        ) : (
          <div style={{ maxWidth: '600px', margin: 'var(--space-3xl) auto', width: '100%', textAlign: 'center', animation: 'fadeIn 0.6s ease-out' }}>
            <div className="card glass" style={{ padding: 'var(--space-2xl)' }}>
              <h2 style={{ fontSize: '1.75rem', marginBottom: 'var(--space-md)' }}>Receiving Files</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-xl)' }}>
                {store.peerState === 'connected'
                  ? (transferStatus === 'idle' ? 'Connected to sender. Waiting for files...' : 'Connected to sender.')
                  : store.peerState === 'failed' ? 'Unable to join room.' : 'Waiting for the sender...'}
              </p>
              <TransferProgress />
            </div>
          </div>
        )}

        <div style={{ marginTop: 'auto' }}>
          <ErrorPanel onRetry={handleRetry} onCreateNew={handleCreateNew} />
        </div>
      </main>
    </div>
  );
}

export default App;
