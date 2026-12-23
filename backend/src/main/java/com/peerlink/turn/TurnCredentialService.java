package com.peerlink.turn;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestTemplate;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Service
public class TurnCredentialService {

    private static final Logger logger = LoggerFactory.getLogger(TurnCredentialService.class);
    private static final String STUN_URL = "stun:stun.l.google.com:19302";

    @Value("${metered.domain:}")
    private String meteredDomain;

    @Value("${metered.secret-key:}")
    private String meteredSecretKey;

    private final RestTemplate restTemplate;

    private volatile IceServersResponse cachedResponse;
    private volatile Instant credentialsExpiry;

    public TurnCredentialService() {
        this.restTemplate = new RestTemplate();
    }

    // For testing
    TurnCredentialService(RestTemplate restTemplate) {
        this.restTemplate = restTemplate;
    }

    public IceServersResponse getCredentials() {
        if (!StringUtils.hasText(meteredDomain) || !StringUtils.hasText(meteredSecretKey)) {
            logger.warn("Metered credentials not configured - using public STUN and TURN fallback");
            return getFallbackResponse();
        }

        if (cachedResponse != null && credentialsExpiry != null) {
            if (Instant.now().isBefore(credentialsExpiry.minusSeconds(300))) {
                return cachedResponse;
            }
        }

        try {
            String url = String.format("https://%s.metered.live/api/v1/turn/credentials?secretKey=%s", meteredDomain, meteredSecretKey);
            ResponseEntity<List<IceServersResponse.IceServer>> response = restTemplate.exchange(
                    url,
                    HttpMethod.GET,
                    null,
                    new ParameterizedTypeReference<List<IceServersResponse.IceServer>>() {}
            );

            List<IceServersResponse.IceServer> serverList = response.getBody();
            if (serverList != null) {
                List<IceServersResponse.IceServer> combinedList = new ArrayList<>();
                combinedList.add(new IceServersResponse.IceServer(STUN_URL));
                combinedList.addAll(serverList);
                
                cachedResponse = new IceServersResponse(combinedList);
                credentialsExpiry = Instant.now().plusSeconds(3600); // 1 hour TTL assumption
                return cachedResponse;
            }
        } catch (Exception e) {
            logger.warn("Using public STUN and TURN fallback after {}", e.getClass().getSimpleName());
        }

        return getFallbackResponse();
    }

    private IceServersResponse getFallbackResponse() {
        return new IceServersResponse(List.of(
            new IceServersResponse.IceServer(STUN_URL),
            new IceServersResponse.IceServer("turn:openrelay.metered.ca:80", "openrelayproject", "openrelayproject"),
            new IceServersResponse.IceServer("turn:openrelay.metered.ca:443", "openrelayproject", "openrelayproject"),
            new IceServersResponse.IceServer("turn:openrelay.metered.ca:443?transport=tcp", "openrelayproject", "openrelayproject")
        ));
    }
}
