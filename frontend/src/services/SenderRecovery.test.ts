import { afterEach, expect, it, vi } from 'vitest';
import { useTransferStore } from '../store/useTransferStore';
import { forgetSender, identify, rememberSender, reselectFile, restoreSender } from './SenderRecovery';

const state = useTransferStore.getState;
const access = { role: 'sender' as const, token: crypto.randomUUID(), roomId: crypto.randomUUID() };
const files = [new File(['confidential original'], 'doc.txt'), new File(['next'], 'doc.txt')];

afterEach(() => {
  vi.unstubAllGlobals();
  state().reset();
});

function tab() {
  const data = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => data.get(key),
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  return data;
}

it('restores only pending identities, with no source bytes or selected File', async () => {
  const data = tab();
  state().enqueueFiles(files, await Promise.all(files.map(identify)));
  const [first, second] = state().queue;
  const stop = rememberSender(access, vi.fn());
  state().takeNext();
  expect([...data.values()].join('')).not.toContain('confidential original');
  state().finish(first.id, 'completed');
  stop();
  state().reset();
  expect(restoreSender()).toEqual(access);
  expect(state().queue).toMatchObject([{ id: second.id, file: null, status: 'waiting' }]);
  expect(state().takeNext()).toBeUndefined();
  const candidate = state().queue[0];
  await expect(reselectFile(candidate, new File(['NExt'], 'doc.txt'))).rejects.toThrow(/differs/);
  expect(state().queue[0].file).toBeNull();
  await reselectFile(candidate, files[1]);
  expect(state().takeNext()?.file).toBe(files[1]);
  forgetSender();
  expect(data.size).toBe(0);
});

it('fails closed on damaged snapshots and reports unavailable storage', () => {
  const data = tab();
  data.set('peerlink:sender:v1', '{');
  expect(restoreSender()).toBeUndefined();
  expect(data.size).toBe(0);
  const unavailable = vi.fn();
  vi.stubGlobal('sessionStorage', { setItem() { throw new Error('denied'); } });
  const stop = rememberSender(access, unavailable);
  stop();
  expect(unavailable).toHaveBeenCalledOnce();
});

it('checks the last partial slice of a multi-slice file', async () => {
  const block = new Uint8Array(4 * 1024 ** 2);
  const original = new File([block, 'x'], 'original');
  const changed = new File([block, 'y'], 'original');
  expect((await identify(original)).fingerprint).not.toBe((await identify(changed)).fingerprint);
});
