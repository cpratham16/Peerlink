package com.peerlink.signaling;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.util.UUID;

@Component
public class SignalingHandler extends TextWebSocketHandler {

    private static final Logger logger = LoggerFactory.getLogger(SignalingHandler.class);
    private final SessionManager sessionManager;
    private final ObjectMapper objectMapper;

    public SignalingHandler(SessionManager sessionManager, ObjectMapper objectMapper) {
        this.sessionManager = sessionManager;
        this.objectMapper = objectMapper;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        String peerId = UUID.randomUUID().toString();
        session.getAttributes().put("peerId", peerId);
        sessionManager.register(peerId, session);
        
        SignalingMessage welcome = new SignalingMessage();
        welcome.setType("welcome");
        welcome.setPeerId(peerId);
        
        sendMessage(session, welcome);
        logger.info("Peer connected: {}", peerId);
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) throws Exception {
        SignalingMessage msg = objectMapper.readValue(message.getPayload(), SignalingMessage.class);
        String senderPeerId = (String) session.getAttributes().get("peerId");
        msg.setPeerId(senderPeerId);

        String type = msg.getType();
        String roomId = msg.getRoomId();

        if (roomId == null) {
            sendError(session, "INVALID_ROOM", "Room ID is missing");
            return;
        }

        if ("join".equals(type)) {
            boolean joined = sessionManager.joinRoom(roomId, senderPeerId);
            if (!joined) {
                sendError(session, "INVALID_ROOM", "Room not found");
            } else {
                SessionManager.Room room = sessionManager.getRoom(roomId);
                
                if (senderPeerId.equals(room.initiatorPeerId)) {
                    // Initiator joined — notify all existing receivers about the initiator
                    for (String receiverId : room.receiverPeerIds) {
                        WebSocketSession receiverSession = sessionManager.getSession(receiverId);
                        if (receiverSession != null) {
                            SignalingMessage notification = new SignalingMessage();
                            notification.setType("join");
                            notification.setPeerId(senderPeerId);
                            notification.setRoomId(roomId);
                            sendMessage(receiverSession, notification);
                        }
                    }
                } else {
                    // New receiver joined — notify only the initiator with THIS receiver's peerId
                    // so the initiator creates a dedicated RTCPeerConnection for this receiver
                    WebSocketSession initiatorSession = sessionManager.getSession(room.initiatorPeerId);
                    if (initiatorSession != null) {
                        SignalingMessage notification = new SignalingMessage();
                        notification.setType("join");
                        notification.setPeerId(senderPeerId);  // <-- this receiver's ID
                        notification.setRoomId(roomId);
                        sendMessage(initiatorSession, notification);
                    }
                }
            }
            return;
        }

        SessionManager.Room room = sessionManager.getRoom(roomId);
        if (room == null) {
            sendError(session, "INVALID_ROOM", "Room not found");
            return;
        }

        if ("offer".equals(type) || "answer".equals(type) || "ice-candidate".equals(type)) {
            SignalingState newState = SignalingState.getNextState(room.state, type);
            if (newState == null) {
                SignalingMessage errorMsg = new SignalingMessage();
                errorMsg.setType("error");
                errorMsg.setCode("INVALID_TRANSITION");
                errorMsg.setFrom(room.state.name());
                errorMsg.setAttempted(type);
                sendMessage(session, errorMsg);
                return;
            }

            sessionManager.updateRoomState(roomId, newState);

            // targetId MUST be set for multi-receiver — each peer pair negotiates independently.
            // The frontend sets targetId when creating a per-receiver RTCPeerConnection.
            String targetId = msg.getTargetId();
            if (targetId == null) {
                // Fallback for simple 2-peer case: route to the other party
                if (room.initiatorPeerId.equals(senderPeerId)) {
                    targetId = room.receiverPeerIds.isEmpty() ? null : room.receiverPeerIds.get(0);
                } else {
                    targetId = room.initiatorPeerId;
                }
            }
            if (targetId != null) {
                WebSocketSession targetSession = sessionManager.getSession(targetId);
                if (targetSession != null) {
                    sendMessage(targetSession, msg);
                }
            }
            return;
        }

        if ("connected".equals(type)) {
            SignalingState newState = SignalingState.getNextState(room.state, type);
            if (newState != null) {
                sessionManager.updateRoomState(roomId, newState);
            }
            return;
        }

        if ("leave".equals(type)) {
            // Notify all other peers in the room that this peer left
            for (String otherPeerId : room.allPeerIds()) {
                if (!otherPeerId.equals(senderPeerId)) {
                    WebSocketSession partnerSession = sessionManager.getSession(otherPeerId);
                    if (partnerSession != null) {
                        SignalingMessage notification = new SignalingMessage();
                        notification.setType("peer-disconnected");
                        notification.setPeerId(senderPeerId);
                        sendMessage(partnerSession, notification);
                    }
                }
            }
            if (senderPeerId.equals(room.initiatorPeerId)) {
                sessionManager.updateRoomState(roomId, SignalingState.DISCONNECTED);
            }
            return;
        }

        // Resume protocol messages — relay to peer without state machine changes
        if ("resume-init".equals(type) || "nack-report".equals(type) || "resume-ready".equals(type)) {
            String targetId = msg.getTargetId();
            if (targetId == null) {
                // Default: route back to initiator
                targetId = room.initiatorPeerId.equals(senderPeerId)
                        ? (room.receiverPeerIds.isEmpty() ? null : room.receiverPeerIds.get(0))
                        : room.initiatorPeerId;
            }
            if (targetId != null) {
                WebSocketSession targetSession = sessionManager.getSession(targetId);
                if (targetSession != null) {
                    sendMessage(targetSession, msg);
                }
            }
            return;
        }

        sendError(session, "UNKNOWN_TYPE", "Unknown message type");
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        String peerId = (String) session.getAttributes().get("peerId");
        if (peerId != null) {
            for (SessionManager.Room room : sessionManager.getRooms().values()) {
                boolean isInRoom = peerId.equals(room.initiatorPeerId)
                        || room.receiverPeerIds.contains(peerId);
                if (isInRoom) {
                    if (peerId.equals(room.initiatorPeerId)) {
                        sessionManager.updateRoomState(room.id, SignalingState.DISCONNECTED);
                    } else {
                        room.receiverPeerIds.remove(peerId);
                    }
                    // Notify all other peers in the room
                    for (String otherId : room.allPeerIds()) {
                        if (!otherId.equals(peerId)) {
                            WebSocketSession otherSession = sessionManager.getSession(otherId);
                            if (otherSession != null) {
                                SignalingMessage notification = new SignalingMessage();
                                notification.setType("peer-disconnected");
                                notification.setPeerId(peerId);
                                sendMessage(otherSession, notification);
                            }
                        }
                    }
                }
            }
            sessionManager.unregister(peerId);
        }
    }

    @Override
    public void handleTransportError(WebSocketSession session, Throwable exception) {
        logger.error("Transport error on session {}: {}", session.getId(), exception.getMessage());
        try {
            session.close(CloseStatus.SERVER_ERROR);
        } catch (Exception e) {
            // ignore
        }
    }

    private void sendMessage(WebSocketSession session, SignalingMessage msg) {
        try {
            if (session != null && session.isOpen()) {
                session.sendMessage(new TextMessage(objectMapper.writeValueAsString(msg)));
            }
        } catch (Exception e) {
            logger.error("Error sending message to {}: {}", session.getId(), e.getMessage());
        }
    }

    private void sendError(WebSocketSession session, String code, String message) {
        SignalingMessage errorMsg = new SignalingMessage();
        errorMsg.setType("error");
        errorMsg.setCode(code);
        errorMsg.setMessage(message);
        sendMessage(session, errorMsg);
    }
}
