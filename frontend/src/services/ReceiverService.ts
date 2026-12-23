import { useTransferStore } from '../store/useTransferStore';
import { useConnectionStore } from '../store/useConnectionStore';
import type { FileMetadata, TransferMessage, TransferComplete, TransferSession, NackRange } from '../types/transfer';
import { getChunkTier } from './ChunkingService';
import { getVerificationMode, computeCRC32, computeSHA256, buildMerkleTree } from './VerificationService';
import type { VerificationMode } from './VerificationService';
import {
  createTransferSession,
  saveChunks,
  updateTransferSession,
  getMissingRanges,
  cleanupCompletedTransfer,
  getChunk,
  getReceivedIndices,
  db,
} from './TransferDatabase';

// Internal state for the current receive session
// chunks[] is ONLY populated for tiny/medium files (<100MB) — large/huge assemble from IndexedDB
let chunks: Uint8Array[] = [];
let metadata: FileMetadata | null = null;
let bytesReceived = 0;

// IndexedDB persistence state
let currentTransferId: string | null = null;
let chunkBuffer: { index: number; data: Uint8Array }[] = [];
let bufferBytes = 0;
const FLUSH_THRESHOLD = 5 * 1024 * 1024; // 5MB
let chunkIndex = 0;

// F-3: Track chunk indices that failed to persist to IndexedDB.
// These MUST be included in NACK reports so they get re-requested on resume,
// even though the receiver "saw" them — they were never durably stored.
const flushFailedIndices: Set<number> = new Set();

export async function resetReceiver(): Promise<void> {
  if (currentTransferId && chunkBuffer.length > 0) {
    await flushBuffer();
  }
  chunks = [];
  metadata = null;
  bytesReceived = 0;
  currentTransferId = null;
  chunkBuffer = [];
  bufferBytes = 0;
  chunkIndex = 0;
  flushFailedIndices.clear();
}

export async function onDataChannelMessage(event: MessageEvent): Promise<void> {
  try {
    if (typeof event.data === 'string') {
      await handleControlMessage(event.data);
    } else if (event.data instanceof ArrayBuffer) {
      // F-3: now awaited so flush failures are tracked before the next chunk arrives
      await handleBinaryChunk(event.data);
    }
  } catch (err: any) {
    useTransferStore.getState().failTransfer(err.message || 'Receive error');
  }
}

