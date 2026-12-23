import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SignalingService } from './SignalingService';

class Socket {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor() { Socket.instances.push(this); }
  receive(type: string, code?: string) {
    this.onmessage?.({ data: JSON.stringify({ roomId: 'room', generation: 1, type, code }) });
  }
}

function setup() {
  const events = { message: vi.fn(), offline: vi.fn(), failed: vi.fn(), live: () => true };
  const access = { roomId: 'room', role: 'sender' as const, token: 'private' };
  const signal = new SignalingService(access, events);
  signal.connect();
  const first = Socket.instances[0];
  first.onopen?.();
  return { signal, first, events, access };
}

beforeEach(() => {
  vi.useFakeTimers();
  Socket.instances = [];
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', { origin: 'https://peer.test' });
  vi.stubGlobal('WebSocket', Socket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('rejoins with the same capability and ignores stale callbacks', () => {
  const { first, signal, events, access } = setup();
  first.receive('joined');
  const staleClose = first.onclose;
  const staleMessage = first.onmessage;
  first.onclose?.();
  vi.advanceTimersByTime(500);
  const second = Socket.instances[1];
  second.onopen?.();
  expect(JSON.parse(second.send.mock.calls[0][0])).toEqual({ ...access, type: 'join', live: true });
  second.receive('joined');
  staleClose?.();
  staleMessage?.({ data: JSON.stringify({ type: 'error', code: 'INVALID_ROOM' }) });
  expect(events.offline).toHaveBeenCalledTimes(1);
  expect(events.failed).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10000);
  expect(JSON.parse(second.send.mock.calls[1][0])).toEqual({ type: 'ping', roomId: 'room' });
  signal.close();
  expect(vi.getTimerCount()).toBe(0);
});

it('detects missing pongs and stops retries after a bounded outage', () => {
  const { first, events } = setup();
  first.receive('joined');
  vi.advanceTimersByTime(40000);
  expect(first.close).toHaveBeenCalled();
  vi.advanceTimersByTime(240000);
  expect(events.failed).toHaveBeenCalledExactlyOnceWith('WS_CLOSED');
  expect(vi.getTimerCount()).toBe(0);
});

it('stops retrying a rejected invite and cancels scheduled work on teardown', () => {
  const { first, events, signal } = setup();
  first.receive('error', 'ROOM_FULL');
  expect(events.failed).toHaveBeenCalledExactlyOnceWith('ROOM_FULL');
  expect(vi.getTimerCount()).toBe(0);
  signal.connect();
  Socket.instances[1].onclose?.();
  signal.close();
  vi.advanceTimersByTime(240000);
  expect(Socket.instances).toHaveLength(2);
});
