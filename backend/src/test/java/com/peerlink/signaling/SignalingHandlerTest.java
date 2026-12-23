package com.peerlink.signaling;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class SignalingHandlerTest {

    private SessionManager sessionManager;
    private SignalingHandler handler;
    private ObjectMapper objectMapper;

    @BeforeEach
    void setUp() {
        sessionManager = new SessionManager();
        objectMapper = new ObjectMapper();
        handler = new SignalingHandler(sessionManager, objectMapper);
    }

    private WebSocketSession mockSession(String peerId) {
        WebSocketSession session = mock(WebSocketSession.class);
        Map<String, Object> attributes = new HashMap<>();
        if (peerId != null) {
            attributes.put("peerId", peerId);
            sessionManager.register(peerId, session);
        }
        when(session.getAttributes()).thenReturn(attributes);
        when(session.isOpen()).thenReturn(true);
        return session;
    }

    @Test
    void offer_in_IDLE_state_transitions_to_OFFERING() throws Exception {
        sessionManager.createRoom("room1", "peer1");
        WebSocketSession session = mockSession("peer1");

        SignalingMessage offer = new SignalingMessage();
        offer.setType("offer");
        offer.setRoomId("room1");

        handler.handleTextMessage(session, new TextMessage(objectMapper.writeValueAsString(offer)));

        assertEquals(SignalingState.OFFERING, sessionManager.getRoom("room1").state);
    }

    @Test
    void answer_in_IDLE_state_returns_INVALID_TRANSITION() throws Exception {
        sessionManager.createRoom("room1", "peer1");
        WebSocketSession session = mockSession("peer1");

        SignalingMessage answer = new SignalingMessage();
        answer.setType("answer");
        answer.setRoomId("room1");

        handler.handleTextMessage(session, new TextMessage(objectMapper.writeValueAsString(answer)));

        assertEquals(SignalingState.IDLE, sessionManager.getRoom("room1").state);

        ArgumentCaptor<TextMessage> captor = ArgumentCaptor.forClass(TextMessage.class);
        verify(session, atLeastOnce()).sendMessage(captor.capture());
        
        SignalingMessage response = objectMapper.readValue(captor.getValue().getPayload(), SignalingMessage.class);
        assertEquals("error", response.getType());
        assertEquals("INVALID_TRANSITION", response.getCode());
    }

    @Test
    void answer_in_OFFERING_state_transitions_to_ANSWERING() throws Exception {
        sessionManager.createRoom("room1", "peer1");
        sessionManager.joinRoom("room1", "peer2");
        sessionManager.updateRoomState("room1", SignalingState.OFFERING);
        WebSocketSession session2 = mockSession("peer2");

        SignalingMessage answer = new SignalingMessage();
        answer.setType("answer");
        answer.setRoomId("room1");

        handler.handleTextMessage(session2, new TextMessage(objectMapper.writeValueAsString(answer)));

        assertEquals(SignalingState.ANSWERING, sessionManager.getRoom("room1").state);
    }

    @Test
    void ice_candidate_forwarded_to_target_peer() throws Exception {
        SessionManager.Room room = sessionManager.createRoom("room1", "peer1");
        sessionManager.joinRoom("room1", "peer2");
        room.state = SignalingState.OFFERING;

        mockSession("peer1");
        WebSocketSession session2 = mockSession("peer2");

        SignalingMessage ice = new SignalingMessage();
        ice.setType("ice-candidate");
        ice.setRoomId("room1");
        ice.setTargetId("peer1");

        handler.handleTextMessage(session2, new TextMessage(objectMapper.writeValueAsString(ice)));

        WebSocketSession session1 = sessionManager.getSession("peer1");
        ArgumentCaptor<TextMessage> captor = ArgumentCaptor.forClass(TextMessage.class);
        verify(session1).sendMessage(captor.capture());

        SignalingMessage forwarded = objectMapper.readValue(captor.getValue().getPayload(), SignalingMessage.class);
        assertEquals("ice-candidate", forwarded.getType());
        assertEquals("peer2", forwarded.getPeerId());
    }

    @Test
    void connection_closed_notifies_partner() throws Exception {
        sessionManager.createRoom("room1", "peer1");
        sessionManager.joinRoom("room1", "peer2");
        sessionManager.updateRoomState("room1", SignalingState.CONNECTED);

        WebSocketSession session1 = mockSession("peer1");
        WebSocketSession session2 = mockSession("peer2");

        handler.afterConnectionClosed(session1, CloseStatus.NORMAL);

        assertEquals(SignalingState.DISCONNECTED, sessionManager.getRoom("room1").state);

        ArgumentCaptor<TextMessage> captor = ArgumentCaptor.forClass(TextMessage.class);
        verify(session2).sendMessage(captor.capture());

        SignalingMessage notification = objectMapper.readValue(captor.getValue().getPayload(), SignalingMessage.class);
        assertEquals("peer-disconnected", notification.getType());
        assertEquals("peer1", notification.getPeerId());
    }

    @Test
    void server_sets_peerId_ignoring_client_value() throws Exception {
        sessionManager.createRoom("room1", "peer1");
        WebSocketSession session = mockSession("peer1");
        sessionManager.joinRoom("room1", "peer2");
        WebSocketSession receiver = mockSession("peer2");

        SignalingMessage msg = new SignalingMessage();
        msg.setType("offer");
        msg.setRoomId("room1");
        msg.setPeerId("fake-peer-id");

        handler.handleTextMessage(session, new TextMessage(objectMapper.writeValueAsString(msg)));

        assertEquals(SignalingState.OFFERING, sessionManager.getRoom("room1").state);
        ArgumentCaptor<TextMessage> forwarded = ArgumentCaptor.forClass(TextMessage.class);
        verify(receiver).sendMessage(forwarded.capture());
        assertEquals("peer1", objectMapper.readTree(forwarded.getValue().getPayload()).get("peerId").asText());
    }
}
