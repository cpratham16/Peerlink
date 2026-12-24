package com.peerlink.turn;

import org.junit.jupiter.api.*;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestClientException;
import com.peerlink.turn.TurnCredentialService.Issuer;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;

import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;
import static com.peerlink.turn.TurnCredentialService.Credential;

class TurnCredentialServiceTest {
    final Issuer http = mock(Issuer.class);
    final Clock clock = mock(Clock.class);
    final TurnCredentialService service = new TurnCredentialService(http, clock);

    @BeforeEach void configure() {
        ReflectionTestUtils.setField(service, "domain", "test-domain");
        ReflectionTestUtils.setField(service, "secret", "test-secret");
        when(clock.instant()).thenReturn(Instant.EPOCH);
    }

    void rotateAt(long seconds) {
        when(clock.instant()).thenReturn(Instant.ofEpochSecond(seconds));
        service.rotate();
    }

    @Test
    @org.junit.jupiter.api.extension.ExtendWith(org.springframework.boot.test.system.OutputCaptureExtension.class)
    void refresh_failure_does_not_log_provider_request(org.springframework.boot.test.system.CapturedOutput output) {
        when(http.create(any(URI.class), any()))
                .thenThrow(new RestClientException("secretKey=test-secret"));
        rotateAt(0);
        assertTrue(output.getAll().contains("TURN refresh failed"));
        assertFalse(output.getAll().contains("test-secret"));
    }

    @Test void propagation_cache_and_expiry() {
        when(http.create(any(URI.class), any()))
                .thenReturn(new Credential("user", "temporary", 1200))
                .thenThrow(new RestClientException("offline"));
        rotateAt(0);
        rotateAt(119);
        assertTrue(service.getCredentials().isFallback());
        rotateAt(120);
        var result = service.getCredentials();
        assertFalse(result.isFallback());
        assertEquals("temporary", result.getIceServers().get(1).getCredential());
        rotateAt(600);
        verify(http).create(any(URI.class), eq(Map.of("expiryInSeconds", 2700, "label", "peerlink")));
        rotateAt(900);
        assertSame(result, service.getCredentials());
        rotateAt(1140);
        assertTrue(service.getCredentials().isFallback());
    }

    @Test void rotates_without_interrupting_previous_credential() {
        when(http.create(any(URI.class), any()))
                .thenReturn(new Credential("first", "temp", 1200), new Credential("second", "temp", 1200));
        rotateAt(0);
        rotateAt(120);
        rotateAt(840);
        assertEquals("first", service.getCredentials().getIceServers().get(1).getUsername());
        rotateAt(960);
        assertEquals("second", service.getCredentials().getIceServers().get(1).getUsername());
    }

    @Test void invalid_lifetime_or_secret_is_not_returned() {
        when(http.create(any(URI.class), any()))
                .thenReturn(new Credential("first", "temp", 0), new Credential("second", "test-secret", 1200));
        rotateAt(0);
        rotateAt(150);
        rotateAt(300);
        assertTrue(service.getCredentials().isFallback());
    }

    @Test void missing_configuration_skips_requests_and_uses_only_stun() {
        ReflectionTestUtils.setField(service, "secret", "");
        service.rotate();
        verifyNoInteractions(http);
        var res = new TurnController(service).getTurnCredentials();
        assertEquals("no-store", res.getHeaders().getCacheControl());
        assertTrue(res.getBody().isFallback());
        assertEquals(1, res.getBody().getIceServers().size());
        assertTrue(res.getBody().getIceServers().getFirst().getUrls().startsWith("stun:"));
    }
}
