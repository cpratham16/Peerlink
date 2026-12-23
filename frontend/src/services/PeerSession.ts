import { initialConnection, useConnectionStore } from '../store/useConnectionStore';
import { useTransferStore } from '../store/useTransferStore';
import type { ErrorCode, RoomAccess, SignalingMessage } from '../types/signaling';
import { getIceServers } from './Api';
import { onDataChannelMessage, pauseCurrentTransfer } from './ReceiverService';
import { SignalingService } from './SignalingService';

const update = useConnectionStore.setState;

// One owner of timers, signaling and RTC callbacks for a single room visit.
export class PeerSession {
  private readonly access: RoomAccess;
  private readonly signal: SignalingService;
  private pc?: RTCPeerConnection;
  private channel?: RTCDataChannel;
  private servers: RTCIceServer[] = [];
  private generation = 0;
  private paired = false;
  private closed = false;
  private signalFailure?: ErrorCode;
  private serversFetchedAt = 0;
  private restarts = 0;
  private deadline?: number;
  private grace?: number;
  private candidates: RTCIceCandidateInit[] = [];
  private messages = Promise.resolve();
  private incoming = Promise.resolve();

  constructor(access: RoomAccess) {
    this.access = access;
    this.signal = new SignalingService(access, {
      live: () => this.live(),
      offline: () => {
        update({ signalingOnline: false });
        this.waitForPeer();
      },
      failed: code => this.fail(code),
      message: msg => {
        this.messages = this.messages.then(() => this.receive(msg)).catch(() => this.restart());
      },
    });
  }

  async start() {
    update({ ...initialConnection, roomId: this.access.roomId,
      isInitiator: this.access.role === 'sender', peerState: 'connecting' });
    try {
      const { iceServers, fallback } = await getIceServers();
      if (this.closed) return;
      this.servers = iceServers;
      this.serversFetchedAt = Date.now();
      update({ fallback });
      this.signal.connect();
    } catch {
      if (!this.closed) this.fail('GENERIC_ERROR');
    }
  }

  private live() {
    return this.channel?.readyState === 'open' && this.pc?.connectionState === 'connected';
  }

  private waitForPeer() {
    this.paired = false;
    window.clearTimeout(this.deadline);
    if (!this.live()) update({ peerState: 'reconnecting' });
    this.deadline = window.setTimeout(() => this.fail('WS_CLOSED'), 95000);
  }

  private async receive(msg: SignalingMessage) {
    if (this.closed || msg.generation < this.generation) return;
    switch (msg.type) {
      case 'joined':
        update({ signalingOnline: true });
        if (!this.live()) {
          update({ peerState: this.generation ? 'reconnecting' : 'waiting' });
          if (!this.generation) {
            window.clearTimeout(this.deadline);
            this.deadline = window.setTimeout(() => this.fail('PARTNER_LEFT'), 30 * 60000);
          }
        }
        return;
      case 'ended': return this.fail('PARTNER_LEFT');
      case 'peer-offline': return this.waitForPeer();
      case 'paired':
        this.generation = msg.generation;
        this.paired = true;
        window.clearTimeout(this.deadline);
        if (msg.live) {
          if (!this.live()) return this.restart();
          update({ peerState: 'connected' });
          return;
        }
        return this.negotiate();
    }
    const pc = this.pc;
    if (!pc || !this.paired || msg.generation !== this.generation) return;
    if (msg.type === 'ice-candidate' && msg.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(msg.candidate);
      else if (this.candidates.length < 128) this.candidates.push(msg.candidate);
      else this.restart();
    }
    if ((msg.type === 'offer' || msg.type === 'answer') && msg.sdp) {
      await pc.setRemoteDescription({ type: msg.type, sdp: msg.sdp });
      if (pc !== this.pc) return;
      for (const candidate of this.candidates.splice(0)) await pc.addIceCandidate(candidate);
      if (msg.type === 'offer' && pc === this.pc) {
        await pc.setLocalDescription(await pc.createAnswer());
        if (pc === this.pc) this.send('answer', { sdp: pc.localDescription?.sdp });
      }
    }
  }

  private send(type: string, fields = {}) {
    return this.signal.send({ type, generation: this.generation, ...fields });
  }

