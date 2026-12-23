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
  if (!await db.transfers.update(id, { ...changes, updatedAt: Date.now() })) throw new Error('Missing transfer session');
}

export async function getPausedTransfers(): Promise<TransferSession[]> {
  return db.transfers
    .where('status')
    .equals('paused')
    .toArray();
}

export async function deleteTransferSession(id: string, expected?: TransferSession['status']): Promise<void> {
  await db.transaction('rw', db.transfers, db.chunks, async () => {
    if (expected && (await db.transfers.get(id))?.status !== expected) {
      throw new Error('Transfer state changed. Refresh history before deleting.');
    }
    await db.chunks.where('transferId').equals(id).delete();
    await db.transfers.delete(id);
  });
}

// --- Chunk Storage Helpers ---

export async function saveChunks(transferId: string, chunks: Omit<StoredChunk, 'transferId'>[]): Promise<void> {
  await db.transaction('rw', db.transfers, db.chunks, async () => {
    await db.chunks.bulkPut(chunks.map(chunk => ({ transferId, ...chunk })));
    const receivedChunks = await db.chunks.where('transferId').equals(transferId).count();
    const session = await db.transfers.get(transferId);
    if (!session) throw new Error('Missing transfer session');
    const hasLast = session.totalChunks && await db.chunks.get([transferId, session.totalChunks - 1]);
    const padding = hasLast ? session.totalChunks * session.chunkSize - session.fileSize : 0;
    await updateTransferSession(transferId, {
      receivedChunks, receivedBytes: receivedChunks * session.chunkSize - padding,
    });
  });
}

export async function getChunk(transferId: string, index: number): Promise<StoredChunk | undefined> {
  return db.chunks.get([transferId, index]);
}

export async function getReceivedIndices(transferId: string): Promise<Set<number>> {
  const keys = await db.chunks.where('transferId').equals(transferId).primaryKeys();
  return new Set(keys.map(k => (k as [string, number])[1]));
}

// --- NACK Range Calculation ---

export async function getMissingRanges(transferId: string, totalChunks: number): Promise<NackRange[]> {
  return missingRanges(await getReceivedIndices(transferId), totalChunks);
}

export function missingRanges(received: Set<number>, totalChunks: number): NackRange[] {
  const ranges: NackRange[] = [];
  let rangeStart: number | null = null;

  for (let i = 0; i < totalChunks; i++) {
    if (!received.has(i)) {
      if (rangeStart === null) rangeStart = i;
    } else {
      if (rangeStart !== null) {
        if (ranges.length >= 512) throw new Error('Too many gaps to resume');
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
  return db.transfers.where('status').anyOf(['completed', 'history']).toArray();
}
