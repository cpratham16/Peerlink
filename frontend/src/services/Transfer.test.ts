import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
import type { Control, FileMetadata, Receipt } from '../types/transfer';
import { useTransferStore } from '../store/useTransferStore';
import { acquireTransfer, isQuotaError, recoverRoom } from './TransferStorage';
import { Receiver } from './ReceiverService';
import { Sender, waitForDrain } from './TransferService';
import { cleanupCompletedTransfer, db, getChunk, getMissingRanges, getTransferSession, saveChunks } from './TransferDatabase';
import { getChunkTier } from './ChunkingService';
import { computeCRC32, computeSHA256, FileCheck } from './VerificationService';
import {
  frame, HEADER, lengthAt, messageLimit, negotiate, parseFrame, payloadSize, TIMEOUT, validateReady,
} from './TransferProtocol';

class Channel extends EventTarget {
  readyState = 'open';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 256 * 1024;
  messages: Control[] = [];
  packets: ArrayBuffer[] = [];
  send(data: string | ArrayBuffer) {
    if (typeof data === 'string') this.messages.push(JSON.parse(data));
    else this.packets.push(data);
  }
  rtc() { return this as unknown as RTCDataChannel; }
}

const store = useTransferStore.getState;
const id = crypto.randomUUID();
const offer: FileMetadata = {
  type: 'file-metadata', version: 1, transferId: id, fileName: 'sample.bin',
  fileType: 'application/octet-stream', fingerprint: 'a'.repeat(64), chunkSize: 1024, fileSize: 1025, totalChunks: 2,
};
const first = new Uint8Array(1024).fill(8).buffer;
const last = new Uint8Array([9]).buffer;
const done: Receipt = {
  version: 1, type: 'transfer-complete', transferId: id, fileSize: 1025, totalChunks: 2, rootHash: '0'.repeat(64),
};
const limit = () => messageLimit();
let receiver: Receiver;
const json = JSON.stringify;

async function receiving() {
  const channel = new Channel();
  receiver = new Receiver(channel.rtc(), 'room', limit);
  offer.fingerprint = await computeSHA256(await new Blob([first, last]).arrayBuffer());
  receiver.receive(json(offer));
  await vi.waitFor(() => expect(channel.messages[0]?.type).toBe('ready'));
  return channel;
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await receiver?.close();
  store().reset();
  await db.delete();
  await db.open();
});

it('preserves sparse indices through a reopen and verifies in logical order after resume', async () => {
  const channel = await receiving();
  receiver.receive(frame(id, 1, last));
  await vi.waitFor(() => expect(store().queue[0].progress.bytesTransferred).toBe(1));
  await receiver.close();
  db.close();
  await db.open();
  expect(await getTransferSession(id)).toMatchObject({ status: 'paused', receivedChunks: 1 });
  expect((await getChunk(id, 1))?.data).toEqual(new Uint8Array(last));
  expect(await getMissingRanges(id, 2)).toEqual([{ start: 0, end: 0 }]);
  receiver = new Receiver(channel.rtc(), 'room', limit);
  receiver.receive(json({ ...offer, type: 'resume-init', requestId: crypto.randomUUID() }));
  await vi.waitFor(() => expect(channel.messages[1]).toMatchObject({ missing: [{ start: 0, end: 0 }] }));
  const click = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ click }) });
  receiver.receive(frame(crypto.randomUUID(), 0, first));
  receiver.receive(frame(id, 0, first));
  const rootHash = await computeSHA256(await new Blob([first, last]).arrayBuffer());
  receiver.receive(json({ ...done, rootHash }));
  await vi.waitFor(() => expect(channel.messages[2]).toMatchObject({ type: 'ack', rootHash }));
  expect(click).toHaveBeenCalledOnce();
  expect(store().queue).toMatchObject([{ status: 'completed' }]);
});

