package com.peerlink.signaling;

import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.core.StreamReadFeature;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.io.IOException;
import java.util.List;

@Component
public class SignalingHandler extends TextWebSocketHandler {
    private static final int MAX_BYTES = 48 * 1024;
    private final SessionManager sessions;
    private final ObjectMapper mapper;
    private final ObjectReader reader;

    public SignalingHandler(SessionManager sessions, ObjectMapper mapper) {
        this.sessions = sessions;
        this.mapper = mapper;
        reader = JsonMapper.builder().disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
                .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT, DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .build().readerFor(SignalingMessage.class);
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession socket) {
        socket.setTextMessageSizeLimit(MAX_BYTES);
        if (!sessions.register(socket)) close(socket, CloseStatus.SERVICE_OVERLOAD);
    }

    @Override
    protected void handleTextMessage(WebSocketSession socket, TextMessage message) {
        if (message.asBytes().length > MAX_BYTES) {
            close(socket, CloseStatus.TOO_BIG_TO_PROCESS);
            return;
        }
        SignalingMessage msg = null;
        try {
            msg = reader.readValue(message.getPayload());
        } catch (tools.jackson.core.JacksonException ignored) {
            // Malformed input still counts against the socket's message budget.
        }
        deliver(sessions.handle(socket.getId(), msg));
    }

    private void deliver(List<SessionManager.Delivery> deliveries) {
        for (var delivery : deliveries) {
            var socket = delivery.socket();
            try {
                if (socket.isOpen()) socket.sendMessage(new TextMessage(mapper.writeValueAsBytes(delivery.body())));
                if ("RATE_LIMIT".equals(delivery.body().get("code"))) close(socket, CloseStatus.POLICY_VIOLATION);
            } catch (IOException | RuntimeException ex) {
                close(socket, CloseStatus.SERVER_ERROR);
            }
        }
    }

    @Override
    public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        deliver(sessions.unregister(socket.getId()));
    }

    @Override
    public void handleTransportError(WebSocketSession socket, Throwable error) {
        close(socket, CloseStatus.SERVER_ERROR);
    }

    @Scheduled(fixedDelay = 5000)
    public void cleanup() {
        for (var socket : sessions.staleSockets()) close(socket, CloseStatus.SESSION_NOT_RELIABLE);
    }

    private void close(WebSocketSession socket, CloseStatus status) {
        deliver(sessions.unregister(socket.getId()));
        try {
            socket.close(status);
        } catch (IOException | RuntimeException ignored) {
            // Membership is already released even if the transport is gone.
        }
    }
}
