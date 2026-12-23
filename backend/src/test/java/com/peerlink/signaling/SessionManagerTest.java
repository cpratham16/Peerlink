package com.peerlink.signaling;

import com.peerlink.room.RoomResponse;
import org.junit.jupiter.api.*;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.server.ResponseStatusException;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SessionManagerTest {
    final Clock clock = mock(Clock.class);
    final SessionManager sessions = new SessionManager(clock);
    final RoomResponse room = sessions.createRoom();
    final String receiver = UUID.randomUUID().toString();

    static WebSocketSession socket(String id) {
        var s = mock(WebSocketSession.class);
        when(s.getId()).thenReturn(id);
        when(s.isOpen()).thenReturn(true);
        return s;
    }

    private Map<String, Object> join(String id, String role, String token) {
        return sessions.handle(id, new SignalingMessage("join", room.roomId(), role, token,
                null, null, null, false, 0)).getFirst().body();
    }

    @BeforeEach void start() {
        for (String id : List.of("a", "b", "c")) assertTrue(sessions.register(socket(id)));
        assertEquals("joined", join("a", "sender", room.ownerToken()).get("type"));
    }

    @Test void only_one_concurrent_receiver_wins() throws Exception {
        var start = new CountDownLatch(1);
        try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var b = executor.submit(() -> { start.await(); return join("b", "receiver", receiver); });
            var c = executor.submit(() -> { start.await(); return join("c", "receiver", UUID.randomUUID().toString()); });
            start.countDown();
            var result = List.of(b.get(), c.get());
            assertEquals(1, result.stream().filter(m -> "joined".equals(m.get("type"))).count());
            assertEquals(1, result.stream().filter(m -> "ROOM_FULL".equals(m.get("code"))).count());
        }
    }

    @Test void duplicate_join_and_reconnect_keep_identity_and_exclude_strangers() {
        var first = join("b", "receiver", receiver);
        assertEquals(first, join("b", "receiver", receiver));
        assertEquals("SLOT_BUSY", join("c", "receiver", receiver).get("code"));
        assertEquals(1, sessions.unregister("b").size());
        assertTrue(sessions.unregister("b").isEmpty());
        assertEquals("ROOM_FULL", join("c", "receiver", UUID.randomUUID().toString()).get("code"));
        assertEquals(first.get("peerId"), join("c", "receiver", receiver).get("peerId"));
    }

    @Test void expires_sender_lease_even_before_cleanup() {
        sessions.unregister("a");
        when(clock.millis()).thenReturn(90000L);
        assertFalse(sessions.exists(room.roomId()));
        assertEquals("INVALID_ROOM", join("c", "sender", room.ownerToken()).get("code"));
    }

    @Test void heartbeat_protects_live_rooms_and_public_lookups_do_not_extend_unused_rooms() {
        var unused = sessions.createRoom();
        for (long time = 10000; time <= 1800000; time += 10000) {
            when(clock.millis()).thenReturn(time);
            sessions.exists(unused.roomId());
            sessions.handle("a", new SignalingMessage("ping", room.roomId(), null, null, null, null, null, false, 0));
            assertTrue(sessions.staleSockets().stream().noneMatch(s -> "a".equals(s.getId())));
        }
        assertTrue(sessions.exists(room.roomId()));
        assertFalse(sessions.exists(unused.roomId()));
        assertEquals(2, sessions.staleSockets().size());
    }

    @Test void capacity_recovers_after_expiry() {
        for (int i = 1; i < 1024; i++) sessions.createRoom();
        assertEquals(429, assertThrows(ResponseStatusException.class, sessions::createRoom).getStatusCode().value());
        when(clock.millis()).thenReturn(1800001L);
        sessions.staleSockets();
        assertNotNull(sessions.createRoom());
    }
}
