import type { Control, FileMetadata, Receipt, StoredChunk, TransferSession } from '../types/transfer';
import { useTransferStore } from '../store/useTransferStore';
import { getChunkTier } from './ChunkingService';
import { FileCheck } from './VerificationService';
import {
  createTransferSession, deleteTransferSession, getTransferSession, getReceivedIndices,
  getMissingRanges, saveChunks, updateTransferSession, db,
} from './TransferDatabase';
import {
  check, control, HEADER, lengthAt, negotiate, parseControl, parseFrame, TIMEOUT,
  validateReceipt, windowSize,
} from './TransferProtocol';

const picker = globalThis as typeof globalThis & {
  showSaveFilePicker?(options: { suggestedName: string }): Promise<FileSystemFileHandle>;
};
const BLOB_LIMIT = 256 * 1024 * 1024;
const store = useTransferStore.getState;
type Packet = ReturnType<typeof parseFrame>;

class Intake {
  meta: FileMetadata;
  controller = new AbortController();
  pending = 0;
  received = new Set<number>();
  batch: Omit<StoredChunk, 'transferId'>[] = [];
  count = 0;
  bytes = 0;
  ownsRecord = false;
  ready = false;
  priorReceipt?: string;
  ending = false;
  timer?: ReturnType<typeof setTimeout>;

  constructor(meta: FileMetadata) {
    this.meta = meta;
  }

  async flush() {
    if (!this.batch.length) return;
    await saveChunks(this.meta.transferId, this.batch);
    this.batch = [];
  }
}

export class Receiver {
  private channel: RTCDataChannel;
  private roomId: string;
  private limit: () => number;
  private active?: Intake;
  private tail: Promise<void>;
  private closed = false;

  constructor(channel: RTCDataChannel, roomId: string, limit: () => number, previous = Promise.resolve()) {
    this.channel = channel;
    this.roomId = roomId;
    this.limit = limit;
    this.tail = previous;
  }

  receive(data: unknown) {
    if (this.closed) return;
    try {
      const packet = typeof data === 'string' ? parseControl(data, this.limit())
        : parseFrame(data as ArrayBuffer, this.limit());
      const job = this.active;
      if ('type' in packet && (packet.type === 'file-metadata' || packet.type === 'resume-init')) {
        if (job) {
          if (packet.transferId === job.meta.transferId) this.stop(job, 'failed');
          else this.notify(packet.transferId, 'error');
          return;
        }
        try {
          const next = new Intake(negotiate(packet, this.limit()));
          this.active = next;
          this.enqueue(next, () => this.begin(next));
        } catch { this.notify(packet.transferId, 'error'); }
        return;
      }
      if (!job || packet.transferId !== job.meta.transferId) return;
      if ('type' in packet && packet.type === 'cancel') return this.stop(job, 'cancelled', false);
      if ('type' in packet && packet.type === 'error') return this.stop(job, 'failed', false);
      check(job.ready && !job.ending, 'Data outside transfer window');
      if ('raw' in packet) {
        check(packet.raw.byteLength === HEADER + lengthAt(job.meta, packet.index), 'Invalid payload length');
        check(job.pending < windowSize(job.meta.chunkSize), 'Receive queue full');
        job.pending++;
        this.enqueue(job, async () => {
          await this.chunk(job, packet);
          job.pending--;
        });
      } else {
        check(packet.type === 'transfer-complete');
        validateReceipt(job.meta, packet);
        job.ending = true;
        this.enqueue(job, () => this.complete(job, packet));
      }
    } catch (error) {
      if (this.active) this.stop(this.active, 'failed', true, error);
    }
  }

  cancel(id: string) {
    if (this.active?.meta.transferId === id) this.stop(this.active, 'cancelled');
  }

  close() {
    this.closed = true;
    if (this.active) this.stop(this.active, 'paused', false);
    return this.tail;
  }

  private notify(transferId: string, type: 'cancel' | 'error') {
    try { this.send({ version: 1, transferId, type }); } catch { /* Already closed. */ }
  }

  private send(message: Control) {
    control(this.channel, this.limit(), message);
  }

  private enqueue(job: Intake, work: () => Promise<void>) {
    clearTimeout(job.timer);
    job.timer = setTimeout(() => this.stop(job, 'failed', true, new Error('Transfer timed out')), TIMEOUT);
    this.tail = this.tail.then(async () => {
      if (job.controller.signal.aborted) return;
      try { await work(); } catch (error) { this.stop(job, 'failed', true, error); }
    });
  }

  private stop(job: Intake, status: 'paused' | 'cancelled' | 'failed', notify = true, cause?: unknown) {
    if (this.active !== job) return;
    this.active = undefined;
    clearTimeout(job.timer);
    job.controller.abort();
    const id = job.meta.transferId;
    if (notify) this.notify(id, status === 'cancelled' ? 'cancel' : 'error');
    // New offers may already be in flight. Their initialization waits for cleanup.
    this.tail = this.tail.then(async () => {
      try {
        if (job.ownsRecord) {
          if (status === 'paused') {
            await job.flush();
            await updateTransferSession(id, { status });
          } else await deleteTransferSession(id);
        }
        store().finish(id, status, status === 'failed'
          ? (cause instanceof Error ? cause.message : 'Peer stopped the transfer') : undefined);
      } catch {
        store().finish(id, 'failed', 'Unable to update interrupted transfer');
      }
    });
  }

