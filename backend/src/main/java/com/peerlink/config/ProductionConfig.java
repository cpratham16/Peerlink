package com.peerlink.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

import java.net.URI;

@Configuration(proxyBeanMethods = false)
@Profile("prod")
class ProductionConfig {
    ProductionConfig(@Value("${app.frontend-url}") String origin,
                     @Value("${metered.domain}") String domain,
                     @Value("${metered.secret-key}") String secret) {
        URI uri;
        try {
            uri = URI.create(origin);
        } catch (IllegalArgumentException invalid) {
            throw new IllegalStateException("Invalid FRONTEND_URL");
        }
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                || !uri.getRawPath().isEmpty() || uri.getRawQuery() != null || uri.getFragment() != null
                || uri.getPort() == 0 || uri.getPort() > 65535 || origin.endsWith(":")) {
            throw new IllegalStateException("FRONTEND_URL must be a single HTTPS origin without a trailing slash");
        }
        if (secret.isBlank() != domain.isBlank() || (!domain.isBlank() &&
                !domain.matches("[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?"))) {
            throw new IllegalStateException("Configure both Metered settings with a valid domain label or leave both empty");
        }
    }
}
