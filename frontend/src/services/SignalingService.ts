import type { ErrorCode, RoomAccess, SignalingMessage } from '../types/signaling';
import { endpoints } from './Api';

interface Events {
  live(): boolean;
  message(msg: SignalingMessage): void;
  offline(): void;
  failed(code: ErrorCode): void;
}

const backoff = [500, 1000, 2000, 4000, 8000, 12000, 12000, 12000, 12000, 12000];

export class SignalingService {
  private socket?: WebSocket;
  private timer?: number;
  private heartbeat?: number;
  private failures = 0;
  private lastReply = 0;
  private joined = false;
  private readonly access: RoomAccess;
  private readonly events: Events;

  constructor(access: RoomAccess, events: Events) {
    this.access = access;
    this.events = events;
  }

  connect() {
    this.close();
    let socket: WebSocket;
    try {
      socket = new WebSocket(endpoints().socket);
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    this.timer = window.setTimeout(() => this.retry(), 10000);
    socket.onopen = () => {
      if (this.socket !== socket) return;
      socket.send(JSON.stringify({ type: 'join', ...this.access, live: this.events.live() }));
    };
    socket.onclose = socket.onerror = () => {
      if (this.socket === socket) this.retry();
    };
    socket.onmessage = event => {
      if (this.socket !== socket) return;
      let msg: SignalingMessage;
      try {
        msg = JSON.parse(event.data);
        if (!msg || typeof msg.type !== 'string') throw new Error();
      } catch {
        this.fail('GENERIC_ERROR');
        return;
      }
      if (msg.type === 'error') {
        switch (msg.code) {
          case 'STALE': return;
          case 'SLOT_BUSY': return this.retry();
          case 'PEER_OFFLINE':
            if (!this.joined) return this.retry();
            return this.events.message({ ...msg, type: 'peer-offline' });
          case 'ROOM_FULL': return this.fail('ROOM_FULL');
          case 'INVALID_ROOM': return this.fail('INVALID_ROOM');
          default: return this.fail('GENERIC_ERROR');
        }
      }
      if (msg.roomId !== this.access.roomId) return;
      if (msg.type === 'joined' && !this.joined) {
        window.clearTimeout(this.timer);
        this.joined = true;
        this.failures = 0;
        this.lastReply = Date.now();
        this.heartbeat = window.setInterval(() => {
          if (Date.now() - this.lastReply >= 35000) this.retry();
          else this.send({ type: 'ping' });
        }, 10000);
      }
      if (!this.joined) return;
      if (msg.type === 'pong') this.lastReply = Date.now();
      else this.events.message(msg);
    };
  }

  send(message: Record<string, unknown>) {
    if (!this.joined || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({ ...message, roomId: this.access.roomId }));
    return true;
  }

  private retry() {
    this.close();
    const delay = backoff[this.failures++];
    if (delay === undefined) return this.fail('WS_CLOSED');
    this.events.offline();
    this.timer = window.setTimeout(() => this.connect(), delay);
  }

  private fail(code: ErrorCode) {
    this.close();
    this.events.failed(code);
  }

  close() {
    window.clearTimeout(this.timer);
    window.clearInterval(this.heartbeat);
    const old = this.socket;
    this.socket = undefined;
    this.joined = false;
    if (old) {
      old.onclose = old.onerror = old.onopen = old.onmessage = null;
      old.close();
    }
  }
}
