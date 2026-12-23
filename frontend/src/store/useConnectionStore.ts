import { create } from 'zustand';
import type { PeerConnectionState, SignalingStateType, ErrorCode } from '../types/signaling';

interface ConnectionStore {
  peerState: PeerConnectionState;
  signalingState: SignalingStateType;
  roomId: string | null;
  peerId: string | null;
  remotePeerId: string | null;
  isInitiator: boolean;
  dataChannel: RTCDataChannel | null;
  error: { code: ErrorCode; message: string } | null;

  setRoomId: (id: string) => void;
  setPeerId: (id: string) => void;
  setRemotePeerId: (id: string) => void;
  setIsInitiator: (val: boolean) => void;
  setPeerState: (state: PeerConnectionState) => void;
  setSignalingState: (state: SignalingStateType) => void;
  setDataChannel: (dc: RTCDataChannel) => void;
  setError: (error: { code: ErrorCode; message: string } | null) => void;
  reset: () => void;
}

export const useConnectionStore = create<ConnectionStore>((set) => ({
  peerState: 'idle',
  signalingState: 'IDLE',
  roomId: null,
  peerId: null,
  remotePeerId: null,
  isInitiator: false,
  dataChannel: null,
  error: null,

  setRoomId: (roomId) => set({ roomId }),
  setPeerId: (peerId) => set({ peerId }),
  setRemotePeerId: (remotePeerId) => set({ remotePeerId }),
  setIsInitiator: (isInitiator) => set({ isInitiator }),
  setPeerState: (peerState) => set({ peerState }),
  setSignalingState: (signalingState) => set({ signalingState }),
  setDataChannel: (dataChannel) => set({ dataChannel }),
  setError: (error) => set({ error }),
  reset: () => set({
    peerState: 'idle',
    signalingState: 'IDLE',
    roomId: null,
    peerId: null,
    remotePeerId: null,
    isInitiator: false,
    dataChannel: null,
    error: null,
  })
}));
