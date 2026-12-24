package com.peerlink.signaling;

import com.peerlink.room.RoomResponse;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;

import java.time.Clock;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Single-instance registry. All membership and transition decisions are atomic.
 * The handler performs socket I/O only after the registry lock is released. */
@Component
public class SessionManager {
    private static final long LEASE = TimeUnit.SECONDS.toMillis(90);
    private static final long IDLE = TimeUnit.MINUTES.toMillis(30);
    private static final int MAX_ROOMS = 1024, MAX_SOCKETS = 2048;
    private final Map<String, Room> rooms = new HashMap<>();
    private final Map<String, Peer> peers = new HashMap<>();
    private final Clock clock;

    public SessionManager() { this(Clock.systemUTC()); }
    SessionManager(Clock clock) { this.clock = clock; }

    private static String id() { return UUID.randomUUID().toString(); }

    private static class Slot {
        final String id = id();
        final String token;
        Peer peer;
        long deadline;
        boolean live;
        Slot(String token) { this.token = token; }
    }

    private static class Room {
        final String id = id();
        final Slot sender = new Slot(id());
        Slot receiver;
        SignalingState state = SignalingState.WAITING;
        long generation;

        Room(long now) { sender.deadline = now + IDLE; }

        boolean expired(long now) {
            return (sender.peer == null && now >= sender.deadline)
                    || (receiver != null && receiver.peer == null && now >= receiver.deadline);
        }
    }

    private static class Peer {
        final WebSocketSession socket;
        Room room;
        Slot slot;
        long seen, window;
        int messages;

        Peer(WebSocketSession socket, long now) {
            this.socket = new ConcurrentWebSocketSessionDecorator(socket, 5000, 128 * 1024);
            seen = window = now;
        }
    }

    record Delivery(WebSocketSession socket, Map<String, Object> body) {}
    private static Delivery to(Peer peer, String type, Object... fields) {
        Map<String, Object> body = new HashMap<>();
        body.put("type", type);
        if (peer.room != null) {
            body.put("roomId", peer.room.id);
            body.put("generation", peer.room.generation);
        }
        for (int i = 0; i < fields.length; i += 2) body.put((String) fields[i], fields[i + 1]);
        return new Delivery(peer.socket, body);
    }

    private long rejections;

    public synchronized int roomCount() { return rooms.size(); }
    public synchronized int socketCount() { return peers.size(); }
    public synchronized long rejections() { return rejections; }

    private List<Delivery> error(Peer peer, String code) {
        rejections++;
        return List.of(to(peer, "error", "code", code));
    }

    public synchronized RoomResponse createRoom() {
        if (rooms.size() >= MAX_ROOMS) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        Room room = new Room(clock.millis());
        rooms.put(room.id, room);
        return new RoomResponse(room.id, "/receive/" + room.id, room.sender.token);
    }

    public synchronized boolean exists(String roomId) {
        Room room = rooms.get(roomId);
        return room != null && !room.expired(clock.millis());
    }

    synchronized boolean register(WebSocketSession socket) {
        if (peers.size() >= MAX_SOCKETS) return false;
        peers.put(socket.getId(), new Peer(socket, clock.millis()));
        return true;
    }

