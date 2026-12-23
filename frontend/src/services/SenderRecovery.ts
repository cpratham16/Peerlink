import { createSHA256 } from 'hash-wasm';
import { item, terminal, useTransferStore } from '../store/useTransferStore';
import type { FileIdentity, FileMetadata, TransferItem } from '../types/transfer';
import type { RoomAccess } from '../types/signaling';
import { validateMetadata } from './TransferProtocol';

const KEY = 'peerlink:sender:v1';
interface Pending {
  id: string;
  source: FileIdentity;
  metadata: FileMetadata | null;
  started: boolean;
}

interface Snapshot {
  access: RoomAccess;
  pending: Pending[];
}

// Hash bounded slices, independent of browser timestamps or negotiated chunk size.
export async function identify(file: File): Promise<FileIdentity> {
  const hash = await createSHA256();
  hash.init();
  const step = 4 * 1024 ** 2;
  for (let start = 0; start < file.size; start += step) {
    hash.update(new Uint8Array(await file.slice(start, start + step).arrayBuffer()));
  }
  return { fileName: file.name, fileSize: file.size, fileType: file.type, fingerprint: hash.digest() };
}

export async function reselectFile(entry: TransferItem, file: File) {
  const original = entry.source;
  if (!original || original.fileName !== file.name || original.fileSize !== file.size
    || (await identify(file)).fingerprint !== original.fingerprint) {
    throw new Error('This file differs from the original. Choose the original file to continue.');
  }
  useTransferStore.getState().reselect(entry.id, file);
}

export function forgetSender() {
  try { sessionStorage.removeItem(KEY); } catch { /* Storage may be disabled. */ }
}

export function restoreSender(): RoomAccess | undefined {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return;
    const { access, pending }: Snapshot = JSON.parse(raw);
    if (access.role !== 'sender' || !access.roomId || !access.token || !Array.isArray(pending)) throw new Error();
    const queue = pending.map(({ id, source, metadata, started }): TransferItem => {
      if (!id || !source.fingerprint || !/^[a-f0-9]{64}$/.test(source.fingerprint)) throw new Error();
      if (metadata) {
        validateMetadata(metadata);
        if (metadata.transferId !== id || metadata.fingerprint !== source.fingerprint) throw new Error();
      }
      return { ...item(id, null), direction: 'send', status: started ? 'paused' : 'waiting', source, metadata };
    });
    useTransferStore.getState().restore(queue);
    return access;
  } catch {
    forgetSender();
  }
}

// Never store File objects, bytes or owner credentials in the shared receiver database.
export function rememberSender(access: RoomAccess, unavailable: () => void) {
  function write(queue: TransferItem[]) {
    const pending: Pending[] = [];
    for (const entry of queue) {
      if (entry.direction !== 'send' || !entry.source || terminal(entry.status)) continue;
      pending.push({
        id: entry.id, source: entry.source, metadata: entry.metadata, started: entry.status !== 'waiting',
      });
    }
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ access, pending }));
    } catch {
      forgetSender();
      unavailable();
    }
  }
  write(useTransferStore.getState().queue);
  return useTransferStore.subscribe(({ queue }, previous) => {
    if (queue.length !== previous.queue.length || queue.some((entry, i) =>
      entry.status !== previous.queue[i]?.status || entry.metadata !== previous.queue[i]?.metadata)) write(queue);
  });
}
