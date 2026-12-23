import { getChunkSize, getTotalChunks, getChunkTier, isFirefox } from './ChunkingService';
import { getVerificationMode, computeCRC32, computeSHA256, buildMerkleTree } from './VerificationService';
import { useTransferStore } from '../store/useTransferStore';
import type { FileMetadata, TransferComplete, NackRange } from '../types/transfer';

const HIGH_WATERMARK = 1 * 1024 * 1024; // 1MB — pause sending above this

// Per-transfer abort flags — keyed by transferId so cancelling one file
// doesn't stomp an in-progress transfer for a different queued file.
const abortFlags = new Map<string, boolean>();

export function cancelTransfer(transferId?: string): void {
  if (transferId) {
    abortFlags.set(transferId, true);
  } else {
    // Cancel all in-flight transfers
    abortFlags.forEach((_, id) => abortFlags.set(id, true));
  }
}

export async function sendFile(file: File, dataChannel: RTCDataChannel, transferId?: string): Promise<void> {
  // Resolve the transferId for this send — use provided one or fall back to the active one
  const resolvedId = transferId || useTransferStore.getState().activeTransferId;
  if (!resolvedId) {
    console.error('[TransferService] sendFile called with no active transferId');
    return;
  }
  abortFlags.set(resolvedId, false);

  const chunkSize = getChunkSize(file.size);
  const totalChunks = getTotalChunks(file.size);
  const store = useTransferStore.getState();

  // Build metadata — include browser info so receiver can handle SCTP limits
  const metadata: FileMetadata = {
    type: 'file-metadata',
    transferId: resolvedId,
    fileName: file.name,
    fileSize: file.size,
    fileType: file.type || 'application/octet-stream',
    chunkSize,
    totalChunks,
    senderIsFirefox: isFirefox(),
  };

  // Update store — transfer starting (pin to resolvedId so queue race is impossible)
  store.startSending(file, metadata);

  try {
    // Phase Phase A: Send file metadata as JSON string
    dataChannel.send(JSON.stringify(metadata));

    const tier = getChunkTier(file.size);
    const mode = getVerificationMode(tier);
    const chunkHashes: string[] = [];

    // Phase B: Send binary chunks with backpressure
    let offset = 0;
    let chunkIndex = 0;

    while (offset < file.size) {
      // Check per-transfer abort flag
      if (abortFlags.get(resolvedId)) {
        abortFlags.delete(resolvedId);
        useTransferStore.getState().cancelTransfer(resolvedId);
        return;
      }

      // Check DataChannel is still open
      if (dataChannel.readyState !== 'open') {
        useTransferStore.getState().failTransfer('DataChannel closed during transfer');
        return;
      }

      // Backpressure gate — pause if buffer is full
      if (dataChannel.bufferedAmount > HIGH_WATERMARK) {
        await waitForBufferDrain(dataChannel);
      }

      // Read chunk from file using File.slice() — never loads full file into memory
      const end = Math.min(offset + chunkSize, file.size);
      const blob = file.slice(offset, end);
      const chunk = await blob.arrayBuffer();

      if (mode === 'crc32-per-chunk') {
        chunkHashes.push(await computeCRC32(chunk));
      } else if (mode === 'merkle-sha256') {
        chunkHashes.push(await computeSHA256(chunk));
      }

      // Send binary chunk
      dataChannel.send(chunk);

      offset = end;
      chunkIndex++;

      // Update progress in store (throttled internally by store)
      useTransferStore.getState().updateProgress(offset, chunkIndex);
    }

    // Phase C: Send transfer-complete signal
    let rootHash: string | undefined = undefined;
    let finalChunkHashes: string[] | undefined = undefined;

    if (mode === 'merkle-sha256' && chunkHashes.length > 0) {
      const tree = await buildMerkleTree(chunkHashes);
      rootHash = tree.getRoot().toString('hex');
    } else if (mode === 'crc32-per-chunk' && chunkHashes.length > 0) {
      finalChunkHashes = chunkHashes;
    } else if (mode === 'full-file') {
      rootHash = await computeSHA256(await file.arrayBuffer());
    }

    const completeMsg: TransferComplete = {
      type: 'transfer-complete',
      fileName: file.name,
      totalChunks,
      fileSize: file.size,
      rootHash,
      chunkHashes: finalChunkHashes,
    };
    dataChannel.send(JSON.stringify(completeMsg));

    // Mark transfer complete
    abortFlags.delete(resolvedId);
    useTransferStore.getState().completeTransfer();

  } catch (err) {
    abortFlags.delete(resolvedId);
    useTransferStore.getState().failTransfer(err instanceof Error ? err.message : 'Transfer failed');
  }
}