it.each(['duplicate', 'out of range', 'truncated', 'short chunk', 'early', 'missing hash', 'wrong bytes', 'bad hash', 'wrong version'])(
  'rejects %s without acknowledging', async fault => {
    const channel = await receiving();
    receiver.receive(frame(id, 0, first));
    if (fault === 'duplicate') receiver.receive(frame(id, 0, first));
    if (fault === 'out of range') receiver.receive(frame(id, 2, last));
    if (fault === 'truncated') receiver.receive(frame(id, 1, last).slice(0, -1));
    if (fault === 'short chunk') receiver.receive(frame(id, 0, last));
    if (fault !== 'early') receiver.receive(frame(id, 1, last));
    receiver.receive(json({
      ...done, version: fault === 'wrong version' ? 0 : 1, fileSize: fault === 'wrong bytes' ? 5 : done.fileSize,
      rootHash: fault === 'missing hash' ? undefined : done.rootHash,
    }));
    await vi.waitFor(() => expect(store().queue[0].status).toBe('failed'));
    expect(channel.messages.map(m => m.type)).toEqual(['ready', 'error']);
    expect(await getTransferSession(id)).toBeUndefined();
  });

it('rejects inconsistent or competing offers without replacing the active file', async () => {
  const channel = await receiving();
  const other = crypto.randomUUID();
  receiver.receive(json({ ...offer, transferId: other, totalChunks: 7 }));
  expect(channel.messages[1]).toMatchObject({ transferId: other, type: 'error' });
  expect(store().queue).toMatchObject([{ id, status: 'transferring' }]);
  expect(() => negotiate({ ...offer, totalChunks: 7 }, limit())).toThrow();
  expect(() => validateReady(offer, { version: 1, type: 'ready', transferId: id, chunkSize: 1024,
    missing: [{ start: 0, end: 1 }, { start: 1, end: 1 }] })).toThrow();
});

it('propagates write failure without reporting success', async () => {
  const channel = await receiving();
  vi.spyOn(db.chunks, 'bulkPut').mockRejectedValueOnce(new Error('quota'));
  receiver.receive(frame(id, 1, last));
  receiver.receive(frame(id, 0, first));
  receiver.receive(json(done));
  await vi.waitFor(() => expect(store().queue[0].error).toBe('quota'));
  expect(channel.messages.at(-1)?.type).toBe('error');
  expect(await getChunk(id, 0)).toBeUndefined();
});

function sending(file = new File(['a'], 'a')) {
  const channel = new Channel();
  const sender = new Sender(channel.rtc(), limit);
  const files = [file, new File(['b'], 'b'), new File(['c'], 'c')];
  store().enqueueFiles(files, files.map(f => ({
    fileName: f.name, fileSize: f.size, fileType: f.type, fingerprint: 'a'.repeat(64),
  })));
  const [a, b, c] = store().queue;
  const run = sender.pump();
  const ready = (transferId: string) => sender.receive(json({
    version: 1, type: 'ready', transferId, chunkSize: 1024, missing: [{ start: 0, end: 0 }],
  }));
  return { channel, sender, run, ready, a, b, c };
}

it.each(['read', 'buffer', 'confirmation'])('cancels during %s and delivers the next non-cancelled file exactly', async phase => {
  const file = new File(['a'], 'a');
  let release!: (bytes: ArrayBuffer) => void;
  if (phase === 'read') vi.spyOn(file, 'slice').mockReturnValue({
    arrayBuffer: () => new Promise<ArrayBuffer>(resolve => { release = resolve; }),
  } as Blob);
  const { channel, sender, run, ready, a, b, c } = sending(file);
  if (phase === 'buffer') channel.bufferedAmount = 500_000;
  const listen = vi.spyOn(channel, 'addEventListener');
  ready(a.id);
  if (phase === 'read') await vi.waitFor(() => expect(release).toBeDefined());
  if (phase === 'buffer') await vi.waitFor(() => expect(listen).toHaveBeenCalled());
  if (phase === 'confirmation') await vi.waitFor(() => expect(channel.messages.at(-1)?.type).toBe('transfer-complete'));
  store().finish(b.id, 'cancelled');
  sender.cancel(a.id);
  await sender.pump();
  expect(store().activeTransferId).toBe(a.id);
  release?.(new Uint8Array([97]).buffer);
  await run;
  channel.bufferedAmount = 0;
  const next = sender.pump();
  ready(c.id);
  await vi.waitFor(() => expect(channel.messages.at(-1)?.type).toBe('transfer-complete'));
  const packet = parseFrame(channel.packets.at(-1)!, limit());
  expect(packet.transferId).toBe(c.id);
  expect(new TextDecoder().decode(packet.raw.slice(HEADER))).toBe('c');
  const ack = { ...channel.messages.at(-1), type: 'ack' };
  sender.receive(json({ ...ack, transferId: a.id }));
  store().finish(a.id, 'completed');
  expect(store().queue[2].status).toBe('completing');
  sender.receive(json(ack));
  await next;
  expect(store().queue.map(t => t.status)).toEqual(['cancelled', 'cancelled', 'completed']);
});

