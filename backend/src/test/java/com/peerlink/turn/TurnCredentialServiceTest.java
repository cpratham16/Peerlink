package com.peerlink.turn;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class TurnCredentialServiceTest {

    private RestTemplate restTemplate;
    private TurnCredentialService service;

    @BeforeEach
    void setUp() {
        restTemplate = mock(RestTemplate.class);
        service = new TurnCredentialService(restTemplate);
        ReflectionTestUtils.setField(service, "meteredDomain", "test-domain");
        ReflectionTestUtils.setField(service, "meteredSecretKey", "test-secret");
    }

    @Test
    void returns_iceServers_with_stun_and_turn() {
        List<IceServersResponse.IceServer> mockResponse = List.of(
                new IceServersResponse.IceServer("turn:test", "user", "pass")
        );
        when(restTemplate.exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class)))
                .thenReturn(ResponseEntity.ok(mockResponse));

        IceServersResponse res = service.getCredentials();
        assertNotNull(res);
        assertEquals(2, res.getIceServers().size());
        assertEquals("stun:stun.l.google.com:19302", res.getIceServers().get(0).getUrls());
        assertEquals("turn:test", res.getIceServers().get(1).getUrls());
    }

    @Test
    void caches_credentials_on_second_call() {
        List<IceServersResponse.IceServer> mockResponse = List.of();
        when(restTemplate.exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class)))
                .thenReturn(ResponseEntity.ok(mockResponse));

        service.getCredentials();
        service.getCredentials();

        verify(restTemplate, times(1)).exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class));
    }

    @Test
    void refreshes_expired_credentials() {
        List<IceServersResponse.IceServer> mockResponse = List.of();
        when(restTemplate.exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class)))
                .thenReturn(ResponseEntity.ok(mockResponse));

        service.getCredentials();
        ReflectionTestUtils.setField(service, "credentialsExpiry", Instant.now().minusSeconds(10));
        service.getCredentials();

        verify(restTemplate, times(2)).exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class));
    }

    @Test
    void uses_public_fallback_when_metered_unavailable() {
        when(restTemplate.exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class)))
                .thenThrow(new RestClientException("Connection refused"));

        assertPublicFallback(service.getCredentials());
    }

    @Test
    void missing_configuration_skips_provider_request() {
        ReflectionTestUtils.setField(service, "meteredSecretKey", "");
        assertPublicFallback(service.getCredentials());
        verifyNoInteractions(restTemplate);
    }

    private void assertPublicFallback(IceServersResponse response) {
        var servers = response.getIceServers();
        assertEquals("stun:stun.l.google.com:19302", servers.getFirst().getUrls());
        assertTrue(servers.size() > 1);
        for (var relay : servers.subList(1, servers.size())) {
            assertTrue(relay.getUrls().startsWith("turn:openrelay.metered.ca:"));
            assertFalse(relay.getUsername().isBlank());
            assertFalse(relay.getCredential().isBlank());
            assertNotEquals("test-secret", relay.getCredential());
        }
    }

    @Test
    void never_exposes_metered_secret_key_in_response() {
        List<IceServersResponse.IceServer> mockResponse = List.of(
                new IceServersResponse.IceServer("turn:test", "user", "pass")
        );
        when(restTemplate.exchange(anyString(), eq(HttpMethod.GET), isNull(), any(ParameterizedTypeReference.class)))
                .thenReturn(ResponseEntity.ok(mockResponse));

        IceServersResponse res = service.getCredentials();
        for (IceServersResponse.IceServer server : res.getIceServers()) {
            assertNotEquals("test-secret", server.getCredential());
            assertNotEquals("test-secret", server.getUsername());
            assertFalse(server.getUrls().contains("test-secret"));
        }
    }
}
