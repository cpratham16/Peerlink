import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { useTransferStore } from '../store/useTransferStore';
import { onDataChannelMessage, pauseCurrentTransfer, resetReceiver } from './ReceiverService';
import {
  cleanupCompletedTransfer, db, getChunk, getMissingRanges, getTransferSession, saveChunks,
} from './TransferDatabase';

afterEach(async () => {
  await resetReceiver();
  useTransferStore.getState().reset();
  await db.delete();
  await db.open();
});

it('keeps the active file and skips cancelled waiting files', () => {
  const store = useTransferStore.getState;
  store().enqueueFiles(['a', 'b', 'c'].map(name => new File([name], name)));
  const [first, second, third] = store().queue;
  store().advanceQueue();
  store().cancelTransfer(second.id);
  store().advanceQueue();
  expect(store().activeTransferId).toBe(first.id);
  store().completeTransfer();
  store().advanceQueue();
  expect(store().activeTransferId).toBe(third.id);
  expect(store().queue.map(item => item.status)).toEqual(['completed', 'cancelled', 'preparing']);
});

const metadata = {
  type: 'file-metadata', transferId: 'sample', fileName: 'sample.bin',
  fileType: 'application/octet-stream', chunkSize: 2, fileSize: 9, totalChunks: 5,
};

function receive(data: string | ArrayBuffer) {
  return onDataChannelMessage(new MessageEvent('message', { data }));
}

it('parses control messages and persists received bytes through a database reopen', async () => {
  await receive(JSON.stringify(metadata));
  await receive(new Uint8Array([8, 9]).buffer);
  await pauseCurrentTransfer();
  db.close();
  await db.open();
  expect(await getTransferSession('sample')).toMatchObject({ status: 'paused', receivedChunks: 1 });
  expect((await getChunk('sample', 0))?.data).toEqual(new Uint8Array([8, 9]));
  expect(await getMissingRanges('sample', 5)).toEqual([{ start: 1, end: 4 }]);
});

it('ignores duplicate indices when counting and preserves gaps until cleanup', async () => {
  await receive(JSON.stringify(metadata));
  await saveChunks('sample', [1, 1, 3].map(index => ({ index, data: new Uint8Array([index, 0]) })));
  expect((await getTransferSession('sample'))?.receivedChunks).toBe(2);
  expect(await getMissingRanges('sample', 5)).toEqual([
    { start: 0, end: 0 }, { start: 2, end: 2 }, { start: 4, end: 4 },
  ]);
  await cleanupCompletedTransfer('sample');
  expect(await getChunk('sample', 1)).toBeUndefined();
  expect((await getTransferSession('sample'))?.status).toBe('history');
});

it('rejects inconsistent metadata before replacing a receiver session', async () => {
  await receive(JSON.stringify(metadata));
  await receive(JSON.stringify({ ...metadata, transferId: 'invalid', totalChunks: 2 }));
  expect(await getTransferSession('invalid')).toBeUndefined();
  expect(useTransferStore.getState().queue).toMatchObject([{ id: 'sample', status: 'failed' }]);
});