it.each(['error', 'cancel', 'bad ack'])('does not complete after %s', async fault => {
  const { sender, run, ready, a, channel } = sending();
  ready(a.id);
  await vi.waitFor(() => expect(channel.messages.at(-1)?.type).toBe('transfer-complete'));
  sender.receive(json({ ...channel.messages.at(-1), type: fault === 'bad ack' ? 'ack' : fault, fileSize: 9 }));
  await run;
  expect(store().queue[0].status).toBe(fault === 'cancel' ? 'cancelled' : 'failed');
});

it('rechecks the buffer on wakeup and removes listeners on timeout', async () => {
  vi.useFakeTimers();
  const channel = new Channel();
  channel.bufferedAmount = 500_000;
  const remove = vi.spyOn(channel, 'removeEventListener');
  const result = expect(waitForDrain(channel.rtc(), new AbortController().signal)).rejects.toThrow(/timed out/);
  channel.dispatchEvent(new Event('bufferedamountlow'));
  await vi.advanceTimersByTimeAsync(TIMEOUT);
  await result;
  expect(remove).toHaveBeenCalledTimes(2);
});

it('matches known file checks including the empty file', async () => {
  expect(await new FileCheck('tiny').finish()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  const data = new TextEncoder().encode('123456789').buffer;
  expect(await computeCRC32(data)).toBe('cbf43926');
  const tree = new FileCheck('large');
  await tree.add(data);
  expect(await tree.finish()).toBe(await computeSHA256(data));
});

it('fits both channel caps and covers the exact final byte around every size boundary', () => {
  const mb = 1024 ** 2;
  for (const [boundary, before, after] of [[mb, 'tiny', 'medium'], [100 * mb, 'medium', 'large'],
    [1024 * mb, 'large', 'huge']] as const) {
    for (const size of [boundary - 1, boundary, boundary + 1]) {
      expect(getChunkTier(size)).toBe(size < boundary ? before : after);
      for (const [local, remote] of [[8192, 65536], [262144, 16384], [262144, 262144]]) {
        const chunkSize = payloadSize(size, local);
        const meta = negotiate({ ...offer, chunkSize, fileSize: size, totalChunks: Math.ceil(size / chunkSize) }, remote);
        expect(meta.chunkSize + HEADER).toBeLessThanOrEqual(Math.min(local, remote));
        const lastIndex = meta.totalChunks - 1;
        expect(lastIndex * meta.chunkSize + lengthAt(meta, lastIndex)).toBe(size);
      }
    }
  }
});

it('fails an unacknowledged final message and tells the receiver to stop', async () => {
  vi.useFakeTimers();
  const { run, ready, a, channel } = sending();
  ready(a.id);
  await vi.waitFor(() => expect(channel.messages.at(-1)?.type).toBe('transfer-complete'));
  expect(store().queue[0].status).toBe('completing');
  await vi.advanceTimersByTimeAsync(TIMEOUT);
  await run;
  expect(store().queue[0]).toMatchObject({ status: 'failed', error: 'Receiver response timed out' });
  expect(channel.messages.at(-1)).toMatchObject({ transferId: a.id, type: 'error' });
});

it('counts only distinct stored indices and preserves gaps through cleanup', async () => {
  const channel = await receiving();
  await receiver.close();
  await saveChunks(id, [1, 1, 3].map(index => ({ index, data: new Uint8Array([index, 0]) })));
  expect((await getTransferSession(id))?.receivedChunks).toBe(2);
  expect(await getMissingRanges(id, 5)).toEqual([
    { start: 0, end: 0 }, { start: 2, end: 2 }, { start: 4, end: 4 },
  ]);
  await cleanupCompletedTransfer(id);
  expect(await getChunk(id, 1)).toBeUndefined();
  expect((await getTransferSession(id))?.status).toBe('history');
  expect(channel.messages.some(m => m.type === 'ack')).toBe(false);
});

it('bounds uncommitted frames even if a peer ignores flow control', async () => {
  const channel = new Channel();
  receiver = new Receiver(channel.rtc(), 'room', limit);
  receiver.receive(json({ ...offer, totalChunks: 129, fileSize: 129 * 1024 }));
  await vi.waitFor(() => expect(channel.messages[0]?.type).toBe('ready'));
  for (let index = 0; index < 129; index++) receiver.receive(frame(id, index, first));
  await vi.waitFor(() => expect(store().queue[0].error).toBe('Receive queue full'));
  expect(channel.messages.at(-1)?.type).toBe('error');
});

it('allows cancellation while verification reads back the final batch', async () => {
  const channel = await receiving();
  let release!: () => void;
  const deferred = new Dexie.Promise<void>(resolve => { release = resolve; });
  const read = db.chunks.bulkGet.bind(db.chunks);
  const pending = vi.spyOn(db.chunks, 'bulkGet').mockImplementationOnce(keys => deferred.then(() => read(keys)));
  receiver.receive(frame(id, 0, first));
  receiver.receive(frame(id, 1, last));
  receiver.receive(json(done));
  await vi.waitFor(() => expect(pending).toHaveBeenCalledOnce());
  receiver.cancel(id);
  release();
  await receiver.close();
  expect(channel.messages.map(m => m.type)).toEqual(['ready', 'cancel']);
  expect(await getTransferSession(id)).toBeUndefined();
  expect(store().queue[0].status).toBe('cancelled');
});

it('declines files too large to save in browsers without a streaming picker', async () => {
  const channel = new Channel();
  receiver = new Receiver(channel.rtc(), 'room', limit);
  const fileSize = 256 * 1024 ** 2 + 1;
  const chunkSize = 65536 - HEADER;
  receiver.receive(json({ ...offer, fileSize, chunkSize, totalChunks: Math.ceil(fileSize / chunkSize) }));
  await vi.waitFor(() => expect(channel.messages[0]?.type).toBe('error'));
  expect(await getTransferSession(id)).toBeUndefined();
  expect(store().queue[0].error).toMatch(/256 MiB/);
});

it('recovers exact sparse progress after a hard reload, tolerates repeated resume and checks the final bytes', async () => {
  const parts = [first, new Uint8Array(1024).fill(5).buffer, first, first, last];
  const digest = await computeSHA256(await new Blob(parts).arrayBuffer());
  const meta = { ...offer, fingerprint: digest, totalChunks: 5, fileSize: 4097 };
  await db.transfers.add({
    ...meta, id, direction: 'receive', status: 'transferring', receivedChunks: 0, roomId: 'room',
    createdAt: Date.now(), updatedAt: Date.now(),
  });
  await saveChunks(id, [1, 3].map(index => ({ index, data: new Uint8Array(parts[index]) })));
  db.close();
  await db.open();
  expect(await recoverRoom('other')).toEqual([]);
  store().restore(await recoverRoom('room'));
  expect(store().queue[0]).toMatchObject({ committedBytes: 2048, status: 'paused', progress: { chunksTransferred: 2 } });
  const channel = new Channel();
  receiver = new Receiver(channel.rtc(), 'room', limit);
  const request = { ...meta, type: 'resume-init', requestId: crypto.randomUUID() };
  receiver.receive(json(request));
  receiver.receive(json(request));
  await vi.waitFor(() => expect(channel.messages).toMatchObject([{
    type: 'ready', requestId: request.requestId,
    missing: [{ start: 0, end: 0 }, { start: 2, end: 2 }, { start: 4, end: 4 }],
  }]));
  const click = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ click }) });
  for (const index of [3, 2, 2, 4, 0]) receiver.receive(frame(id, index, parts[index]));
  receiver.receive(json({ ...done, fileSize: 4097, totalChunks: 5, rootHash: digest }));
  await vi.waitFor(() => expect(channel.messages[1]?.type).toBe('ack'));
  expect(await getTransferSession(id)).toMatchObject({ receivedChunks: 5, receivedBytes: 4097 });
  expect(click).toHaveBeenCalledOnce();
});