    synchronized List<Delivery> handle(String socketId, SignalingMessage msg) {
        Peer peer = peers.get(socketId);
        if (peer == null) return List.of();
        long now = clock.millis();
        if (now - peer.window >= 10000) {
            peer.messages = 0;
            peer.window = now;
        }
        if (++peer.messages > 160) return error(peer, "RATE_LIMIT");
        if (msg == null || !msg.valid()) return error(peer, "INVALID_MESSAGE");
        if ("join".equals(msg.type())) return join(peer, msg, now);
        Room room = peer.room;
        if (room == null || !room.id.equals(msg.roomId()) || peer.slot.peer != peer)
            return error(peer, "FORBIDDEN");
        if (room.expired(now) || rooms.get(room.id) != room) return error(peer, "INVALID_ROOM");
        boolean owner = peer.slot == room.sender;
        Slot other = owner ? room.receiver : room.sender;
        if (msg.targetId() != null && (other == null || !other.id.equals(msg.targetId())))
            return error(peer, "FORBIDDEN");
        peer.seen = now;
        if ("ping".equals(msg.type())) return List.of(to(peer, "pong"));
        if ("leave".equals(msg.type())) {
            rooms.remove(room.id);
            peer.slot.peer = null;
            return other == null || other.peer == null ? List.of() : List.of(to(other.peer, "ended"));
        }
        if (other == null || other.peer == null) return error(peer, "PEER_OFFLINE");
        if (msg.generation() != room.generation) return error(peer, "STALE");
        SignalingState next = room.state.next(msg.type(), owner);
        if (next == null) return error(peer, "INVALID_TRANSITION");
        room.state = next;
        return switch (msg.type()) {
            case "connected" -> {
                peer.slot.live = true;
                yield List.of();
            }
            case "restart" -> pair(room, false);
            case "ice-candidate" -> List.of(to(other.peer, msg.type(), "peerId", peer.slot.id,
                    "candidate", msg.candidate()));
            default -> List.of(to(other.peer, msg.type(), "peerId", peer.slot.id, "sdp", msg.sdp()));
        };
    }

    private List<Delivery> join(Peer peer, SignalingMessage msg, long now) {
        Room room = rooms.get(msg.roomId());
        if (room == null || room.expired(now)) return error(peer, "INVALID_ROOM");
        boolean owner = "sender".equals(msg.role());
        if (peer.room != null) {
            if (peer.room != room || owner != (peer.slot == room.sender)
                    || !peer.slot.token.equals(msg.token()) || peer.slot.peer != peer)
                return error(peer, "FORBIDDEN");
            return List.of(to(peer, "joined", "peerId", peer.slot.id));
        }
        if (owner && !room.sender.token.equals(msg.token())) return error(peer, "FORBIDDEN");
        if (!owner && room.receiver == null) {
            if (room.sender.peer == null) return error(peer, "PEER_OFFLINE");
            room.receiver = new Slot(msg.token());
        }
        Slot slot = owner ? room.sender : room.receiver;
        if (!slot.token.equals(msg.token())) return error(peer, "ROOM_FULL");
        if (slot.peer != null) return error(peer, "SLOT_BUSY");
        peer.room = room;
        peer.slot = slot;
        peer.seen = now;
        slot.peer = peer;
        slot.live = msg.live() && slot.live;
        List<Delivery> result = new ArrayList<>();
        if (room.sender.peer != null && room.receiver != null && room.receiver.peer != null)
            result.addAll(pair(room, room.sender.live && room.receiver.live));
        result.addFirst(to(peer, "joined", "peerId", slot.id));
        return result;
    }

    private List<Delivery> pair(Room room, boolean keep) {
        room.generation++;
        room.state = keep ? SignalingState.CONNECTED : SignalingState.READY;
        room.sender.live = room.receiver.live = keep;
        return List.of(to(room.receiver.peer, "paired", "peerId", room.sender.id, "live", keep),
                to(room.sender.peer, "paired", "peerId", room.receiver.id, "live", keep));
    }

    synchronized List<Delivery> unregister(String socketId) {
        Peer peer = peers.remove(socketId);
        if (peer == null || peer.room == null || peer.slot.peer != peer) return List.of();
        Room room = peer.room;
        peer.slot.peer = null;
        peer.slot.deadline = clock.millis() + LEASE;
        if (rooms.get(room.id) != room) return List.of();
        room.state = SignalingState.WAITING;
        Slot other = peer.slot == room.sender ? room.receiver : room.sender;
        return other == null || other.peer == null ? List.of() : List.of(to(other.peer, "peer-offline"));
    }

    synchronized List<WebSocketSession> staleSockets() {
        long now = clock.millis();
        rooms.values().removeIf(room -> room.expired(now));
        return peers.values().stream().filter(p -> p.room == null ? now - p.seen >= 15000
                : now - p.seen >= 60000 || !rooms.containsKey(p.room.id)).map(p -> p.socket).toList();
    }
}