  private async negotiate() {
    this.releasePeer();
    update({ peerState: this.restarts ? 'reconnecting' : 'connecting', dataChannel: null });
    this.deadline = window.setTimeout(() => this.restart(), 25000);
    // A room can outlive its first set of relay credentials.
    if (Date.now() - this.serversFetchedAt >= 60000) {
      const result = await getIceServers();
      if (this.closed || !this.paired) return;
      this.servers = result.iceServers;
      this.serversFetchedAt = Date.now();
      update({ fallback: result.fallback });
    }
    const pc = new RTCPeerConnection({ iceServers: this.servers, bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' });
    this.pc = pc;
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && pc === this.pc && this.paired) this.send('ice-candidate', { candidate: candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      window.clearTimeout(this.grace);
      if (pc.connectionState === 'failed') this.restart();
      if (pc.connectionState === 'disconnected') {
        update({ peerState: 'reconnecting' });
        this.grace = window.setTimeout(() => this.restart(), 5000);
      }
      if (this.live()) update({ peerState: 'connected' });
    };
    if (this.access.role === 'sender') {
      this.attach(pc, pc.createDataChannel('peerlink-data'));
      await pc.setLocalDescription(await pc.createOffer());
      if (pc === this.pc) this.send('offer', { sdp: pc.localDescription?.sdp });
    } else {
      pc.ondatachannel = ({ channel }) => this.attach(pc, channel);
    }
  }

  private attach(pc: RTCPeerConnection, channel: RTCDataChannel) {
    if (pc !== this.pc || this.channel || channel.label !== 'peerlink-data') {
      channel.close();
      return;
    }
    this.channel = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 256 * 1024;
    // Install the listener before the first frame, independently of React render timing.
    channel.onmessage = event => {
      if (this.channel !== channel) return;
      this.incoming = this.incoming.then(() => onDataChannelMessage(event));
    };
    channel.onclose = channel.onerror = () => {
      if (channel === this.channel) this.restart();
    };
    const opened = () => {
      if (channel !== this.channel) return;
      window.clearTimeout(this.deadline);
      this.restarts = 0;
      this.send('connected');
      update({ peerState: 'connected', dataChannel: channel, error: null });
    };
    channel.onopen = opened;
    if (channel.readyState === 'open') opened();
  }

  private restart() {
    if (this.closed) return;
    if (!this.paired) {
      if (!this.live()) {
        if (this.signalFailure) return this.fail(this.signalFailure);
        update({ peerState: 'reconnecting', dataChannel: null });
      }
      return;
    }
    if (++this.restarts > 2) return this.fail('ICE_FAILED');
    this.releasePeer();
    this.waitForPeer();
    update({ dataChannel: null });
    this.send('restart');
  }

  private releasePeer() {
    window.clearTimeout(this.grace);
    window.clearTimeout(this.deadline);
    const pc = this.pc;
    const channel = this.channel;
    this.pc = undefined;
    this.channel = undefined;
    this.candidates = [];
    if (channel) {
      channel.onopen = channel.onclose = channel.onerror = channel.onmessage = null;
      channel.close();
    }
    if (pc) {
      pc.onconnectionstatechange = pc.onicecandidate = pc.ondatachannel = null;
    }
    pc?.close();
    if (channel) {
      this.incoming = this.incoming.then(async () => {
        const state = useTransferStore.getState();
        const active = state.queue.find(item => item.id === state.activeTransferId);
        if (active?.direction === 'receive' && active.status === 'transferring') {
          await pauseCurrentTransfer();
        }
      }).catch(() => useTransferStore.getState().failTransfer('Unable to save interrupted transfer'));
    }
  }

  private fail(code: ErrorCode) {
    if (this.closed) return;
    if (code !== 'PARTNER_LEFT' && this.live()) {
      // A signaling outage must not interrupt an established direct transfer.
      this.signalFailure = code;
      this.signal.close();
      this.paired = false;
      window.clearTimeout(this.deadline);
      update({ signalingOnline: false, peerState: 'connected' });
      return;
    }
    this.close();
    update({ peerState: 'failed', signalingOnline: false, dataChannel: null, error: { code, message: code } });
  }

  close(leave = false) {
    if (leave) this.send('leave');
    this.closed = true;
    this.signal.close();
    this.releasePeer();
  }
}
