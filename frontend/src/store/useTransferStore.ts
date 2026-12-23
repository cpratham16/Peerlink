import { create } from 'zustand';
import type { FileIdentity, FileMetadata, TransferProgress, TransferItem, TransferStatus } from '../types/transfer';

type Result = Extract<TransferStatus, 'completed' | 'failed' | 'paused' | 'cancelled'>;
interface TransferStore {
  queue: TransferItem[];
  activeTransferId: string | null;
  enqueueFiles(files: File[], sources: FileIdentity[]): void;
  restore(items: TransferItem[]): void;
  reselect(id: string, file: File): void;
  retry(id: string): void;
  committed(id: string, bytes: number): void;
  takeNext(): TransferItem | undefined;
  begin(meta: FileMetadata, direction: TransferItem['direction']): void;
  progress(id: string, bytes: number, chunks: number): void;
  completing(id: string): void;
  finish(id: string, status: Result, error?: string): void;
  forgetCopy(id: string): void;
  reset(): void;
}

export const initialProgress: TransferProgress = {
  bytesTransferred: 0, totalBytes: 0, percentage: 0, chunksTransferred: 0, totalChunks: 0, speed: 0, eta: 0,
};

export function item(id: string, file: File | null): TransferItem {
  return {
    id, file, metadata: null, progress: initialProgress, status: 'waiting',
    direction: file ? 'send' : 'receive', error: null, startTime: null, verificationStatus: null,
  };
}

export function terminal(status: TransferStatus) {
  return ['completed', 'history', 'failed', 'cancelled'].includes(status);
}

export const useTransferStore = create<TransferStore>((set, get) => {
  function change(id: string, update: (entry: TransferItem) => Partial<TransferItem>) {
    set(state => ({
      queue: state.queue.map(entry => entry.id === id && !terminal(entry.status)
        ? { ...entry, ...update(entry) } : entry),
    }));
  }

  return {
    queue: [], activeTransferId: null,
    enqueueFiles: (files, sources) => set(state => ({
      queue: [...state.queue, ...files.map((file, index) => ({ ...item(crypto.randomUUID(), file), source: sources[index] }))],
    })),

    restore: queue => set({
      queue, activeTransferId: queue.find(entry => !terminal(entry.status))?.id ?? queue.at(-1)?.id ?? null,
    }),
    reselect: (id, file) => change(id, () => ({ file, error: null })),
    retry: id => change(id, () => ({ error: null })),
    committed: (id, committedBytes) => change(id, () => ({ committedBytes })),

    takeNext() {
      const { queue, activeTransferId } = get();
      const current = queue.find(entry => entry.id === activeTransferId);
      if (current && !terminal(current.status) && current.status !== 'paused' && current.status !== 'waiting') return;
      const next = current?.status === 'paused' ? current : queue.find(entry => entry.status === 'waiting');
      if (!next?.file || next.error) return;
      set({
        activeTransferId: next.id,
        queue: queue.map(entry => entry === next ? { ...entry, status: 'preparing' } : entry),
      });
      return next;
    },

    begin(meta, direction) {
      const id = meta.transferId;
      const { queue } = get();
      const existing = queue.find(entry => entry.id === id);
      const entry: TransferItem = {
        ...(existing ?? item(id, null)), direction, metadata: meta, status: 'transferring',
        progress: { ...initialProgress, totalBytes: meta.fileSize, totalChunks: meta.totalChunks },
        startTime: performance.now(), committedBytes: 0, error: null, verificationStatus: null,
      };
      set({ activeTransferId: id, queue: existing
        ? queue.map(other => other.id === id ? entry : other) : [...queue, entry] });
    },

    progress(id, bytes, chunks) {
      change(id, entry => {
        const total = entry.progress.totalBytes;
        const elapsed = (performance.now() - (entry.startTime ?? performance.now())) / 1000;
        const speed = elapsed > 0 ? bytes / elapsed : 0;
        return { progress: {
          ...entry.progress, bytesTransferred: bytes, chunksTransferred: chunks, speed,
          eta: speed ? (total - bytes) / speed : 0, percentage: total ? Math.floor(100 * bytes / total) : 0,
        } };
      });
    },

    completing: id => change(id, entry => ({
      status: 'completing', verificationStatus: entry.direction === 'receive' ? 'verifying' : null,
    })),

    finish: (id, status, error) => change(id, entry => ({
      status, error: error ?? null,
      verificationStatus: status === 'completed' ? 'verified' : null,
      progress: status === 'completed' ? { ...entry.progress, percentage: 100 } : entry.progress,
    })),

    forgetCopy: id => set(state => {
      const queue = state.queue.filter(entry => entry.direction !== 'receive' || entry.id !== id);
      return { queue, activeTransferId: state.activeTransferId === id ? queue.at(-1)?.id ?? null : state.activeTransferId };
    }),
    reset: () => set({ queue: [], activeTransferId: null }),
  };
});
