package com.peerlink.config;

import com.peerlink.signaling.SessionManager;
import com.peerlink.turn.TurnCredentialService;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;

/** No user-controlled labels, paths, query strings or exception text. */
@Component
public class Operations extends OncePerRequestFilter {
    private static final Logger LOG = LoggerFactory.getLogger(Operations.class);
    private final MeterRegistry meters;

    public Operations(MeterRegistry meters, SessionManager sessions, TurnCredentialService turn) {
        this.meters = meters;
        meters.gauge("peerlink.rooms", sessions, SessionManager::roomCount);
        meters.gauge("peerlink.sockets", sessions, SessionManager::socketCount);
        meters.gauge("peerlink.turn.available", turn, service -> service.getCredentials().isFallback() ? 0 : 1);
        meters.more().counter("peerlink.signal.rejections", io.micrometer.core.instrument.Tags.empty(),
                sessions, SessionManager::rejections);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String id = UUID.randomUUID().toString();
        response.setHeader("X-Request-ID", id);
        response.setHeader("Cache-Control", "no-store");
        var sample = Timer.start(meters);
        try {
            chain.doFilter(request, response);
        } catch (ServletException | RuntimeException failure) {
            if (response.isCommitted()) throw failure;
            response.resetBuffer();
            response.setStatus(500);
            response.setContentType("application/json");
            response.getWriter().write("{\"error\":\"Request failed\",\"requestId\":\"" + id + "\"}");
        } finally {
            int status = response.getStatus();
            if (status >= 500) LOG.error("API failure requestId={} status={}", id, status);
            String result = status == 429 ? "limited" : status >= 500 ? "error" : status >= 400 ? "rejected" : "ok";
            sample.stop(meters.timer("peerlink.api", "result", result));
        }
    }
}