function waitForBufferDrain(dc: RTCDataChannel): Promise<void> {
  return new Promise<void>((resolve) => {
    const onLow = () => {
      dc.removeEventListener('bufferedamountlow', onLow);
      resolve();
    };
    dc.addEventListener('bufferedamountlow', onLow);

    // Safety timeout — don't wait forever if channel dies
    setTimeout(() => {
      dc.removeEventListener('bufferedamountlow', onLow);
      resolve();
    }, 30000);
  });
}

export async function resumeSendFile(
  file: File,
  dataChannel: RTCDataChannel,
  missingRanges: NackRange[],
  _transferId: string,
): Promise<void> {
  abortFlags.set(_transferId, false);

  const chunkSize = getChunkSize(file.size);
  const totalChunks = getTotalChunks(file.size);

  const tier = getChunkTier(file.size);
  const mode = getVerificationMode(tier);
  const chunkHashMap: Map<number, string> = new Map();

  let sentChunks = 0;

  try {
    for (const range of missingRanges) {
      for (let i = range.start; i <= range.end; i++) {
        if (abortFlags.get(_transferId)) {
          abortFlags.delete(_transferId);
          useTransferStore.getState().cancelTransfer(_transferId);
          return;
        }

        if (dataChannel.readyState !== 'open') {
          useTransferStore.getState().failTransfer('DataChannel closed during resume');
          return;
        }

        if (dataChannel.bufferedAmount > HIGH_WATERMARK) {
          await waitForBufferDrain(dataChannel);
        }

        const offset = i * chunkSize;
        const end = Math.min(offset + chunkSize, file.size);
        const blob = file.slice(offset, end);
        const chunk = await blob.arrayBuffer();

        // Hash the chunk for verification
        if (mode === 'crc32-per-chunk') {
          chunkHashMap.set(i, await computeCRC32(chunk));
        } else if (mode === 'merkle-sha256') {
          chunkHashMap.set(i, await computeSHA256(chunk));
        }

        dataChannel.send(chunk);
        sentChunks++;

        // Update progress (approximate based on resume chunk count)
        const bytesNow = sentChunks * chunkSize;
        useTransferStore.getState().updateProgress(
          bytesNow > file.size ? file.size : bytesNow,
          sentChunks
        );
      }
    }

    // Send transfer-complete with full file hashes
    let rootHash: string | undefined = undefined;
    let finalChunkHashes: string[] | undefined = undefined;

    if (mode === 'full-file') {
      rootHash = await computeSHA256(await file.arrayBuffer());
    } else if (mode === 'merkle-sha256') {
      // Recompute all chunk hashes for Merkle tree (including already-sent ones)
      const allHashes: string[] = [];
      for (let i = 0; i < totalChunks; i++) {
        if (chunkHashMap.has(i)) {
          allHashes.push(chunkHashMap.get(i)!);
        } else {
          const off = i * chunkSize;
          const e = Math.min(off + chunkSize, file.size);
          const bl = file.slice(off, e);
          const buf = await bl.arrayBuffer();
          allHashes.push(await computeSHA256(buf));
        }
      }
      const tree = await buildMerkleTree(allHashes);
      rootHash = tree.getRoot().toString('hex');
    } else if (mode === 'crc32-per-chunk') {
      const allHashes: string[] = [];
      for (let i = 0; i < totalChunks; i++) {
        if (chunkHashMap.has(i)) {
          allHashes.push(chunkHashMap.get(i)!);
        } else {
          const off = i * chunkSize;
          const e = Math.min(off + chunkSize, file.size);
          const bl = file.slice(off, e);
          const buf = await bl.arrayBuffer();
          allHashes.push(await computeCRC32(buf));
        }
      }
      finalChunkHashes = allHashes;
    }

    const completeMsg: TransferComplete = {
      type: 'transfer-complete',
      fileName: file.name,
      totalChunks,
      fileSize: file.size,
      rootHash,
      chunkHashes: finalChunkHashes,
    };
    dataChannel.send(JSON.stringify(completeMsg));

    useTransferStore.getState().completeTransfer();

  } catch (err) {
    useTransferStore.getState().failTransfer(err instanceof Error ? err.message : 'Resume transfer failed');
  }
}

