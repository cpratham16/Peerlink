package com.peerlink.turn;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;

@Service
public class TurnCredentialService {
    private static final Logger log = LoggerFactory.getLogger(TurnCredentialService.class);
    private static final String STUN = "stun:stun.l.google.com:19302";
    private static final int TTL = 2700;
    private final RestTemplate http;
    private final Clock clock;
    private volatile Lease current;
    private Lease pending;

    @Value("${metered.domain:}") private String domain;
    @Value("${metered.secret-key:}") private String secret;

    record Credential(String username, String password, int expiryInSeconds) {}
    private record Lease(Instant ready, Instant expires, IceServersResponse response) {}

    public TurnCredentialService() {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2500);
        factory.setReadTimeout(4000);
        http = new RestTemplate(factory);
        clock = Clock.systemUTC();
    }

    TurnCredentialService(RestTemplate http, Clock clock) {
        this.http = http;
        this.clock = clock;
    }

    // Rotate off the request path. Allow Metered two minutes to propagate each new credential.
    @Scheduled(fixedDelay = 30000)
    public synchronized void rotate() {
        if (secret == null || secret.isBlank() || domain == null || !domain.matches("[a-zA-Z0-9-]{1,63}")) return;
        Instant now = clock.instant();
        if (pending != null) {
            if (now.isBefore(pending.ready())) return;
            current = pending;
            pending = null;
        }
        if (current != null && now.plusSeconds(360).isBefore(current.expires())) return;
        try {
            var uri = UriComponentsBuilder.fromUriString("https://" + domain + ".metered.live/api/v1/turn/credential")
                    .queryParam("secretKey", "{secret}").encode().buildAndExpand(secret).toUri();
            var result = http.postForObject(uri, Map.of("expiryInSeconds", TTL, "label", "peerlink"), Credential.class);
            if (result == null || result.expiryInSeconds() < 600 || result.expiryInSeconds() > TTL
                    || result.username() == null || result.username().isBlank()
                    || result.password() == null || result.password().isBlank()
                    || secret.equals(result.password()) || secret.equals(result.username())) {
                log.warn("Invalid TURN credential or lifetime. Keeping the previous relay configuration.");
                return;
            }
            var response = new IceServersResponse(List.of(
                    new IceServersResponse.IceServer(STUN),
                    new IceServersResponse.IceServer("turn:global.relay.metered.ca:80", result.username(), result.password()),
                    new IceServersResponse.IceServer("turns:global.relay.metered.ca:443?transport=tcp", result.username(), result.password())));
            pending = new Lease(clock.instant().plusSeconds(120), now.plusSeconds(result.expiryInSeconds()), response);
        } catch (RuntimeException ex) {
            log.warn("TURN refresh failed ({})", ex.getClass().getSimpleName());
        }
    }

    public IceServersResponse getCredentials() {
        Lease lease = current;
        if (lease != null && clock.instant().plusSeconds(60).isBefore(lease.expires())) return lease.response();
        var fallback = new IceServersResponse(List.of(
                new IceServersResponse.IceServer(STUN),
                new IceServersResponse.IceServer("turn:openrelay.metered.ca:80", "openrelayproject", "openrelayproject"),
                new IceServersResponse.IceServer("turn:openrelay.metered.ca:443", "openrelayproject", "openrelayproject"),
                new IceServersResponse.IceServer("turn:openrelay.metered.ca:443?transport=tcp", "openrelayproject", "openrelayproject")));
        fallback.setFallback(true);
        return fallback;
    }
}
