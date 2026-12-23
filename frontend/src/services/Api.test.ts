import { afterEach, expect, it, vi } from 'vitest';
import { createRoom, endpoints, getIceServers } from './Api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('uses the same HTTPS origin for API and secure signaling', () => {
  expect(endpoints('https://peer.test:8443', '', '')).toEqual({
    api: 'https://peer.test:8443/api',
    socket: 'wss://peer.test:8443/ws/signal',
  });
});

it('accepts the original bare WebSocket origin and a custom signal path', () => {
  expect(endpoints('http://localhost', '', 'ws://localhost:8080').socket)
    .toBe('ws://localhost:8080/ws/signal');
  expect(endpoints('https://peer.test', '', 'wss://backend.test/signal').socket)
    .toBe('wss://backend.test/signal');
});

it('uses the configured backend for both requests and rejects unsuccessful responses', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://peer.test' } });
  vi.stubEnv('VITE_API_URL', 'https://backend.test/');
  vi.stubEnv('VITE_WS_URL', '');
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ roomId: 'abc', ownerToken: 'private' }))
    .mockResolvedValueOnce(Response.json({ iceServers: [{ urls: 'stun:relay.test' }] }))
    .mockResolvedValueOnce(Response.json({ roomId: 'wrong' }, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  await expect(createRoom()).resolves.toEqual({ roomId: 'abc', ownerToken: 'private' });
  await expect(getIceServers()).resolves.toMatchObject({ iceServers: [{ urls: 'stun:relay.test' }] });
  expect(fetch).toHaveBeenCalledWith('https://backend.test/api/rooms',
    expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }));
  expect(fetch).toHaveBeenCalledWith('https://backend.test/api/turn-credentials',
    expect.objectContaining({ method: 'GET' }));
  await expect(createRoom()).rejects.toThrow('503');
});

it('rejects malformed room and ICE payloads before connecting', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://peer.test' } });
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ roomId: '../another-path' }))
    .mockResolvedValueOnce(Response.json({ iceServers: [{ urls: 123 }] })));
  await expect(createRoom()).rejects.toThrow('Invalid room');
  await expect(getIceServers()).rejects.toThrow('Invalid ICE');
});
