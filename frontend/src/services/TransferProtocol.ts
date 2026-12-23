import type { Control, FileMetadata, Receipt, Ready } from '../types/transfer';
import { getChunkSize } from './ChunkingService';

// PL, version, canonical UUID text, big-endian uint32 index and payload length.
export const HEADER = 47;
export const TIMEOUT = 30_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const types = ['file-metadata', 'resume-init', 'ready', 'stored', 'transfer-complete', 'ack', 'error', 'cancel', 'storage-full'];

export function check(ok: unknown, reason = 'Invalid transfer message'): asserts ok {
  if (!ok) throw new Error(reason);
}

export function messageLimit(max?: number) {
  if (max === 0 || max === Infinity) return 256 * 1024;
  return Math.min(max ?? 64 * 1024, 256 * 1024);
}

export function payloadSize(size: number, limit: number) {
  const bytes = Math.min(getChunkSize(size), limit - HEADER);
  check(Number.isSafeInteger(bytes) && bytes >= 1024, 'Channel message limit too small');
  return bytes;
}

export function windowSize(chunkSize: number) {
  return Math.min(128, Math.floor(2 * 1024 * 1024 / chunkSize));
}

export function validateMetadata(m: FileMetadata) {
  check(typeof m.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(m.fingerprint)
    && (m.type === 'resume-init' ? typeof m.requestId === 'string' && uuid.test(m.requestId) : m.requestId === undefined)
    && typeof m.fileName === 'string' && m.fileName.length > 0 && m.fileName.length <= 1024
    && typeof m.fileType === 'string' && m.fileType.length <= 255
    && Number.isSafeInteger(m.fileSize) && m.fileSize >= 0
    && Number.isSafeInteger(m.chunkSize) && m.chunkSize >= 1024 && m.chunkSize <= 256 * 1024
    && m.totalChunks === Math.ceil(m.fileSize / m.chunkSize) && m.totalChunks <= 1_000_000,
  'Invalid file metadata');
}

export function negotiate(offer: FileMetadata, limit: number): FileMetadata {
  validateMetadata(offer);
  const chunkSize = Math.min(offer.chunkSize, payloadSize(offer.fileSize, limit));
  const meta = { ...offer, chunkSize, totalChunks: Math.ceil(offer.fileSize / chunkSize) };
  validateMetadata(meta);
  return meta;
}

export function validateReady(offer: FileMetadata, ready: Ready): FileMetadata {
  check(ready.requestId === offer.requestId && ready.chunkSize <= offer.chunkSize);
  const meta = { ...offer, chunkSize: ready.chunkSize, totalChunks: Math.ceil(offer.fileSize / ready.chunkSize) };
  validateMetadata(meta);
  check(Array.isArray(ready.missing) && ready.missing.length <= 512);
  let previous = -1;
  for (const { start, end } of ready.missing) {
    check(Number.isInteger(start) && Number.isInteger(end) && start > previous && end >= start && end < meta.totalChunks);
    previous = end;
  }
  if (offer.type === 'file-metadata' && meta.totalChunks) {
    check(ready.missing.length === 1 && ready.missing[0].start === 0 && previous === meta.totalChunks - 1);
  }
  return meta;
}

export function validateReceipt(meta: FileMetadata, receipt: Receipt) {
  check(receipt.fileSize === meta.fileSize && receipt.totalChunks === meta.totalChunks
    && typeof receipt.rootHash === 'string' && /^[0-9a-f]{64}$/.test(receipt.rootHash), 'Invalid completion fields');
}

export function parseControl(raw: string, limit: number): Control {
  const cap = Math.min(limit, 32 * 1024);
  check(raw.length <= cap && encoder.encode(raw).length <= cap);
  const msg = JSON.parse(raw);
  check(msg?.version === 1 && typeof msg.transferId === 'string' && uuid.test(msg.transferId) && types.includes(msg.type));
  return msg;
}

export function control(channel: RTCDataChannel, limit: number, msg: Control) {
  const raw = JSON.stringify(msg);
  check(channel.readyState === 'open' && encoder.encode(raw).length <= Math.min(limit, 32 * 1024),
    'Channel closed or control too large');
  channel.send(raw);
}

export function lengthAt(meta: FileMetadata, index: number) {
  check(index >= 0 && index < meta.totalChunks && Number.isInteger(index), 'Invalid chunk index');
  return Math.min(meta.chunkSize, meta.fileSize - index * meta.chunkSize);
}

export function frame(id: string, index: number, data: ArrayBuffer) {
  const bytes = new Uint8Array(HEADER + data.byteLength);
  bytes.set([80, 76, 1]);
  bytes.set(encoder.encode(id), 3);
  const view = new DataView(bytes.buffer);
  view.setUint32(39, index);
  view.setUint32(43, data.byteLength);
  bytes.set(new Uint8Array(data), HEADER);
  return bytes.buffer;
}

export function parseFrame(raw: ArrayBuffer, limit: number) {
  check(raw instanceof ArrayBuffer && raw.byteLength >= HEADER && raw.byteLength <= limit);
  const view = new DataView(raw);
  check(view.getUint16(0) === 0x504c && view.getUint8(2) === 1);
  const transferId = decoder.decode(new Uint8Array(raw, 3, 36));
  check(uuid.test(transferId) && view.getUint32(43) === raw.byteLength - HEADER, 'Invalid chunk header');
  return { transferId, index: view.getUint32(39), raw };
}
