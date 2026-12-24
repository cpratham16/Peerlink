export type PeerConnectionState = 'idle' | 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed';
export type ErrorCode = 'ICE_FAILED' | 'WS_CLOSED' | 'INVALID_ROOM' | 'PARTNER_LEFT' | 'GENERIC_ERROR' | 'ROOM_FULL' | 'STORAGE_UNAVAILABLE';

export interface RoomAccess {
  roomId: string;
  role: 'sender' | 'receiver';
  token: string;
}

export interface SignalingMessage {
  type: 'joined' | 'paired' | 'offer' | 'answer' | 'ice-candidate' | 'peer-offline' | 'ended' | 'error' | 'pong';
  generation: number;
  roomId?: string;
  peerId?: string;
  live?: boolean;
  sdp?: string;
  candidate?: RTCIceCandidateInit;
  code?: string;
}

export interface IceServersResponse {
  iceServers: RTCIceServer[];
  fallback: boolean;
}
