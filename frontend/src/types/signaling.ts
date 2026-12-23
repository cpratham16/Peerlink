export type PeerConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'failed';
export type SignalingStateType = 'IDLE' | 'OFFERING' | 'ANSWERING' | 'CONNECTED' | 'DISCONNECTED';

export interface SignalingMessage {
  type: 'offer' | 'answer' | 'ice-candidate' | 'join' | 'peer-joined' | 'leave' | 'welcome' | 'error' | 'peer-disconnected' | 'connected';
  roomId?: string;
  peerId?: string;
  targetId?: string;
  sdp?: string;
  candidate?: RTCIceCandidateInit;
  code?: string;
  message?: string;
}

export interface IceServersResponse {
  iceServers: RTCIceServer[];
}

export type ErrorCode = 'ICE_FAILED' | 'WS_CLOSED' | 'INVALID_ROOM' | 'PARTNER_LEFT' | 'GENERIC_ERROR';
