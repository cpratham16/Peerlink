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
  const current = queue.find(item => item.id === id);
  const transferStatus = current?.status ?? 'idle';
  const waiting = queue.find(item => item.status === 'waiting');
  const ready = !!(current?.status === 'paused' ? current.file && !current.error : waiting?.file);

  useEffect(() => {
    if (transfer instanceof Sender) void transfer.pump();
  }, [transfer, id, transferStatus, ready, waiting?.id]);

  return { startTransfer, transferStatus };
}