  private async begin(job: Intake) {
    const meta = job.meta;
    const { transferId: id, fileName, fileType, fileSize, totalChunks, chunkSize } = meta;
    const signal = job.controller.signal;
    const previous = await getTransferSession(id);
    signal.throwIfAborted();
    const existing = store().queue.find(item => item.id === id);
    check(!existing || (meta.type === 'resume-init' && ['paused', 'completed'].includes(existing.status)),
      'Repeated transfer ID');
    if (previous) {
      check(meta.type === 'resume-init' && previous.roomId === this.roomId && previous.direction === 'receive'
        && previous.fileName === fileName && previous.fileSize === fileSize && previous.fileType === fileType
        && previous.chunkSize === chunkSize && previous.totalChunks === totalChunks
        && (previous.status === 'paused' || (previous.status === 'completed' && previous.rootHash)),
      'Transfer already exists or cannot be resumed');
    }
    // If the channel died after commit but before the receipt arrived, the
    // sender can ask again. Never replace, re-download or discard that copy.
    if (previous?.status === 'completed') job.priorReceipt = previous.rootHash;
    if (!job.priorReceipt) store().begin(meta, 'receive');
    check(fileSize <= BLOB_LIMIT || typeof picker.showSaveFilePicker === 'function',
      'Receiving files above 256 MiB requires a browser with file system access');
    if (previous) {
      if (!job.priorReceipt) {
        await updateTransferSession(id, { status: 'transferring' });
        job.ownsRecord = true;
      }
      job.received = await getReceivedIndices(id);
      for (const index of job.received) job.bytes += lengthAt(meta, index);
      if (job.priorReceipt) check(job.received.size === totalChunks, 'Stored copy is incomplete');
      else store().progress(id, job.bytes, job.received.size);
    } else {
      await createTransferSession({
        id, fileName, fileType, fileSize, chunkSize, totalChunks, roomId: this.roomId, direction: 'receive',
        status: 'transferring', receivedChunks: 0, createdAt: Date.now(), updatedAt: Date.now(),
      });
      job.ownsRecord = true;
    }
    const missing = previous ? await getMissingRanges(id, totalChunks)
      : totalChunks ? [{ start: 0, end: totalChunks - 1 }] : [];
    signal.throwIfAborted();
    check(missing.length <= 512, 'Too many gaps to resume');
    job.ready = true;
    this.send({ type: 'ready', version: 1, transferId: id, chunkSize, missing });
  }

  private async chunk(job: Intake, { index, raw }: Packet) {
    const { transferId, chunkSize } = job.meta;
    check(!job.received.has(index), 'Duplicate chunk');
    const data = new Uint8Array(raw.slice(HEADER));
    job.batch.push({ index, data });
    job.received.add(index);
    job.bytes += data.byteLength;
    if (++job.count % windowSize(chunkSize) === 0) {
      await job.flush();
      job.controller.signal.throwIfAborted();
      this.send({ version: 1, type: 'stored', transferId, count: job.count });
    }
    store().progress(transferId, job.bytes, job.received.size);
  }

  private async complete(job: Intake, receipt: Receipt) {
    const { transferId: id, totalChunks, fileSize, fileName, fileType } = job.meta;
    const signal = job.controller.signal;
    check(job.received.size === totalChunks && job.bytes === fileSize, 'Incomplete file');
    if (job.priorReceipt) {
      check(job.priorReceipt === receipt.rootHash, 'Previous confirmation differs');
      this.acknowledge(job, job.priorReceipt);
      return;
    }
    store().completing(id);
    await job.flush();
    const integrity = new FileCheck(getChunkTier(fileSize));
    const parts: BlobPart[] = [];
    const autoDownload = fileSize < 100 * 1024 * 1024;
    for await (const bytes of storedBytes(job.meta, signal)) {
      await integrity.add(bytes.buffer);
      if (autoDownload) parts.push(bytes);
    }
    signal.throwIfAborted();
    const rootHash = await integrity.finish();
    signal.throwIfAborted();
    check(rootHash === receipt.rootHash, 'Checksum mismatch');
    await updateTransferSession(id, { status: 'completed', rootHash });
    signal.throwIfAborted();
    if (autoDownload) download(new Blob(parts, { type: fileType }), fileName);
    this.acknowledge(job, rootHash);
    store().finish(id, 'completed');
  }

  private acknowledge(job: Intake, rootHash: string) {
    const { transferId: id, fileSize, totalChunks } = job.meta;
    this.send({ type: 'ack', version: 1, transferId: id, fileSize, totalChunks, rootHash });
    clearTimeout(job.timer);
    this.active = undefined;
  }
}

// Read back committed bytes by logical index, with at most one window per query.
async function* storedBytes(meta: FileMetadata, signal?: AbortSignal) {
  const width = windowSize(meta.chunkSize);
  for (let i = 0; i < meta.totalChunks; i += width) {
    signal?.throwIfAborted();
    const keys: [string, number][] = Array.from({ length: Math.min(width, meta.totalChunks - i) },
      (_, j) => [meta.transferId, i + j]);
    const records = await db.chunks.bulkGet(keys);
    for (const [j, record] of records.entries()) {
      signal?.throwIfAborted();
      check(record && record.data.byteLength === lengthAt(meta, i + j), 'Missing or truncated stored chunk');
      yield record.data;
    }
  }
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function saveFile(session: TransferSession) {
  const meta: FileMetadata = { ...session, transferId: session.id, type: 'file-metadata', version: 1 };
  if (picker.showSaveFilePicker) {
    const handle = await picker.showSaveFilePicker({ suggestedName: meta.fileName });
    const stream = await handle.createWritable();
    try {
      for await (const bytes of storedBytes(meta)) await stream.write(bytes);
      await stream.close();
    } catch (error) {
      await stream.abort();
      throw error;
    }
  } else {
    check(meta.fileSize <= BLOB_LIMIT, 'Use a browser with file system access for files over 256 MiB');
    const parts: BlobPart[] = [];
    for await (const bytes of storedBytes(meta)) parts.push(bytes);
    download(new Blob(parts, { type: meta.fileType }), meta.fileName);
  }
}
