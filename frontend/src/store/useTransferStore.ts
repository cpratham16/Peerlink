import { create } from 'zustand';
import type { TransferStatus, TransferDirection, FileMetadata, TransferProgress, TransferSession, TransferItem } from '../types/transfer';
import { getPausedTransfers } from '../services/TransferDatabase';

interface TransferStore {
  queue: TransferItem[];
  activeTransferId: string | null;
  pausedTransfers: TransferSession[];

  // Speed calculation refs (not reactive — internal use only)
  _lastBytes: number;
  _lastTimestamp: number;

  // Actions
  enqueueFiles: (files: File[]) => void;
  advanceQueue: () => void;
  
  startSending: (file: File, metadata: FileMetadata) => void;
  startReceiving: (metadata: FileMetadata) => void;
  updateProgress: (bytesTransferred: number, chunksTransferred: number) => void;
  completeTransfer: () => void;
  failTransfer: (error: string) => void;
  cancelTransfer: (transferId?: string) => void;
  setVerificationStatus: (status: 'verifying' | 'verified' | 'mismatch' | 'unverified' | null) => void;
  pauseTransfer: () => void;
  resumeTransfer: (transferId: string) => void;
  
  loadPausedTransfers: () => Promise<void>;
  removePausedTransfer: (transferId: string) => void;
  reset: () => void;
}

export const initialProgress: TransferProgress = {
  bytesTransferred: 0,
  totalBytes: 0,
  percentage: 0,
  chunksTransferred: 0,
  totalChunks: 0,
  speed: 0,
  eta: 0,
};

export const useTransferStore = create<TransferStore>((set, get) => ({
  queue: [],
  activeTransferId: null,
  pausedTransfers: [],
  _lastBytes: 0,
  _lastTimestamp: 0,

  enqueueFiles: (files: File[]) => {
    const newItems: TransferItem[] = files.map(file => ({
      id: crypto.randomUUID(),
      file,
      metadata: null,
      progress: { ...initialProgress },
      status: 'waiting',
      direction: 'send',
      error: null,
      startTime: null,
      verificationStatus: null,
    }));
    
    set(state => ({
      queue: [...state.queue, ...newItems]
    }));
  },

  advanceQueue: () => {
    const state = get();
    // Only advance if no active transfer or the current one is completed/history/cancelled/failed
    const activeItem = state.queue.find(item => item.id === state.activeTransferId);
    if (activeItem && !['completed', 'history', 'failed', 'cancelled'].includes(activeItem.status)) {
      return; // current transfer is still active
    }

    const nextItem = state.queue.find(item => item.status === 'waiting');
    if (nextItem) {
      set(state => ({
        activeTransferId: nextItem.id,
        queue: state.queue.map(item => 
          item.id === nextItem.id ? { ...item, status: 'preparing' } : item
        ),
        _lastBytes: 0,
        _lastTimestamp: performance.now()
      }));
    } else {
      set({ activeTransferId: null });
    }
  },

  startSending: (file, metadata) => {
    const state = get();
    const targetId = metadata.transferId || state.activeTransferId;
    if (!targetId) return;

    set(state => ({
      queue: state.queue.map(item => 
        item.id === targetId ? {
          ...item,
          status: 'transferring',
          metadata,
          progress: { ...initialProgress, totalBytes: file.size, totalChunks: metadata.totalChunks },
          startTime: performance.now(),
          error: null,
        } : item
      ),
      _lastBytes: 0,
      _lastTimestamp: performance.now(),
    }));
  },

  startReceiving: (metadata) => {
    const state = get();
    // For receivers, they don't enqueue files beforehand. 
    // New metadata means a new active item.
    const newItemId = metadata.transferId || crypto.randomUUID();
    
    const newItem: TransferItem = {
      id: newItemId,
      file: null,
      metadata,
      progress: { ...initialProgress, totalBytes: metadata.fileSize, totalChunks: metadata.totalChunks },
      status: 'transferring',
      direction: 'receive',
      error: null,
      startTime: performance.now(),
      verificationStatus: null,
    };

    set(state => ({
      queue: [...state.queue, newItem],
      activeTransferId: newItemId,
      _lastBytes: 0,
      _lastTimestamp: performance.now(),
    }));
  },

  updateProgress: (bytesTransferred, chunksTransferred) => {
    const state = get();
    if (!state.activeTransferId) return;

    const now = performance.now();
    const elapsed = (now - state._lastTimestamp) / 1000;
    const activeItem = state.queue.find(i => i.id === state.activeTransferId);
    if (!activeItem) return;

    let speed = activeItem.progress.speed;
    let eta = activeItem.progress.eta;

    if (elapsed >= 0.5) {
      const deltaBytes = bytesTransferred - state._lastBytes;
      speed = Math.max(0, deltaBytes / elapsed);
      const remaining = activeItem.progress.totalBytes - bytesTransferred;
      eta = speed > 0 ? remaining / speed : 0;

      set({ _lastBytes: bytesTransferred, _lastTimestamp: now });
    }

    const percentage = activeItem.progress.totalBytes > 0
      ? Math.round((bytesTransferred / activeItem.progress.totalBytes) * 100)
      : 0;

    set(state => ({
      queue: state.queue.map(item => 
        item.id === state.activeTransferId ? {
          ...item,
          progress: {
            ...item.progress,
            bytesTransferred,
            chunksTransferred,
            percentage,
            speed,
            eta,
          }
        } : item
      )
    }));
  },

  completeTransfer: () => {
    set(state => ({
      queue: state.queue.map(item => 
        item.id === state.activeTransferId ? { ...item, status: 'completed' } : item
      )
    }));
  },

  failTransfer: (error: string) => {
    set(state => ({
      queue: state.queue.map(item => 
        item.id === state.activeTransferId ? { ...item, status: 'failed', error } : item
      )
    }));
  },

  cancelTransfer: (transferId?: string) => {
    const state = get();
    const targetId = transferId || state.activeTransferId;
    if (!targetId) return;

    set(state => ({
      queue: state.queue.map(item => 
        item.id === targetId ? { ...item, status: 'cancelled' } : item
      )
    }));
  },

  setVerificationStatus: (status) => {
    set(state => ({
      queue: state.queue.map(item => 
        item.id === state.activeTransferId ? { ...item, verificationStatus: status } : item
      )
    }));
  },

  pauseTransfer: () => {
    set(state => ({
      queue: state.queue.map(item => 
        item.id === state.activeTransferId ? { ...item, status: 'paused' } : item
      )
    }));
  },

  resumeTransfer: (transferId: string) => {
    set(state => ({
      activeTransferId: transferId,
      queue: state.queue.map(item => 
        item.id === transferId ? { ...item, status: 'resuming' } : item
      )
    }));
  },

  loadPausedTransfers: async () => {
    const transfers = await getPausedTransfers();
    set({ pausedTransfers: transfers });
  },

  removePausedTransfer: (transferId) => set((state) => ({
    pausedTransfers: state.pausedTransfers.filter(t => t.id !== transferId),
  })),

  reset: () => set({
    queue: [],
    activeTransferId: null,
    pausedTransfers: [],
    _lastBytes: 0,
    _lastTimestamp: 0,
  }),
}));
