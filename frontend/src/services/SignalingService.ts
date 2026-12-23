import { useConnectionStore } from '../store/useConnectionStore';
import type { SignalingMessage } from '../types/signaling';

export class SignalingService {
  private ws: WebSocket | null = null;
  private messageHandlers: Set<(msg: SignalingMessage) => void> = new Set();
  private onLog?: (msg: string) => void;

  constructor(onLog?: (msg: string) => void) {
    this.onLog = onLog;
  }

  connect(wsUrl: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        resolve();
        return;
      }

      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      this.ws.onopen = () => {
        this.onLog?.('WS connected');
        resolve();
      };

      this.ws.onerror = (e) => reject(e);

      socket.onclose = () => {
        reject(new Error('Signaling connection closed'));
        if (socket !== this.ws) return;
        const store = useConnectionStore.getState();
        if (store.peerState !== 'connected') {
          store.setPeerState('disconnected');
          store.setError({ code: 'WS_CLOSED', message: 'Signaling disconnected' });
          this.onLog?.('WS closed - signaling disconnected');
        } else {
          this.onLog?.('WS closed (DataChannel remains open)');
        }
        this.ws = null;
      };

      this.ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data) as SignalingMessage;
          this.messageHandlers.forEach(handler => handler(msg));
        } catch (err) {
          console.error('Failed to parse signaling message', err);
        }
      };
    });
  }

  send(msg: Partial<SignalingMessage>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      if (msg.type === 'ice-candidate') {
         this.onLog?.(`ICE candidate sent`);
      } else {
         this.onLog?.(`${msg.type && msg.type.charAt(0).toUpperCase() + msg.type.slice(1)} sent`);
      }
      this.ws.send(JSON.stringify(msg));
    }
  }

  onMessage(handler: (msg: SignalingMessage) => void): () => void {
    this.messageHandlers.add(handler);
    return () => { this.messageHandlers.delete(handler); };
  }

  close(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}
