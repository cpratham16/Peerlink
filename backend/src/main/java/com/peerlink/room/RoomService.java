package com.peerlink.room;

import com.peerlink.signaling.SessionManager;
import org.springframework.stereotype.Service;

import java.util.UUID;

@Service
public class RoomService {
    private final SessionManager sessionManager;

    public RoomService(SessionManager sessionManager) {
        this.sessionManager = sessionManager;
    }

    public SessionManager.Room createRoom() {
        String roomId = UUID.randomUUID().toString();
        return sessionManager.createRoom(roomId, null);
    }

    public boolean roomExists(String roomId) {
        return sessionManager.getRoom(roomId) != null;
    }
}
