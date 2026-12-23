import type { FileMetadata, TransferItem, TransferSession } from '../types/transfer';
import { item, initialProgress } from '../store/useTransferStore';
import { formatBytes } from '../utils/formatters';
import { db, getReceivedIndices, updateTransferSession } from './TransferDatabase';
import { lengthAt } from './TransferProtocol';

const busy = new Set<string>();

// Hold ownership until the last asynchronous write or save settles. Browser
// locks also cover other tabs and are released automatically on navigation.
export async function acquireTransfer(id: string): Promise<() => void> {
  const message = 'This copy is in use. Try again when the transfer or save finishes.';
  if (!globalThis.navigator?.locks) {
    if (busy.has(id)) throw new Error(message);
    busy.add(id);
    return () => busy.delete(id);
  }
  return new Promise((resolve, reject) => {
    navigator.locks.request('peerlink:' + id, { ifAvailable: true }, lock => {
      if (!lock) throw new Error(message);
      return new Promise<void>(release => resolve(release));
    }).catch(reject);
  });
}

export async function capacity() {
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (estimate?.quota !== undefined && estimate.usage !== undefined) {
      return Math.max(0, estimate.quota - estimate.usage);
    }
  } catch { /* Writes still report quota errors when estimates are unavailable. */ }
}

export async function checkCapacity(remaining: number) {
  if (!remaining) return;
  const available = await capacity();
  if (available !== undefined && available < remaining) {
    throw new DOMException('This file needs ' + formatBytes(remaining) + ' more browser storage. '
      + formatBytes(available) + ' available. Delete stored copies, then retry from the sender.', 'QuotaExceededError');
  }
}

export function isQuotaError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const error = cause as { name?: string; failures?: unknown[]; inner?: unknown };
  return error.name === 'QuotaExceededError' || !!error.failures?.some(isQuotaError)
    || (error.inner !== cause && isQuotaError(error.inner));
}

export function metadataFor(session: TransferSession): FileMetadata {
  return {
    type: 'file-metadata', transferId: session.id, version: 1, fileName: session.fileName,
    fileSize: session.fileSize, fileType: session.fileType, chunkSize: session.chunkSize,
    totalChunks: session.totalChunks, fingerprint: session.fingerprint ?? '',
  };
}

// Run only after the server admits this receiver. A hard reload can leave
// 'transferring' behind, so the stored primary keys are the source of truth.
export async function recoverRoom(roomId: string) {
  const sessions = await db.transfers.where('roomId').equals(roomId).sortBy('createdAt');
  const entries: TransferItem[] = [];
  for (const session of sessions) {
    if (session.direction !== 'receive' || !['paused', 'transferring', 'completed'].includes(session.status)) continue;
    const meta = metadataFor(session);
    const completed = session.status === 'completed';
    let count = meta.totalChunks;
    let bytes = meta.fileSize;
    if (!completed) {
      const release = await acquireTransfer(session.id);
      try {
        const indices = await getReceivedIndices(session.id);
        bytes = 0;
        for (const index of indices) bytes += lengthAt(meta, index);
        count = indices.size;
        try {
          await updateTransferSession(session.id, { status: 'paused', receivedChunks: count, receivedBytes: bytes });
        } catch (error) {
          // A full origin can reject even a status write. Keep the bytes available for retry.
          if (!isQuotaError(error)) throw error;
        }
      } finally { release(); }
    }
    entries.push({
      ...item(session.id, null), metadata: meta, committedBytes: bytes,
      status: completed ? 'completed' : 'paused', verificationStatus: completed ? 'verified' : null,
      progress: {
        ...initialProgress, totalBytes: meta.fileSize, totalChunks: meta.totalChunks,
        bytesTransferred: bytes, chunksTransferred: count,
        percentage: completed ? 100 : meta.fileSize ? Math.floor(100 * bytes / meta.fileSize) : 0,
      },
    });
  }
  return entries;
}
