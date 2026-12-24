package com.peerlink.signaling;

import tools.jackson.databind.*;
import com.peerlink.room.RoomResponse;
import org.junit.jupiter.api.*;
import org.springframework.web.socket.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SignalingHandlerTest {
    final SessionManager sessions = new SessionManager();
    final ObjectMapper mapper = new ObjectMapper();
    final SignalingHandler handler = new SignalingHandler(sessions, mapper);
    final RoomResponse room = sessions.createRoom();
    final Map<String, WebSocketSession> sockets = new HashMap<>();
    final Map<String, List<JsonNode>> received = new HashMap<>();

    @BeforeEach void register() throws Exception {
        for (String id : List.of("sender", "receiver", "outsider")) {
            var socket = SessionManagerTest.socket(id);
            sockets.put(id, socket);
            received.put(id, new ArrayList<>());
            doAnswer(invocation -> {
                TextMessage message = invocation.getArgument(0);
                received.get(id).add(mapper.readTree(message.getPayload()));
                return null;
            }).when(socket).sendMessage(any(TextMessage.class));
            handler.afterConnectionEstablished(socket);
        }
    }

    JsonNode last(String id) { return received.get(id).getLast(); }

    void send(String id, String type, Object... fields) throws Exception {
        var msg = mapper.createObjectNode().put("roomId", room.roomId()).put("type", type).put("generation", 1);
        for (int i = 0; i < fields.length; i += 2) msg.set((String) fields[i], mapper.valueToTree(fields[i+1]));
        handler.handleMessage(sockets.get(id), new TextMessage(msg.toString()));
    }

    void pair() throws Exception {
        send("sender", "join", "role", "sender", "token", room.ownerToken());
        send("receiver", "join", "role", "receiver", "token", UUID.randomUUID().toString());
        assertEquals("paired", last("sender").path("type").asString());
        assertFalse(received.toString().contains(room.ownerToken()));
    }

    void assertError(String id, String code) {
        assertEquals(code, last(id).path("code").asString(), () -> last(id).toString());
    }

    @Test void concurrent_candidates_arrive_once_only_at_the_paired_socket() throws Exception {
        pair();
        received.get("receiver").clear();
        var expected = new HashSet<String>();
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(8)) {
            var results = new ArrayList<java.util.concurrent.Future<Void>>();
            for (int i = 0; i < 64; i++) {
                var value = "candidate:" + i;
                expected.add(value);
                results.add(pool.submit(() -> {
                    send("sender", "ice-candidate", "candidate", Map.of("candidate", value, "sdpMid", "0"));
                    return null;
                }));
            }
            for (var result : results) result.get(10, java.util.concurrent.TimeUnit.SECONDS);
        }
        var messages = received.get("receiver");
        assertEquals(expected.size(), messages.size());
        for (var message : messages) assertTrue(expected.remove(message.at("/candidate/candidate").asString()));
        assertTrue(expected.isEmpty());
        assertTrue(received.get("outsider").isEmpty());
    }

    @Test void owner_claim_requires_private_token() throws Exception {
        send("outsider", "join", "role", "sender", "token", room.roomId());
        assertError("outsider", "FORBIDDEN");
        send("receiver", "join", "role", "receiver", "token", UUID.randomUUID().toString());
        assertError("receiver", "PEER_OFFLINE");
        pair();
    }

    @Test void isolates_rooms_before_changing_state_and_enforces_roles() throws Exception {
        pair();
        var second = sessions.createRoom();
        send("outsider", "join", "roomId", second.roomId(), "role", "sender", "token", second.ownerToken());
        var outsideId = last("outsider").get("peerId").asString();
        send("outsider", "offer", "sdp", "offer");
        assertError("outsider", "FORBIDDEN");
        send("sender", "offer", "sdp", "offer", "targetId", outsideId);
        assertError("sender", "FORBIDDEN");
        send("receiver", "offer", "sdp", "offer");
        assertError("receiver", "INVALID_TRANSITION");
        send("receiver", "answer", "sdp", "answer");
        assertError("receiver", "INVALID_TRANSITION");
        send("sender", "offer", "sdp", "offer");
        assertEquals("offer", last("receiver").get("sdp").asString());
        assertEquals(received.get("sender").getFirst().get("peerId"), last("receiver").get("peerId"));
        send("receiver", "answer", "sdp", "answer");
        send("sender", "connected");
        send("receiver", "connected");
        send("sender", "ice-candidate", "candidate", Map.of("candidate", "candidate:1", "sdpMid", "0"));
        assertEquals("ice-candidate", last("receiver").get("type").asString());
        assertEquals(2, received.get("outsider").size());
    }

    @Test void stale_generation_and_unexpected_payloads_cannot_relay() throws Exception {
        pair();
        send("sender", "restart");
        send("sender", "offer", "sdp", "old");
        assertError("sender", "STALE");
        send("sender", "offer", "generation", 2, "sdp", "offer", "peerId", "fake");
        assertError("sender", "INVALID_MESSAGE");
        send("sender", "ice-candidate", "candidate", "invalid");
        assertError("sender", "INVALID_MESSAGE");
        send("sender", "resume-init");
        assertError("sender", "INVALID_MESSAGE");
        assertEquals("paired", last("receiver").path("type").asString());
        send("sender", "offer", "generation", 2, "sdp", "new");
        assertEquals("new", last("receiver").path("sdp").asString());
    }

    @Test void only_lease_holder_can_rejoin_and_resume_connected_pair() throws Exception {
        pair();
        String ownerId = received.get("sender").getFirst().get("peerId").asString();
        send("sender", "offer", "sdp", "offer");
        send("receiver", "answer", "sdp", "answer");
        send("sender", "connected");
        send("receiver", "connected");
        handler.afterConnectionClosed(sockets.get("sender"), CloseStatus.NORMAL);
        assertEquals("peer-offline", last("receiver").get("type").asString());
        send("outsider", "join", "role", "sender", "token", UUID.randomUUID().toString());
        assertError("outsider", "FORBIDDEN");
        send("outsider", "join", "role", "sender", "token", room.ownerToken(), "live", true);
        assertEquals(ownerId, last("receiver").get("peerId").asString());
        assertTrue(last("receiver").get("live").asBoolean());
        assertEquals(2, last("receiver").get("generation").asLong());
    }

    @Test void stale_socket_cleanup_releases_the_session() throws Exception {
        var clock = mock(java.time.Clock.class);
        var timed = new SignalingHandler(new SessionManager(clock), mapper);
        var socket = SessionManagerTest.socket("unused");
        timed.afterConnectionEstablished(socket);
        when(clock.millis()).thenReturn(15000L);
        timed.cleanup();
        timed.cleanup();
        verify(socket, times(1)).close(CloseStatus.SESSION_NOT_RELIABLE);
    }

    @Test void leave_ends_the_invite_once() throws Exception {
        pair();
        send("receiver", "leave");
        send("receiver", "leave");
        handler.afterConnectionClosed(sockets.get("receiver"), CloseStatus.NORMAL);
        assertFalse(sessions.exists(room.roomId()));
        assertEquals("ended", last("sender").get("type").asString());
        assertEquals(3, received.get("sender").size());
    }

    @Test void rejects_malformed_oversized_and_excess_messages() throws Exception {
        var sender = sockets.get("sender");
        handler.handleMessage(sender, new TextMessage("{"));
        assertError("sender", "INVALID_MESSAGE");
        handler.handleMessage(sender, new TextMessage("x".repeat(50000)));
        verify(sender).close(CloseStatus.TOO_BIG_TO_PROCESS);
        for (int i = 0; i <= 160; i++) send("outsider", "ping");
        assertError("outsider", "RATE_LIMIT");
        verify(sockets.get("outsider")).close(CloseStatus.POLICY_VIOLATION);
    }
}
