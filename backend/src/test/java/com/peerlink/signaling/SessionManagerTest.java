package com.peerlink.signaling;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.socket.WebSocketSession;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class SessionManagerTest {

    private SessionManager sessionManager;

    @BeforeEach
    void setUp() {
        sessionManager = new SessionManager();
    }

    @Test
    void register_and_retrieve_session() {
        WebSocketSession session = mock(WebSocketSession.class);
        sessionManager.register("peer1", session);
        assertEquals(session, sessionManager.getSession("peer1"));
    }

    @Test
    void unregister_removes_session() {
        WebSocketSession session = mock(WebSocketSession.class);
        sessionManager.register("peer1", session);
        sessionManager.unregister("peer1");
        assertNull(sessionManager.getSession("peer1"));
    }

    @Test
    void create_room_sets_IDLE_state() {
        SessionManager.Room room = sessionManager.createRoom("room1", "peer1");
        assertEquals(SignalingState.IDLE, room.state);
        assertEquals("peer1", room.initiatorPeerId);
        assertNotNull(sessionManager.getRoom("room1"));
    }

    @Test
    void join_room_adds_receiver() {
        sessionManager.createRoom("room1", "peer1");
        boolean joined = sessionManager.joinRoom("room1", "peer2");
        assertTrue(joined);
        assertTrue(sessionManager.joinRoom("room1", "peer2"));
        assertEquals(List.of("peer2"), sessionManager.getRoom("room1").receiverPeerIds);
        assertEquals("peer1", sessionManager.getRoom("room1").initiatorPeerId);
    }

    @Test
    void cleanup_removes_stale_rooms() {
        SessionManager.Room room = sessionManager.createRoom("stale-room", "peer1");
        room.lastActivity = Instant.now().minusSeconds(31 * 60); // 31 mins ago
        sessionManager.cleanupStaleRooms();
        assertNull(sessionManager.getRoom("stale-room"));
    }

    @Test
    void cleanup_keeps_active_rooms() {
        SessionManager.Room room = sessionManager.createRoom("active-room", "peer1");
        room.lastActivity = Instant.now().minusSeconds(5 * 60); // 5 mins ago
        sessionManager.cleanupStaleRooms();
        assertNotNull(sessionManager.getRoom("active-room"));
    }
}
