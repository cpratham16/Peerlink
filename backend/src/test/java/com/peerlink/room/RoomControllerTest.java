package com.peerlink.room;

import com.peerlink.signaling.SessionManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class RoomControllerTest {

    private RoomController controller;
    private RoomService service;
    private SessionManager sessionManager;

    @BeforeEach
    void setUp() {
        sessionManager = new SessionManager();
        service = new RoomService(sessionManager);
        controller = new RoomController(service);
    }

    @Test
    void create_room_returns_uuid_v4_format() {
        ResponseEntity<RoomResponse> res = controller.createRoom();
        assertEquals(HttpStatus.OK, res.getStatusCode());
        assertNotNull(res.getBody());
        assertTrue(res.getBody().getRoomId().matches("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"));
    }

    @Test
    void create_room_returns_share_link() {
        ResponseEntity<RoomResponse> res = controller.createRoom();
        assertNotNull(res.getBody());
        assertTrue(res.getBody().getShareLink().startsWith("/receive/"));
        assertTrue(res.getBody().getShareLink().contains(res.getBody().getRoomId()));
    }

    @Test
    void get_existing_room_returns_200() {
        ResponseEntity<RoomResponse> createRes = controller.createRoom();
        String roomId = createRes.getBody().getRoomId();

        ResponseEntity<?> getRes = controller.getRoom(roomId);
        assertEquals(HttpStatus.OK, getRes.getStatusCode());
        assertEquals(roomId, ((Map<?, ?>) getRes.getBody()).get("roomId"));
    }

    @Test
    void get_nonexistent_room_returns_404() {
        ResponseEntity<?> getRes = controller.getRoom("fake-id");
        assertEquals(HttpStatus.NOT_FOUND, getRes.getStatusCode());
    }

    @Test
    void create_multiple_rooms_returns_unique_ids() {
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < 100; i++) {
            ResponseEntity<RoomResponse> res = controller.createRoom();
            ids.add(res.getBody().getRoomId());
        }
        assertEquals(100, ids.size());
    }
}
