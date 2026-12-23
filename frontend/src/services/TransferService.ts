import { useTransferStore } from '../store/useTransferStore';
import type { Control, FileMetadata, TransferItem } from '../types/transfer';
import { recordDelivery } from './TransferDatabase';
import { getChunkTier } from './ChunkingService';
import { FileCheck } from './VerificationService';
import {
  check, control, frame, lengthAt, parseControl, payloadSize, TIMEOUT,
  validateMetadata, validateReady, validateReceipt, windowSize,
} from './TransferProtocol';

const store = useTransferStore.getState;

export function waitForDrain(channel: RTCDataChannel, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Send buffer timed out')), TIMEOUT);
    function finish(error?: Error) {
      clearTimeout(timer);
      channel.removeEventListener('bufferedamountlow', inspect);
      channel.removeEventListener('close', inspect);
      signal.removeEventListener('abort', inspect);
      if (error) reject(error);
      else resolve();
    }
    function inspect() {
      if (signal.aborted) finish(signal.reason);
      else if (channel.readyState !== 'open') finish(new Error('Channel closed'));
      else if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) finish();
    }
    channel.addEventListener('bufferedamountlow', inspect);
    channel.addEventListener('close', inspect);
    signal.addEventListener('abort', inspect);
    inspect();
  });
}

export class Sender {
  private channel: RTCDataChannel;
  private limit: () => number;
  private job?: {
    id: string;
    requestId?: string;
    controller: AbortController;
    pauseMessage?: string;
    outcome?: 'paused' | 'cancelled' | 'failed';
    reply?: (message: Control) => void;
  };

  constructor(channel: RTCDataChannel, limit: () => number) {
    this.channel = channel;
    this.limit = limit;
  }

  receive(data: unknown) {
    const job = this.job;
    if (!job || job.controller.signal.aborted) return;
    try {
      check(typeof data === 'string');
      const msg = parseControl(data, this.limit());
      if (msg.transferId !== job.id) return;
      if (msg.type === 'ready' && msg.requestId !== job.requestId) return;
      if (msg.type === 'storage-full') return this.stop('paused', 'Receiver storage is full. Free space on the receiving device, then retry.');
      if (msg.type === 'cancel') return this.stop('cancelled');
      if (msg.type === 'error') return this.stop('failed');
      check(job.reply, 'Unexpected receiver response');
      job.reply(msg);
    } catch (error) {
      job.controller.abort(error);
    }
  }

  cancel(id: string) {
    if (this.job?.id === id) {
      this.stop('cancelled');
      this.notify(id, 'cancel');
    }
  }

  close() {
    this.stop('paused');
  }

  private stop(outcome: 'paused' | 'cancelled' | 'failed', reason?: string) {
    if (!this.job || this.job.controller.signal.aborted) return;
    this.job.outcome = outcome;
    this.job.pauseMessage = reason;
    this.job.controller.abort(new Error(reason ?? (outcome === 'failed' ? 'Receiver could not verify or store the file' : outcome)));
  }

  private notify(transferId: string, type: 'error' | 'cancel') {
    try {
      control(this.channel, this.limit(), { version: 1, transferId, type });
    } catch { /* The channel may already be closed. */ }
  }

  // Register the waiter first, including for the last frame of each write window.
  private exchange(send: () => void) {
    const job = this.job!;
    const signal = job.controller.signal;
    return new Promise<Control>((resolve, reject) => {
      signal.throwIfAborted();
      const timer = setTimeout(() => fail(new Error('Receiver response timed out')), TIMEOUT);
      function cleanup() {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        job.reply = undefined;
      }
      function fail(error: unknown) {
        cleanup();
        reject(error);
      }
      function abort() { fail(signal.reason); }
      signal.addEventListener('abort', abort);
      job.reply = message => {
        cleanup();
        resolve(message);
      };
      try { send(); } catch (error) { fail(error); }
    });
  }