async function handleControlMessage(data: string): Promise<void> {
  const msg = JSON.parse(data) as TransferMessage;

  if (msg.type === 'file-metadata') {
    await resetReceiver();

    metadata = msg;
    chunks = [];
    bytesReceived = 0;
    chunkIndex = 0;
    chunkBuffer = [];
    bufferBytes = 0;
    flushFailedIndices.clear();

    currentTransferId = msg.transferId || crypto.randomUUID();

    const session: TransferSession = {
      id: currentTransferId,
      roomId: useConnectionStore.getState().roomId || '',
      fileName: msg.fileName,
      fileSize: msg.fileSize,
      fileType: msg.fileType,
      chunkSize: msg.chunkSize,
      totalChunks: msg.totalChunks,
      receivedChunks: 0,
      status: 'transferring',
      direction: 'receive',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await createTransferSession(session);

    useTransferStore.getState().startReceiving(metadata);

  } else if (msg.type === 'transfer-complete') {
    await flushBuffer();
    await assembleAndDownload(msg as TransferComplete);

  } else if (msg.type === 'resume-init') {
    currentTransferId = msg.transferId;

    const session = await db.transfers.get(msg.transferId);
    const totalChunks = session?.totalChunks ?? Math.ceil(msg.fileSize / (session?.chunkSize ?? 1024 * 1024));

    // F-3: Use getFullMissingRanges so flush-failed indices are included in the NACK
    const missingRanges = await getFullMissingRanges(msg.transferId, totalChunks);

    const store = useTransferStore.getState();
    const dc = useConnectionStore.getState().dataChannel;

    if (dc && dc.readyState === 'open') {
      const nackMsg: TransferMessage = {
        type: 'nack-report',
        transferId: msg.transferId,
        roomId: msg.roomId,
        missingRanges,
        totalChunks,
      };
      dc.send(JSON.stringify(nackMsg));
      store.resumeTransfer(msg.transferId);

      if (session) {
        metadata = {
          type: 'file-metadata',
          fileName: session.fileName,
          fileSize: session.fileSize,
          fileType: session.fileType,
          chunkSize: session.chunkSize,
          totalChunks: session.totalChunks,
          transferId: session.id,
        };
      }
    }

  } else if (msg.type === 'resume-ready') {
    useTransferStore.getState().resumeTransfer(msg.transferId);
  }
}

// F-3: Made async — awaits each IndexedDB flush so failures are caught before continuing.
// For tiny/medium tiers, chunks are also stored in the in-memory array for fast assembly.
// For large/huge tiers, chunks are written to IndexedDB ONLY (avoids OOM for big files).
async function handleBinaryChunk(data: ArrayBuffer): Promise<void> {
  if (!metadata) {
    console.warn('Received binary data before file-metadata');
    return;
  }

  const chunk = new Uint8Array(data);
  const tier = getChunkTier(metadata.fileSize);

  // Only keep in-memory for tiny/medium (<100MB) — large/huge assembled from IndexedDB (F-2)
  if (tier === 'tiny' || tier === 'medium') {
    chunks.push(chunk);
  }

  bytesReceived += data.byteLength;
  chunkBuffer.push({ index: chunkIndex, data: chunk });
  bufferBytes += data.byteLength;
  chunkIndex++;

  // F-3: Await flush so errors are surfaced before we clear the buffer
  if (bufferBytes >= FLUSH_THRESHOLD) {
    await flushBuffer();
  }

  useTransferStore.getState().updateProgress(bytesReceived, chunkIndex);
}

// F-3: Now tracks failed indices instead of silently swallowing errors.
async function flushBuffer(): Promise<void> {
  if (!currentTransferId || chunkBuffer.length === 0) return;

  const toFlush = [...chunkBuffer];
  chunkBuffer = [];
  bufferBytes = 0;

  try {
    await saveChunks(currentTransferId, toFlush);
  } catch (err: any) {
    if (err?.name === 'QuotaExceededError') {
      // Storage full — track which indices failed so NACK correctly requests them on resume
      toFlush.forEach(c => flushFailedIndices.add(c.index));
      console.warn(
        `[ReceiverService] IndexedDB quota exceeded — ${toFlush.length} chunks not persisted.`,
        `These will be re-requested via NACK on resume. Total pending: ${flushFailedIndices.size}`
      );
    } else {
      // Unknown error — also track as failed to be safe
      toFlush.forEach(c => flushFailedIndices.add(c.index));
      console.error('[ReceiverService] Failed to flush chunks to IndexedDB:', err);
    }
  }
}

// F-3: NACK helper that subtracts flush-failed indices from the "received" set
// before computing missing ranges, ensuring they are re-requested on resume.
async function getFullMissingRanges(transferId: string, totalChunks: number): Promise<NackRange[]> {
  if (flushFailedIndices.size === 0) {
    return getMissingRanges(transferId, totalChunks);
  }

  // Remove flush-failed indices from the DB-confirmed received set
  const received = await getReceivedIndices(transferId);
  flushFailedIndices.forEach(i => received.delete(i));

  return computeMissingRangesFromSet(received, totalChunks);
}

function computeMissingRangesFromSet(received: Set<number>, totalChunks: number): NackRange[] {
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

// --- Assembly Dispatcher ---

async function assembleAndDownload(completeMsg: TransferComplete): Promise<void> {
  if (!metadata) {
    useTransferStore.getState().failTransfer('No file metadata for assembly');
    return;
  }

  try {
    useTransferStore.getState().setVerificationStatus('verifying');

    const tier = getChunkTier(completeMsg.fileSize);
    const mode = getVerificationMode(tier);

    // F-2: Route by tier — large/huge stream from IndexedDB to avoid OOM
    if ((tier === 'large' || tier === 'huge') && currentTransferId) {
      await streamAssembly(currentTransferId, metadata, completeMsg, mode);
    } else {
      await inMemoryAssembly(metadata, completeMsg, mode);
    }
  } catch (err: any) {
    useTransferStore.getState().failTransfer(err.message || 'File assembly failed');
  }
}

// --- In-Memory Assembly (tiny / medium — <100MB) ---

async function inMemoryAssembly(
  meta: FileMetadata,
  completeMsg: TransferComplete,
  mode: VerificationMode
): Promise<void> {
  // F-1: Default is unverified — requires explicit hash match to become 'verified'
  let isValid = false;
  let verificationStatus: 'verified' | 'unverified' | 'mismatch' = 'unverified';

  if (mode === 'full-file' && completeMsg.rootHash) {
    const merged = new Uint8Array(completeMsg.fileSize);
    let ptr = 0;
    for (const c of chunks) { merged.set(c, ptr); ptr += c.byteLength; }
    const hash = await computeSHA256(merged.buffer);
    isValid = (hash === completeMsg.rootHash);
    verificationStatus = isValid ? 'verified' : 'mismatch';

  } else if (mode === 'crc32-per-chunk' && completeMsg.chunkHashes) {
    isValid = true;
    for (let i = 0; i < chunks.length; i++) {
      const h = await computeCRC32(chunks[i].buffer);
      if (h !== completeMsg.chunkHashes[i]) { isValid = false; break; }
    }
    verificationStatus = isValid ? 'verified' : 'mismatch';

  } else {
    // F-1: No hashes provided by sender — allow download but be honest about it
    isValid = true;
    verificationStatus = 'unverified';
  }

  if (!isValid) {
    useTransferStore.getState().setVerificationStatus('mismatch');
    useTransferStore.getState().failTransfer('Checksum mismatch: File integrity compromised');
    return;
  }

  useTransferStore.getState().setVerificationStatus(verificationStatus);

  const blob = new Blob(chunks, { type: meta.fileType || 'application/octet-stream' });
  triggerBlobDownload(blob, meta.fileName);

  if (currentTransferId) {
    await cleanupCompletedTransfer(currentTransferId);
    currentTransferId = null;
  }
  chunks = [];
  bytesReceived = 0;
  useTransferStore.getState().completeTransfer();
}

// --- Streaming Assembly (large / huge — ≥100MB) ---
// Reads chunk-by-chunk from IndexedDB — O(chunkSize) memory, not O(fileSize).

async function streamAssembly(
  transferId: string,
  meta: FileMetadata,
  completeMsg: TransferComplete,
  mode: VerificationMode
): Promise<void> {
  // F-1: Verify by streaming chunks from DB — no full in-memory load needed
  let isValid = false;
  let verificationStatus: 'verified' | 'unverified' | 'mismatch' = 'unverified';

  if (mode === 'merkle-sha256' && completeMsg.rootHash) {
    const localHashes: string[] = [];
    for (let i = 0; i < meta.totalChunks; i++) {
      const record = await getChunk(transferId, i);
      if (!record) throw new Error(`Missing chunk ${i} during verification`);
      localHashes.push(await computeSHA256(record.data.buffer as ArrayBuffer));
    }
    const tree = await buildMerkleTree(localHashes);
    isValid = (tree.getRoot().toString('hex') === completeMsg.rootHash);
    verificationStatus = isValid ? 'verified' : 'mismatch';

  } else {
    // F-1: No hash provided for large file — honest unverified state
    isValid = true;
    verificationStatus = 'unverified';
  }

  if (!isValid) {
    useTransferStore.getState().setVerificationStatus('mismatch');
    useTransferStore.getState().failTransfer('Checksum mismatch: File integrity compromised');
    return;
  }

  useTransferStore.getState().setVerificationStatus(verificationStatus);

  // F-2: Stream to disk chunk-by-chunk
  if ('showSaveFilePicker' in window) {
    // Chrome 86+ / Firefox 116+: native file picker → write directly to disk
    await streamToFilesystem(transferId, meta.fileName, meta.totalChunks);
  } else {
    // Fallback: collect from IndexedDB into Blob (memory-bounded by available RAM)
    await streamToBlob(transferId, meta.fileName, meta.fileType, meta.totalChunks);
  }

  await cleanupCompletedTransfer(transferId);
  currentTransferId = null;
  chunks = [];
  bytesReceived = 0;
  useTransferStore.getState().completeTransfer();
}

// F-2: O(chunkSize) memory — each chunk is written to disk then released
async function streamToFilesystem(
  transferId: string,
  fileName: string,
  totalChunks: number
): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fileHandle = await (window as any).showSaveFilePicker({ suggestedName: fileName });
  const writable = await fileHandle.createWritable();
  try {
    for (let i = 0; i < totalChunks; i++) {
      const record = await getChunk(transferId, i);
      if (!record) throw new Error(`Missing chunk ${i} during streaming assembly`);
      await writable.write(record.data);
    }
    await writable.close();
  } catch (err) {
    await writable.abort();
    throw err;
  }
}

// F-2: Fallback for browsers without File System Access API
// Still materialises a Blob — unavoidable without native stream-to-download support
async function streamToBlob(
  transferId: string,
  fileName: string,
  fileType: string,
  totalChunks: number
): Promise<void> {
  const blobParts: Uint8Array[] = [];
  for (let i = 0; i < totalChunks; i++) {
    const record = await getChunk(transferId, i);
    if (!record) throw new Error(`Missing chunk ${i} during blob assembly`);
    blobParts.push(record.data);
  }
  const blob = new Blob(blobParts, { type: fileType || 'application/octet-stream' });
  triggerBlobDownload(blob, fileName);
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 100);
}

// --- Resume Support ---

export async function pauseCurrentTransfer(): Promise<void> {
  await flushBuffer();
  if (currentTransferId) {
    await updateTransferSession(currentTransferId, { status: 'paused' });
    useTransferStore.getState().pauseTransfer();
  }
}

export async function generateNackList(transferId: string, totalChunks: number): Promise<NackRange[]> {
  return getFullMissingRanges(transferId, totalChunks);
}

export function getCurrentTransferId(): string | null {
  return currentTransferId;
}

export function getReceiverState() {
  return {
    hasMetadata: metadata !== null,
    bytesReceived,
    // For large/huge files chunks[] is empty — use chunkIndex for count
    chunksReceived: chunkIndex,
    totalChunks: metadata?.totalChunks ?? 0,
  };
}
