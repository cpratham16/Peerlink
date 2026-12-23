import { useRef, useCallback } from 'react';
import { useConnectionStore } from '../store/useConnectionStore';
import type { SignalingService } from '../services/SignalingService';
import type { SignalingMessage, IceServersResponse } from '../types/signaling';

export function useWebRTC(signalingService: SignalingService, onLog?: (msg: string) => void) {
  // For receivers: single RTCPeerConnection to the initiator
  // For initiators: one RTCPeerConnection per receiver, keyed by receiver peerId
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const makingOffer = useRef(false);
  const ignoreOffer = useRef(false);
  
  const { setPeerState, setDataChannel, setError, setPeerId } = useConnectionStore();
  
  const iceCheckingTimerRef = useRef<number | null>(null);
  const remoteIceCandidatesQueue = useRef<RTCIceCandidateInit[]>([]);
  // Per-peer ICE candidate queue for multi-receiver (keyed by peerId)
  const perPeerIceQueue = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  // Cached ICE servers from the first fetch
  const cachedIceServersRef = useRef<RTCIceServer[] | null>(null);

  /**
   * Creates a new RTCPeerConnection for a specific remote peer.
   * Used by the initiator to spin up one connection per receiver.
   */
  const createPeerConnection = useCallback(async (
    roomId: string,
    remotePeerId: string,
    isInitiator: boolean
  ): Promise<RTCPeerConnection> => {
    const iceServers = cachedIceServersRef.current || [];
    const pc = new RTCPeerConnection({ iceServers });

    pc.onnegotiationneeded = async () => {
      try {
        makingOffer.current = true;
        await pc.setLocalDescription();
        signalingService.send({
          type: 'offer',
          sdp: pc.localDescription?.sdp,
          roomId,
          targetId: remotePeerId,
        });
      } finally {
        makingOffer.current = false;
      }
    };

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        signalingService.send({
          type: 'ice-candidate',
          candidate: {
            candidate: candidate.candidate,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex,
          },
          roomId,
          targetId: remotePeerId,
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        onLog?.(`Connected to peer ${remotePeerId}`);
        setPeerState('connected');
      } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        onLog?.(`Peer ${remotePeerId} disconnected`);
      }
    };

    if (isInitiator) {
      // Initiator creates the DataChannel
      const dc = pc.createDataChannel('peerlink-data');
      dc.binaryType = 'arraybuffer';
      dc.bufferedAmountLowThreshold = 256 * 1024;
      dc.onopen = () => {
        onLog?.(`DataChannel open for ${remotePeerId} ✓`);
        setDataChannel(dc);
        setPeerState('connected');
      };
    } else {
      // Receiver gets the DataChannel via ondatachannel
      pc.ondatachannel = (event) => {
        event.channel.binaryType = 'arraybuffer';
        event.channel.bufferedAmountLowThreshold = 256 * 1024;
        setDataChannel(event.channel);
        event.channel.onopen = () => {
          onLog?.('DataChannel open ✓');
          setPeerState('connected');
        };
      };
    }

    return pc;
  }, [signalingService, setPeerState, setDataChannel, onLog]);

  const handleSignalingMessage = useCallback(async (msg: SignalingMessage) => {
    if (msg.type === 'welcome') {
      if (msg.peerId) setPeerId(msg.peerId);
      return;
    }

    if (msg.type === 'peer-disconnected') {
      onLog?.('Peer disconnected');
      setPeerState('disconnected');
      setError({ code: 'PARTNER_LEFT', message: 'Partner left the room' });
      return;
    }

    if (msg.type === 'error') {
      onLog?.(`Error: ${msg.message}`);
      setError({ code: 'GENERIC_ERROR', message: msg.message || 'Signaling error' });
      return;
    }

    if (msg.type === 'join' || msg.type === 'peer-joined') {
      const { isInitiator, roomId } = useConnectionStore.getState();

      if (isInitiator && msg.peerId && roomId) {
        // A new receiver has joined — spin up a dedicated connection for them
        const receiverPeerId = msg.peerId;
        onLog?.(`New receiver joined: ${receiverPeerId}. Creating dedicated connection...`);

        if (!peerConnectionsRef.current.has(receiverPeerId)) {
          const pc = await createPeerConnection(roomId, receiverPeerId, true);
          peerConnectionsRef.current.set(receiverPeerId, pc);
        }
      }
      return;
    }

    // For offer/answer/ice, route to the correct RTCPeerConnection using peerId (sender)
    const { isInitiator } = useConnectionStore.getState();

    // Pick the correct PC: initiator uses the per-receiver map; receiver uses single pcRef
    let pc: RTCPeerConnection | null = null;
    if (isInitiator && msg.peerId) {
      pc = peerConnectionsRef.current.get(msg.peerId) ?? null;
    } else {
      pc = pcRef.current;
    }

    if (!pc) return;

    const polite = !isInitiator;
    const offerCollision = msg.type === 'offer' && (makingOffer.current || pc.signalingState !== 'stable');

    ignoreOffer.current = !polite && offerCollision;
    if (ignoreOffer.current) {
      onLog?.('Ignoring colliding offer (impolite peer)');
      return;
    }

    if (msg.type === 'offer' || msg.type === 'answer') {
      if (msg.sdp) {
        if (offerCollision) {
          onLog?.('Rollback local description (polite peer)');
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription({ type: msg.type as any, sdp: msg.sdp });

        // Flush queued ICE candidates for this sender
        const queueKey = msg.peerId || 'default';
        const queued = perPeerIceQueue.current.get(queueKey) ?? [];
        while (queued.length > 0) {
          const candidate = queued.shift()!;
          await pc.addIceCandidate(candidate).catch((e: any) => onLog?.(`Queued ICE error: ${e.message}`));
        }
        perPeerIceQueue.current.set(queueKey, queued);

        if (msg.type === 'offer') {
          await pc.setLocalDescription();
          signalingService.send({
            type: 'answer',
            sdp: pc.localDescription?.sdp,
            roomId: msg.roomId,
            targetId: msg.peerId,  // reply directly to the sender
          });
        }
      }
    } else if (msg.type === 'ice-candidate') {
      try {
        if (msg.candidate) {
          if (!pc.remoteDescription) {
            const queueKey = msg.peerId || 'default';
            const queue = perPeerIceQueue.current.get(queueKey) ?? [];
            queue.push(msg.candidate as RTCIceCandidateInit);
            perPeerIceQueue.current.set(queueKey, queue);
            onLog?.('Queuing ICE candidate (no remote description yet)');
          } else {
            await pc.addIceCandidate(msg.candidate);
          }
        }
      } catch (err) {
        if (!ignoreOffer.current) throw err;
      }
    }
  }, [signalingService, setPeerId, setPeerState, setError, createPeerConnection, onLog]);

  const initConnection = useCallback(async (roomIdParam: string, asInitiator: boolean) => {
    try {
      setPeerState('connecting');
      onLog?.('Fetching TURN credentials...');
      const response = await fetch('/api/turn-credentials');
      const { iceServers } = await response.json() as IceServersResponse;
      cachedIceServersRef.current = iceServers;
      onLog?.(`Received ${iceServers.length} ICE server(s)`);

      if (!asInitiator) {
        // Receiver: single RTCPeerConnection back to the initiator
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;

        pc.onnegotiationneeded = async () => {
          try {
            makingOffer.current = true;
            await pc.setLocalDescription();
            signalingService.send({
              type: 'offer',
              sdp: pc.localDescription?.sdp,
              roomId: roomIdParam,
            });
          } finally {
            makingOffer.current = false;
          }
        };

        pc.onicecandidate = ({ candidate }) => {
          if (candidate) {
            signalingService.send({
              type: 'ice-candidate',
              candidate: {
                candidate: candidate.candidate,
                sdpMid: candidate.sdpMid,
                sdpMLineIndex: candidate.sdpMLineIndex,
              },
              roomId: roomIdParam,
            });
          }
        };

        pc.onicegatheringstatechange = () => {
          onLog?.(`ICE gathering state: ${pc.iceGatheringState}`);
        };

        pc.oniceconnectionstatechange = () => {
          if (pc.iceConnectionState === 'checking') {
            if (iceCheckingTimerRef.current) clearTimeout(iceCheckingTimerRef.current);
            iceCheckingTimerRef.current = window.setTimeout(() => {
              if (pc.iceConnectionState === 'checking') {
                onLog?.('ICE connection timed out (30s)');
                setPeerState('failed');
                setError({ code: 'ICE_FAILED', message: 'Connection timed out' });
              }
            }, 30000);
          } else {
            if (iceCheckingTimerRef.current) {
              clearTimeout(iceCheckingTimerRef.current);
              iceCheckingTimerRef.current = null;
            }
            if (pc.iceConnectionState === 'failed') {
              onLog?.('ICE connection failed');
              setPeerState('failed');
              setError({ code: 'ICE_FAILED', message: 'Connection failed' });
            }
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') setPeerState('connected');
          else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') setPeerState('disconnected');
        };

        pc.ondatachannel = (event) => {
          event.channel.binaryType = 'arraybuffer';
          event.channel.bufferedAmountLowThreshold = 256 * 1024;
          setDataChannel(event.channel);
          event.channel.onopen = () => {
            onLog?.('DataChannel open ✓');
            setPeerState('connected');
          };
        };
      }
      // For initiator: connections are created on-demand in handleSignalingMessage
      // when each receiver's 'join' notification arrives.

    } catch (err: any) {
      onLog?.(`Error: ${err.message || 'Failed to initialize'}`);
      setPeerState('failed');
      setError({ code: 'GENERIC_ERROR', message: err.message || 'Failed to initialize' });
    }
  }, [signalingService, setPeerState, setError, setDataChannel, createPeerConnection, onLog]);

  const disconnect = useCallback(() => {
    // Close all per-receiver connections
    peerConnectionsRef.current.forEach((pc) => pc.close());
    peerConnectionsRef.current.clear();
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    const { dataChannel, reset } = useConnectionStore.getState();
    if (dataChannel) {
      dataChannel.close();
    }
    signalingService.close();
    reset();
  }, [signalingService]);

  const sendMessage = useCallback((data: string | Blob | ArrayBuffer | ArrayBufferView) => {
    const { dataChannel } = useConnectionStore.getState();
    if (dataChannel && dataChannel.readyState === 'open') {
      dataChannel.send(data as any);
    }
  }, []);

  return { initConnection, disconnect, sendMessage, handleSignalingMessage };
}
