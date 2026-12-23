import React, { useState, useEffect, useMemo } from 'react';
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

import './index.css';

function App() {
  const { logs, addLog } = useDebugLog();
  const store = useConnectionStore();
  const { startTransfer, cancel, transferStatus } = useFileTransfer();

  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  
  // Routing state
  const isReceiveView = window.location.pathname.startsWith('/receive/');
  const urlRoomId = isReceiveView ? window.location.pathname.split('/receive/')[1] : null;

  const signalingService = useMemo(() => new SignalingService(addLog), [addLog]);
  const { initConnection, disconnect, handleSignalingMessage } = useWebRTC(signalingService, addLog);

  // Initialize theme
  useEffect(() => {
    const saved = localStorage.getItem('theme') as 'light' | 'dark';
    if (saved) {
      setTheme(saved);
      document.documentElement.dataset.theme = saved;
    } else {
      // Default to dark for enterprise feel
      setTheme('dark');
      document.documentElement.dataset.theme = 'dark';
    }
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    localStorage.setItem('theme', nextTheme);
  };

  const handleResume = async (transferId: string, roomId: string) => {
    try {
      addLog(`Resuming transfer ${transferId} in room ${roomId}...`);
      
      const session = useTransferStore.getState().pausedTransfers.find(t => t.id === transferId);
      if (!session) return;

      await handleJoinRoom(roomId || session.roomId);
      useTransferStore.getState().resumeTransfer(transferId);
    } catch (err: any) {
      addLog(`Resume failed: ${err.message}`);
    }
  };

  useEffect(() => {
    const unsubscribe = signalingService.onMessage(handleSignalingMessage);
    return () => unsubscribe();
  }, [signalingService, handleSignalingMessage]);

  useEffect(() => {
    if (isReceiveView && urlRoomId && store.peerState === 'idle') {
      handleJoinRoom(urlRoomId);
    }
  }, [isReceiveView, urlRoomId]);

  const handleCreateRoom = async (files: File[]) => {
    try {
      addLog('Creating room via POST /api/rooms...');
      const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8080';
      const res = await fetch(`${API_URL}/api/rooms`, { method: 'POST' });
      const data = await res.json();
      
      store.reset();
      store.setRoomId(data.roomId);
      store.setIsInitiator(true);
      
      const wsUrl = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host === 'localhost:5173' ? 'localhost:8080' : window.location.host}/ws/signal`;
      await signalingService.connect(wsUrl);
      
      signalingService.send({ type: 'join', roomId: data.roomId });
      await initConnection(data.roomId, true);
      
      startTransfer(files);
      addLog(`Selected ${files.length} file(s) for transfer`);
    } catch (err: any) {
      addLog(`Failed to create room: ${err.message}`);
    }
  };

  const handleJoinRoom = async (roomId: string) => {
    try {
      addLog(`Joining room: ${roomId}`);
      
      store.reset();
      store.setRoomId(roomId);
      store.setIsInitiator(false);
      
      const wsUrl = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host === 'localhost:5173' ? 'localhost:8080' : window.location.host}/ws/signal`;
      await signalingService.connect(wsUrl);
      
      signalingService.send({ type: 'join', roomId });
      await initConnection(roomId, false);
    } catch (err: any) {
      addLog(`Failed to join room: ${err.message}`);
    }
  };

  const handleRetry = () => {
    disconnect();
    if (store.roomId) {
      const id = store.roomId;
      const isInitiator = store.isInitiator;
      addLog('Retrying connection...');
      
      const wsUrl = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host === 'localhost:5173' ? 'localhost:8080' : window.location.host}/ws/signal`;
      store.reset();
      store.setRoomId(id);
      store.setIsInitiator(isInitiator);
      
      signalingService.connect(wsUrl).then(() => {
        signalingService.send({ type: 'join', roomId: id });
        initConnection(id, isInitiator);
      });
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
