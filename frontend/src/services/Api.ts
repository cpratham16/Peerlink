import type { IceServersResponse } from '../types/signaling';

export function endpoints(origin = window.location.origin, api = import.meta.env.VITE_API_URL, ws = import.meta.env.VITE_WS_URL) {
  const base = new URL(api || origin);
  if (!['http:', 'https:'].includes(base.protocol) || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('Expected an HTTP(S) origin for VITE_API_URL');
  }
  const socket = new URL(ws || base.origin.replace(/^http/, 'ws'));
  if (!['ws:', 'wss:'].includes(socket.protocol) || socket.hash) {
    throw new Error('Expected a WebSocket URL for VITE_WS_URL');
  }
  if (socket.pathname === '/') socket.pathname = '/ws/signal';
  return { api: base.origin + '/api', socket: socket.href };
}

async function request(path: string, method = 'GET'): Promise<unknown> {
  const response = await fetch(endpoints().api + path, {
    method,
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('PeerLink request failed (' + response.status + ')');
  return response.json();
}

export async function createRoom(): Promise<{ roomId: string; ownerToken: string }> {
  const data = await request('/rooms', 'POST');
  if (!data || typeof data !== 'object' || !('roomId' in data) ||
      typeof data.roomId !== 'string' || !/^[\w-]+$/.test(data.roomId)) {
    throw new Error('Invalid room response');
  }
  if (!('ownerToken' in data) || typeof data.ownerToken !== 'string' || !data.ownerToken) {
    throw new Error('Missing room credentials');
  }
  return { roomId: data.roomId, ownerToken: data.ownerToken };
}

function isIceServer(value: unknown): value is RTCIceServer {
  if (!value || typeof value !== 'object' || !('urls' in value)) return false;
  const urls = Array.isArray(value.urls) ? value.urls : [value.urls];
  return urls.length > 0 && urls.every(url => typeof url === 'string' && /^(stun|turn)s?:\S+$/.test(url))
    && (!('username' in value) || typeof value.username === 'string')
    && (!('credential' in value) || typeof value.credential === 'string');
}

export async function getIceServers(): Promise<IceServersResponse> {
  const data = await request('/turn-credentials');
  if (!data || typeof data !== 'object' || !('iceServers' in data) ||
      !Array.isArray(data.iceServers) || !data.iceServers.length || !data.iceServers.every(isIceServer)) {
    throw new Error('Invalid ICE server response');
  }
  return { iceServers: data.iceServers, fallback: 'fallback' in data && data.fallback === true };
}
