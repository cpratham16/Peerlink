import { useEffect, useRef, useCallback } from 'react';
import { useConnectionStore } from '../store/useConnectionStore';
import { useTransferStore, initialProgress } from '../store/useTransferStore';
import { sendFile, cancelTransfer } from '../services/TransferService';
import { onDataChannelMessage, resetReceiver } from '../services/ReceiverService';

export function useFileTransfer() {
  const dataChannel = useConnectionStore((s) => s.dataChannel);
  const peerState = useConnectionStore((s) => s.peerState);
  
  const queue = useTransferStore((s) => s.queue);
  const activeTransferId = useTransferStore((s) => s.activeTransferId);
  const activeItem = queue.find(item => item.id === activeTransferId);

  // Guard: tracks which transferId has already had sendFile dispatched
  // to prevent the auto-advance effect firing twice for the same file.
  const dispatchedSendRef = useRef<string | null>(null);

  // Expose these for backward compatibility with components that haven't been updated yet
  const transferStatus = activeItem ? activeItem.status : 'idle';
  const progress = activeItem ? activeItem.progress : initialProgress;
  const fileMetadata = activeItem ? activeItem.metadata : null;
  const direction = activeItem ? activeItem.direction : null;
  const error = activeItem ? activeItem.error : null;

  // React to DataChannel messages
  useEffect(() => {
    if (!dataChannel) return;

    const handler = (event: MessageEvent) => {
      if (typeof event.data === 'string') {
        const msg = JSON.parse(event.data);
        if (msg.type === 'nack-report') {
          // I am the sender, receiver sent me a NACK report
          const active = useTransferStore.getState().queue.find(i => i.id === msg.transferId);
          if (active && active.file) {
            import('../services/TransferService').then((ts) => {
              ts.resumeSendFile(active.file!, dataChannel, msg.missingRanges, msg.transferId);
            });
          }
          return;
        }
      }
      onDataChannelMessage(event);
    };

    dataChannel.addEventListener('message', handler);

    return () => {
      dataChannel.removeEventListener('message', handler);
    };
  }, [dataChannel]);

  // Auto-Advance Loop
  useEffect(() => {
    if (peerState === 'connected' && dataChannel?.readyState === 'open') {
      const state = useTransferStore.getState();
      const currentActive = state.queue.find(i => i.id === state.activeTransferId);

      // Condition to advance: no active item, or active item is done
      const canAdvance = !currentActive || ['completed', 'history', 'failed', 'cancelled'].includes(currentActive.status);
      const hasWaiting = state.queue.some(i => i.status === 'waiting');

      if (canAdvance && hasWaiting) {
        useTransferStore.getState().advanceQueue();
        
        // After advancing, the active item is the new one
        const newState = useTransferStore.getState();
        const nextActive = newState.queue.find(i => i.id === newState.activeTransferId);
        
        // Guard: only call sendFile once per unique activeTransferId
        if (nextActive && nextActive.file && dispatchedSendRef.current !== nextActive.id) {
          dispatchedSendRef.current = nextActive.id;
          sendFile(nextActive.file, dataChannel, nextActive.id);
        }
        return;
      }

      // Resume logic
      if (currentActive && currentActive.status === 'resuming') {
        const metadata = currentActive.metadata;
        if (metadata) {
          const roomId = useConnectionStore.getState().roomId || '';
          dataChannel.send(JSON.stringify({
            type: 'resume-init',
            transferId: currentActive.id,
            roomId: roomId,
            fileName: metadata.fileName,
            fileSize: metadata.fileSize
          }));
        } else {
          console.warn('Metadata missing for resume. Senders must re-select file.');
        }
      }
    }
  }, [peerState, dataChannel, queue, activeTransferId]);

  const startTransfer = useCallback((files: File[]) => {
    if (files.length === 0) return;
    useTransferStore.getState().enqueueFiles(files);
  }, []);

  const cancel = useCallback((id?: string) => {
    const targetId = id || useTransferStore.getState().activeTransferId || undefined;
    cancelTransfer(targetId); // Cancels only the targeted transfer's abort flag
    useTransferStore.getState().cancelTransfer(targetId);
  }, []);

  const reset = useCallback(() => {
    useTransferStore.getState().reset();
    resetReceiver();
  }, []);

  return {
    transferStatus,
    progress,
    fileMetadata,
    direction,
    error,
    startTransfer,
    cancel,
    reset,
  };
}
