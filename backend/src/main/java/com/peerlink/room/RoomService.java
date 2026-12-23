package com.peerlink.room;

import com.peerlink.signaling.SessionManager;
import org.springframework.stereotype.Service;

@Service
public class RoomService {
    private final SessionManager sessions;

    public RoomService(SessionManager sessions) {
        this.sessions = sessions;
    }

    public RoomResponse createRoom() {
        return sessions.createRoom();
    }

    public boolean roomExists(String roomId) {
        return sessions.exists(roomId);
    }
}
