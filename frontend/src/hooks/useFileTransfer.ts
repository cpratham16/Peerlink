import { useEffect } from 'react';
import { useConnectionStore } from '../store/useConnectionStore';
import { useTransferStore } from '../store/useTransferStore';
import { Sender } from '../services/TransferService';

export function cancelTransfer(id: string) {
  const state = useTransferStore.getState();
  const item = state.queue.find(entry => entry.id === id);
  if (item?.status === 'waiting' || item?.status === 'paused') state.finish(id, 'cancelled');
  else useConnectionStore.getState().transfer?.cancel(id);
}

export function useFileTransfer() {
  const transfer = useConnectionStore(s => s.transfer);
  const queue = useTransferStore(s => s.queue);
  const id = useTransferStore(s => s.activeTransferId);
  const startTransfer = useTransferStore(s => s.enqueueFiles);
  const transferStatus = queue.find(item => item.id === id)?.status ?? 'idle';
  const waiting = queue.some(item => item.status === 'waiting');

  useEffect(() => {
    if (transfer instanceof Sender) void transfer.pump();
  }, [transfer, id, transferStatus, waiting]);

  return { startTransfer, transferStatus };
}
