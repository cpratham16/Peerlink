import { useCallback, useEffect, useRef } from 'react';
import { PeerSession } from '../services/PeerSession';
import { initialConnection, useConnectionStore } from '../store/useConnectionStore';
import type { RoomAccess } from '../types/signaling';

export function receiverAccess(roomId: string): RoomAccess {
  const key = 'peerlink:receiver:' + roomId;
  let token: string = crypto.randomUUID();
  try {
    token = sessionStorage.getItem(key) || token;
    sessionStorage.setItem(key, token);
  } catch {
    // Memory-only access still supports reconnect in this tab.
  }
  return { role: 'receiver', roomId, token };
}

export function useWebRTC() {
  const session = useRef<PeerSession | null>(null);
  const access = useRef<RoomAccess | null>(null);

  const connect = useCallback((next: RoomAccess) => {
    session.current?.close();
    access.current = next;
    session.current = new PeerSession(next);
    void session.current.start();
  }, []);

  const retry = useCallback(() => {
    if (access.current) connect(access.current);
  }, [connect]);

  const disconnect = useCallback((leave = false) => {
    session.current?.close(leave);
    session.current = null;
    useConnectionStore.setState(initialConnection);
  }, []);

  useEffect(() => () => disconnect(), [disconnect]);
  return { connect, retry, disconnect };
}
