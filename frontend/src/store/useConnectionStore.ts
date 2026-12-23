import type { Sender } from '../services/TransferService';
import type { Receiver } from '../services/ReceiverService';
import { create } from 'zustand';
import type { PeerConnectionState, ErrorCode } from '../types/signaling';

interface ConnectionState {
  route: 'Direct' | 'Relayed' | null;
  peerState: PeerConnectionState;
  roomId: string | null;
  isInitiator: boolean;
  transfer: Sender | Receiver | null;
  signalingOnline: boolean;
  fallback: boolean;
  error: { code: ErrorCode; message: string } | null;
}

export const initialConnection: ConnectionState = {
  route: null, peerState: 'idle', roomId: null, isInitiator: false, transfer: null,
  signalingOnline: false, fallback: false, error: null,
};

export const useConnectionStore = create<ConnectionState>(() => initialConnection);
