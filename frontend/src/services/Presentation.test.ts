import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { useTransferStore, recentQueue, item } from '../store/useTransferStore';
import { selectedRoute } from './NetworkRoute';
import { db, recordDelivery } from './TransferDatabase';

const state = useTransferStore.getState;
const id = crypto.randomUUID();
const source = { fileName: 'x', fileSize: 1024000, fileType: '', fingerprint: '0'.repeat(64) };
const meta = { ...source, transferId: id, type: 'file-metadata' as const, version: 1 as const, chunkSize: 1024, totalChunks: 1000 };

afterEach(() => {
  state().reset();
  vi.restoreAllMocks();
});

it('samples progress at 100 ms and publishes the exact final partial interval', () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  state().begin(meta, 'receive');
  const updates = vi.fn();
  const unsubscribe = useTransferStore.subscribe(updates);
  for (let i = 1; i <= 1000; i++) {
    now++;
    state().progress(id, i * 1024, i);
  }
  unsubscribe();
  expect(updates).toHaveBeenCalledTimes(11);
  expect(state().queue[0].progress).toMatchObject({
    percentage: 100, bytesTransferred: 1024000, chunksTransferred: 1000, speed: 1024000, eta: 0,
  });
  expect(state().queue[0].status).toBe('transferring');
});

it('excludes previously committed bytes from resumed speed and ETA', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  state().begin(meta, 'receive');
  state().progress(id, 1024 * 900, 900, true);
  clock.mockReturnValue(1000);
  state().progress(id, 1024 * 910, 910);
  expect(state().queue[0].progress).toMatchObject({ speed: 10240, eta: 9 });
});

it('releases terminal File references, keeps paused work and retries under a new identity', () => {
  const file = new File(['x'], 'x');
  state().enqueueFiles([file, file, file], [source, source, source]);
  const [first, second, third] = state().queue;
  state().finish(first.id, 'completed');
  state().finish(second.id, 'failed');
  state().finish(third.id, 'paused');
  expect(state().queue.map(entry => entry.file)).toEqual([null, null, file]);
  state().resend(second.id);
  const retry = state().queue.at(-1)!;
  expect(retry.id).not.toBe(second.id);
  expect(retry).toMatchObject({ file: null, source, status: 'waiting', direction: 'send' });
});

it('bounds completed queue entries while preserving pending and paused items', () => {
  const done = Array.from({ length: 80 }, (_, i) => ({ ...item(String(i), null), status: 'completed' as const }));
  const queue = recentQueue([item('waiting', null), { ...item('paused', null), status: 'paused' }, ...done]);
  expect(queue.length).toBe(52);
  expect(queue.slice(0, 3).map(row => row.id)).toEqual(['waiting', 'paused', '30']);
});

it('keeps the latest 50 sender receipts without bytes or fingerprints', async () => {
  const clock = vi.spyOn(Date, 'now');
  for (let i = 0; i < 52; i++) {
    clock.mockReturnValue(1000 + i);
    await recordDelivery(String(i), 'fixture', 0);
  }
  expect(await db.sent.count()).toBe(50);
  expect(await db.sent.get('0')).toBeUndefined();
  expect(await db.sent.get('51')).toEqual({
    id: '51', fileName: 'fixture', fileSize: 0, direction: 'send', status: 'history', updatedAt: 1051,
  });
  expect(await db.chunks.count()).toBe(0);
  await db.delete();
});

it.each([['relay', 'host', 'Relayed'], ['srflx', 'relay', 'Relayed'], ['host', 'host', 'Direct'],
  ['host', undefined, null]])('uses the selected pair for %s and %s', async (local, remote, expected) => {
  const reports = new Map<string, object>([
    ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
    ['pair', { localCandidateId: 'a', remoteCandidateId: 'b' }],
    ['a', { candidateType: local }], ['b', { candidateType: remote }],
    ['unused', { candidateType: 'relay' }],
  ]);
  expect(await selectedRoute({ getStats: async () => reports } as unknown as RTCPeerConnection)).toBe(expected);
});