it('excludes the final partial chunk from outstanding quota and restores it exactly', async () => {
  await receiving();
  receiver.receive(frame(id, 1, last));
  await vi.waitFor(() => expect(store().queue[0].progress.bytesTransferred).toBe(1));
  await receiver.close();
  const [restored] = await recoverRoom('room');
  expect(restored.committedBytes).toBe(1);
  expect((await getTransferSession(id))?.receivedBytes).toBe(1);
  const channel = new Channel();
  receiver = new Receiver(channel.rtc(), 'room', limit);
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, storage: { estimate: async () => ({ usage: 1, quota: 1025 }) } });
  receiver.receive(json({ ...offer, type: 'resume-init', requestId: crypto.randomUUID() }));
  await vi.waitFor(() => expect(channel.messages[0]?.type, store().queue[0].error ?? 'no error').toBe('ready'));
});

it.each(['room', 'fingerprint', 'geometry'])('rejects changed %s on resume and leaves stored indices intact', async change => {
  await receiving();
  receiver.receive(frame(id, 1, last));
  await vi.waitFor(() => expect(store().queue[0].progress.bytesTransferred).toBe(1));
  await receiver.close();
  const channel = new Channel();
  receiver = new Receiver(channel.rtc(), change === 'room' ? 'other-room' : 'room', limit);
  receiver.receive(json({ ...offer, type: 'resume-init', requestId: crypto.randomUUID(),
    fingerprint: change === 'fingerprint' ? '1'.repeat(64) : offer.fingerprint,
    ...(change === 'geometry' ? { chunkSize: 1025, totalChunks: 1 } : {}),
  }));
  await vi.waitFor(() => expect(channel.messages[0]?.type).toBe('error'));
  expect((await getChunk(id, 1))?.data).toEqual(new Uint8Array(last));
  expect((await getTransferSession(id))?.status).toBe('paused');
  expect(store().queue[0].status).toBe('paused');
});

it('rejects stale replies and excessive or unsafe range lists', () => {
  const request = { ...offer, type: 'resume-init' as const, requestId: crypto.randomUUID() };
  const ready = { version: 1 as const, type: 'ready' as const, transferId: id, chunkSize: 1024,
    missing: [], requestId: request.requestId };
  expect(() => validateReady(request, { ...ready, requestId: crypto.randomUUID() })).toThrow();
  for (const missing of [[{ start: -1, end: 1 }], [{ start: 1, end: 2 }], [{ start: 0.1, end: 1 }],
    Array(513).fill({ start: 0, end: 1 })]) {
    expect(() => validateReady(request, { ...ready, missing })).toThrow();
  }
});

it('locks active copies and recognizes wrapped quota failures', async () => {
  await receiving();
  await expect(acquireTransfer(id)).rejects.toThrow(/in use/);
  expect(isQuotaError({ failures: [new DOMException('full', 'QuotaExceededError')] })).toBe(true);
  expect(isQuotaError(new Error('generic'))).toBe(false);
  await receiver.close();
  const release = await acquireTransfer(id);
  release();
});
