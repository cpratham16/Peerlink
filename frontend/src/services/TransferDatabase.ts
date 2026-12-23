import Dexie, { type Table } from 'dexie';
import type { TransferSession, StoredChunk, NackRange } from '../types/transfer';

class PeerLinkDB extends Dexie {
  transfers!: Table<TransferSession, string>;
  chunks!: Table<StoredChunk, [string, number]>;

  constructor() {
    super('PeerLinkDB');
    this.version(1).stores({
      transfers: 'id, roomId, status, updatedAt',
      chunks: '[transferId+index], transferId',
    });
  }
}

export const db = new PeerLinkDB();

// --- Transfer Session Helpers ---

export async function createTransferSession(session: TransferSession): Promise<string> {
  return db.transfers.add(session);
}

export async function getTransferSession(id: string): Promise<TransferSession | undefined> {
  return db.transfers.get(id);
}

export async function updateTransferSession(id: string, changes: Partial<TransferSession>): Promise<void> {
  await db.transfers.update(id, { ...changes, updatedAt: Date.now() });
}

export async function getPausedTransfers(): Promise<TransferSession[]> {
  return db.transfers
    .where('status')
    .anyOf(['paused', 'failed', 'transferring', 'waiting'])
    .toArray();
}

export async function deleteTransferSession(id: string): Promise<void> {
  await db.transaction('rw', db.transfers, db.chunks, async () => {
    await db.chunks.where('transferId').equals(id).delete();
    await db.transfers.delete(id);
  });
}

// --- Chunk Storage Helpers ---

export async function saveChunks(transferId: string, chunks: { index: number; data: Uint8Array }[]): Promise<void> {
  await db.chunks.bulkPut(
    chunks.map(c => ({ transferId, index: c.index, data: c.data }))
  );
  const count = await db.chunks.where('transferId').equals(transferId).count();
  await db.transfers.update(transferId, { receivedChunks: count, updatedAt: Date.now() });
}

export async function getChunk(transferId: string, index: number): Promise<StoredChunk | undefined> {
  return db.chunks.get([transferId, index]);
}

export async function getAllChunks(transferId: string): Promise<StoredChunk[]> {
  return db.chunks.where('transferId').equals(transferId).sortBy('index');
}

export async function getReceivedIndices(transferId: string): Promise<Set<number>> {
  const keys = await db.chunks.where('transferId').equals(transferId).primaryKeys();
  return new Set(keys.map(k => (k as [string, number])[1]));
}

// --- NACK Range Calculation ---

export async function getMissingRanges(transferId: string, totalChunks: number): Promise<NackRange[]> {
  const received = await getReceivedIndices(transferId);
  const ranges: NackRange[] = [];
  let rangeStart: number | null = null;

  for (let i = 0; i < totalChunks; i++) {
    if (!received.has(i)) {
      if (rangeStart === null) rangeStart = i;
    } else {
      if (rangeStart !== null) {
        ranges.push({ start: rangeStart, end: i - 1 });
        rangeStart = null;
      }
    }
  }
  if (rangeStart !== null) {
    ranges.push({ start: rangeStart, end: totalChunks - 1 });
  }

  return ranges;
}

// --- Cleanup ---

export async function cleanupCompletedTransfer(transferId: string): Promise<void> {
  await db.transaction('rw', db.transfers, db.chunks, async () => {
    await db.chunks.where('transferId').equals(transferId).delete();
    await updateTransferSession(transferId, { status: 'history' });
  });
}

export async function getSessionHistory(): Promise<TransferSession[]> {
  return db.transfers.where('status').equals('history').toArray();
}
