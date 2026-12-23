import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useConnectionStore } from './store/useConnectionStore';
import { useTransferStore } from './store/useTransferStore';
import { useWebRTC } from './hooks/useWebRTC';
import { SignalingService } from './services/SignalingService';
import { ConnectionStatus } from './components/ConnectionStatus/ConnectionStatus';
import { ErrorPanel } from './components/ErrorPanel/ErrorPanel';
import { useDebugLog } from './hooks/useDebugLog';

import { ThemeToggle } from './components/ThemeToggle/ThemeToggle';
import { DropZone } from './components/DropZone/DropZone';
import { SharePanel } from './components/SharePanel/SharePanel';
import { useFileTransfer } from './hooks/useFileTransfer';
import { TransferProgress } from './components/TransferProgress/TransferProgress';
import { TransferHistory } from './components/TransferHistory/TransferHistory';

import { createRoom, endpoints } from './services/Api';
import './index.css';

function App() {
  const { addLog } = useDebugLog();
  const store = useConnectionStore();
  const { startTransfer, cancel, transferStatus } = useFileTransfer();

  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('theme') === 'light' ? 'light' : 'dark'
  );
  
  // Routing state
  const isReceiveView = window.location.pathname.startsWith('/receive/');
  const urlRoomId = isReceiveView ? window.location.pathname.split('/receive/')[1] : null;

  const signalingService = useMemo(() => new SignalingService(addLog), [addLog]);
  const { initConnection, disconnect, handleSignalingMessage } = useWebRTC(signalingService, addLog);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('theme', nextTheme);
  };

  const pendingFiles = useRef<File[]>([]);

  useEffect(() => signalingService.onMessage(handleSignalingMessage),
    [signalingService, handleSignalingMessage]);

  const connectRoom = useCallback(async (roomId: string, initiator: boolean) => {
    const connection = useConnectionStore.getState();
    connection.reset();
    connection.setIsInitiator(initiator);
    if (!initiator) connection.setRoomId(roomId);
    try {
      await initConnection(roomId, initiator);
      await signalingService.connect(endpoints().socket);
      signalingService.send({ type: 'join', roomId });
      connection.setRoomId(roomId);
      return true;
    } catch {
      connection.setPeerState('failed');
      connection.setError({ code: 'GENERIC_ERROR', message: 'Could not connect to the room.' });
      return false;
    }
  }, [initConnection, signalingService]);

  useEffect(() => {
    if (urlRoomId && useConnectionStore.getState().peerState === 'idle') {
      void connectRoom(urlRoomId, false);
    }
  }, [urlRoomId, connectRoom]);

  const handleCreateRoom = async (files: File[]) => {
    if (useConnectionStore.getState().peerState === 'connecting') return;
    pendingFiles.current = files;
    store.setPeerState('connecting');
    store.setError(null);
    try {
      const roomId = await createRoom();
      if (await connectRoom(roomId, true)) {
        startTransfer(files);
        pendingFiles.current = [];
      }
    } catch {
      store.setPeerState('failed');
      store.setError({ code: 'GENERIC_ERROR', message: 'Could not create a room.' });
    }
  };

  const handleResume = async (transferId: string, roomId: string) => {
    const session = useTransferStore.getState().pausedTransfers.find(t => t.id === transferId);
    if (session && await connectRoom(roomId || session.roomId, false)) {
      useTransferStore.getState().resumeTransfer(transferId);
    }
  };

  const handleRetry = () => {
    disconnect();
    if (store.roomId) {
      void connectRoom(store.roomId, store.isInitiator);
    } else if (pendingFiles.current.length) {
      void handleCreateRoom(pendingFiles.current);
    }
  };

  const handleCreateNew = () => {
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
          <TransferHistory onResume={handleResume} />
        </div>
      </aside>

      <main className="main-stage">
        {!isReceiveView ? (
          <div style={{ maxWidth: '800px', margin: '0 auto', width: '100%', animation: 'fadeIn 0.6s ease-out' }}>
            {!store.roomId ? (
              <DropZone onFilesSelected={handleCreateRoom} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
                 <SharePanel roomId={store.roomId} shareLink={shareLink} />
                 <TransferProgress 
                   onCancel={cancel} 
                   onResume={() => handleResume(useTransferStore.getState().activeTransferId || '', store.roomId || '')}
                 />
              </div>
            )}
          </div>
        ) : (
          <div style={{ maxWidth: '600px', margin: 'var(--space-3xl) auto', width: '100%', textAlign: 'center', animation: 'fadeIn 0.6s ease-out' }}>
            <div className="card glass" style={{ padding: 'var(--space-2xl)' }}>
              <h2 style={{ fontSize: '1.75rem', marginBottom: 'var(--space-md)' }}>Receiving Files</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-xl)' }}>
                {store.peerState === 'connected' 
                  ? (transferStatus === 'idle' ? 'Connected to sender. Waiting for files...' : 'Transfer in progress...') 
                  : `Connecting to secure room ${urlRoomId}...`}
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
