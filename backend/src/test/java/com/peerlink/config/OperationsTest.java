package com.peerlink.config;

import com.peerlink.signaling.SessionManager;
import com.peerlink.turn.TurnCredentialService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.lang.ref.Reference;
import java.util.List;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

@ExtendWith(OutputCaptureExtension.class)
class OperationsTest {
    @Test void production_requires_exact_origin_and_consistent_provider() {
        for (var origin : List.of("http://localhost", "https://*", "https://one,https://two",
                "https://a/", "https://user@a", "https://a:0", "https://a?q", "https://a#invite"))
            assertThrows(IllegalStateException.class, () -> new ProductionConfig(origin, "", ""));
        var origin = "https://example.org:8443";
        new ProductionConfig(origin, "", "");
        new ProductionConfig(origin, "my-domain", "example");
        assertThrows(IllegalStateException.class, () -> new ProductionConfig(origin, "my-domain", ""));
        assertThrows(IllegalStateException.class, () -> new ProductionConfig(origin, "", "example"));
        assertThrows(IllegalStateException.class, () -> new ProductionConfig(origin, "https://bad", "example"));
    }

    @Test void failures_are_correlated_without_leaking_request_or_exception(CapturedOutput logs) throws Exception {
        var meters = new SimpleMeterRegistry();
        var sessions = new SessionManager();
        var turn = new TurnCredentialService();
        var filter = new Operations(meters, sessions, turn);
        var room = sessions.createRoom();
        var request = new MockHttpServletRequest("GET", "/api/rooms/" + room.roomId());
        request.addHeader("X-Request-ID", room.ownerToken());
        request.setQueryString("secretKey=private-canary");
        var response = new MockHttpServletResponse();
        filter.doFilter(request, response, (req, res) -> {
            res.getWriter().write("confidential.bin");
            throw new IllegalStateException("private-canary " + room.ownerToken());
        });
        assertEquals(500, response.getStatus());
        String id = UUID.fromString(response.getHeader("X-Request-ID")).toString();
        assertTrue(response.getContentAsString().contains(id));
        assertTrue(logs.getAll().contains(id));
        assertEquals(1, meters.get("peerlink.api").tag("result", "error").timer().count());
        assertEquals(1, meters.get("peerlink.rooms").gauge().value());
        assertEquals(0, meters.get("peerlink.turn.available").gauge().value());
        // Micrometer gauges keep weak references. Spring owns these beans in production.
        Reference.reachabilityFence(turn);
        Reference.reachabilityFence(sessions);
        String output = logs.getAll() + response.getContentAsString() + meters.getMeters().stream()
                .map(m -> m.getId().toString()).toList();
        for (var sensitive : List.of(room.roomId(), room.ownerToken(), "confidential.bin", "private-canary"))
            assertFalse(output.contains(sensitive));
    }
}
