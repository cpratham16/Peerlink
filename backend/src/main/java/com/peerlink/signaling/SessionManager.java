package com.peerlink.signaling;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.WebSocketSession;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

@Component
public class SessionManager {

    private static final Logger logger = LoggerFactory.getLogger(SessionManager.class);

    private final ConcurrentHashMap<String, WebSocketSession> peerSessions = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Room> rooms = new ConcurrentHashMap<>();

    public static class Room {
        public String id;
        public String initiatorPeerId;
        // Multiple receivers — one RTCPeerConnection per receiver
        public final List<String> receiverPeerIds = new CopyOnWriteArrayList<>();
        public SignalingState state = SignalingState.IDLE;
        public Instant lastActivity = Instant.now();

        public Room(String id, String initiatorPeerId) {
            this.id = id;
            this.initiatorPeerId = initiatorPeerId;
        }

        /** Returns all peer IDs in this room (initiator + all receivers). */
        public List<String> allPeerIds() {
            List<String> all = new CopyOnWriteArrayList<>();
            if (initiatorPeerId != null) all.add(initiatorPeerId);
            all.addAll(receiverPeerIds);
            return all;
        }
    }

    public void register(String peerId, WebSocketSession session) {
        peerSessions.put(peerId, session);
    }

    public void unregister(String peerId) {
        peerSessions.remove(peerId);
    }

    public WebSocketSession getSession(String peerId) {
        if (peerId == null) return null;
        return peerSessions.get(peerId);
    }

    public Room createRoom(String roomId, String peerId) {
        Room room = new Room(roomId, peerId);
        rooms.put(roomId, room);
        return room;
    }

    public boolean joinRoom(String roomId, String peerId) {
        Room room = rooms.get(roomId);
        if (room != null) {
            if (room.initiatorPeerId == null) {
                room.initiatorPeerId = peerId;
            } else if (!room.initiatorPeerId.equals(peerId) && !room.receiverPeerIds.contains(peerId)) {
                // Any number of receivers can join
                room.receiverPeerIds.add(peerId);
            }
            room.lastActivity = Instant.now();
            return true;
        }
        return false;
    }

    public Room getRoom(String roomId) {
        if (roomId == null) return null;
        Room room = rooms.get(roomId);
        if (room != null) {
            room.lastActivity = Instant.now();
        }
        return room;
    }

    public void updateRoomState(String roomId, SignalingState newState) {
        Room room = rooms.get(roomId);
        if (room != null) {
            room.state = newState;
            room.lastActivity = Instant.now();
        }
    }

    @Scheduled(fixedRate = 60000)
    public void cleanupStaleRooms() {
        Instant thirtyMinutesAgo = Instant.now().minusSeconds(30 * 60);
        int initialSize = rooms.size();
        
        rooms.entrySet().removeIf(entry -> {
            if (entry.getValue().lastActivity.isBefore(thirtyMinutesAgo)) {
                // Also clean up the associated peer sessions to prevent memory leak
                Room room = entry.getValue();
                if (room.initiatorPeerId != null) peerSessions.remove(room.initiatorPeerId);
                room.receiverPeerIds.forEach(peerSessions::remove);
                return true;
            }
            return false;
        });
        
        int evictedCount = initialSize - rooms.size();
        if (evictedCount > 0) {
            logger.info("Evicted {} stale rooms.", evictedCount);
        }
    }

    public ConcurrentHashMap<String, Room> getRooms() {
        return rooms;
    }
}