  async pump() {
    if (this.job || this.channel.readyState !== 'open') return;
    const next = store().takeNext();
    if (!next) return;
    const controller = new AbortController();
    this.job = { id: next.id, controller, requestId: next.status === 'paused' ? crypto.randomUUID() : undefined };
    try {
      await this.send(next, controller.signal);
      controller.signal.throwIfAborted();
      store().finish(next.id, 'completed');
      const source = next.source!;
      void recordDelivery(next.id, source.fileName, source.fileSize).catch(() => store().historyFailed());
    } catch (error) {
      const outcome = this.job.outcome ?? (this.channel.readyState === 'open' ? 'failed' : 'paused');
      if (!this.job.outcome && outcome === 'failed') this.notify(next.id, 'error');
      const reason = controller.signal.reason ?? error;
      const message = outcome === 'failed' && reason instanceof Error ? reason.message : this.job.pauseMessage;
      store().finish(next.id, outcome, message);
    } finally {
      this.job = undefined;
    }
  }

  private async send(item: TransferItem, signal: AbortSignal) {
    const file = item.file!;
    const id = item.id;
    check(item.source, 'Missing source identity');
    const chunkSize = item.metadata?.chunkSize ?? payloadSize(file.size, this.limit());
    const offer: FileMetadata = {
      type: item.status === 'paused' ? 'resume-init' : 'file-metadata', transferId: id, version: 1,
      ...item.source, requestId: this.job!.requestId, chunkSize,
      totalChunks: Math.ceil(file.size / chunkSize),
    };
    validateMetadata(offer);
    check(chunkSize <= payloadSize(file.size, this.limit()), 'New channel cannot fit previous chunk size');
    const ready = await this.exchange(() => control(this.channel, this.limit(), offer));
    signal.throwIfAborted();
    check(ready.type === 'ready');
    const meta = validateReady(offer, ready);
    store().begin(meta, 'send');
    const integrity = new FileCheck(getChunkTier(file.size));
    let restoredBytes = meta.fileSize;
    let restoredChunks = meta.totalChunks;
    for (const { start, end } of ready.missing) {
      restoredBytes -= (end - start) * meta.chunkSize + lengthAt(meta, end);
      restoredChunks -= end - start + 1;
    }
    if (restoredChunks) store().progress(id, restoredBytes, restoredChunks, true);
    let queued = restoredBytes;
    let range = 0;
    let sent = 0;
    for (let index = 0; index < meta.totalChunks; index++) {
      const offset = index * meta.chunkSize;
      const length = lengthAt(meta, index);
      const bytes = await file.slice(offset, offset + length).arrayBuffer();
      signal.throwIfAborted();
      check(bytes.byteLength === length, 'Incomplete file read');
      await integrity.add(bytes);
      signal.throwIfAborted();
      const missing = ready.missing[range];
      if (missing && index >= missing.start) {
        if (index === missing.end) range++;
        if (this.channel.bufferedAmount > this.channel.bufferedAmountLowThreshold) {
          await waitForDrain(this.channel, signal);
        }
        signal.throwIfAborted();
        check(this.channel.readyState === 'open' && this.channel.bufferedAmount <= this.channel.bufferedAmountLowThreshold,
          'Send buffer unavailable');
        const packet = frame(id, index, bytes);
        check(packet.byteLength <= this.limit());
        const send = () => this.channel.send(packet);
        if (++sent % windowSize(meta.chunkSize) === 0) {
          const stored = await this.exchange(send);
          signal.throwIfAborted();
          check(stored.type === 'stored' && stored.count === sent, 'Invalid storage checkpoint');
        } else send();
        queued += length;
        store().progress(id, queued, restoredChunks + sent);
      }
    }
    store().completing(id);
    const rootHash = await integrity.finish();
    signal.throwIfAborted();
    const ack = await this.exchange(() => control(this.channel, this.limit(), {
      version: 1, type: 'transfer-complete', transferId: id, fileSize: file.size, totalChunks: meta.totalChunks, rootHash,
    }));
    check(ack.type === 'ack', 'Missing delivery acknowledgment');
    validateReceipt(meta, ack);
    check(ack.rootHash === rootHash, 'Receiver checksum mismatch');
  }
}

