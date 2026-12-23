import { create } from 'zustand';
import type { PeerConnectionState, ErrorCode } from '../types/signaling';

interface ConnectionState {
  peerState: PeerConnectionState;
  roomId: string | null;
  isInitiator: boolean;
  dataChannel: RTCDataChannel | null;
  signalingOnline: boolean;
  fallback: boolean;
  error: { code: ErrorCode; message: string } | null;
}

export const initialConnection: ConnectionState = {
  peerState: 'idle', roomId: null, isInitiator: false, dataChannel: null,
  signalingOnline: false, fallback: false, error: null,
};

export const useConnectionStore = create<ConnectionState>(() => initialConnection);
