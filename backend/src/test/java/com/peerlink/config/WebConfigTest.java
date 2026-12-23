package com.peerlink.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.time.Clock;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

class WebConfigTest {
    @Test void rejects_excess_requests_independently_of_forwarded_headers() {
        var clock = mock(Clock.class);
        var budget = new WebConfig.RequestBudget(clock);
        var request = new MockHttpServletRequest();
        var response = new MockHttpServletResponse();
        for (int i = 0; i < 120; i++) assertTrue(budget.preHandle(request, response, this));
        request.addHeader("X-Forwarded-For", "192.0.2.5");
        assertFalse(budget.preHandle(request, response, this));
        assertEquals(429, response.getStatus());
        when(clock.millis()).thenReturn(60000L);
        assertTrue(budget.preHandle(request, new MockHttpServletResponse(), this));
        request.setRemoteAddr("192.0.2.2");
        assertTrue(budget.preHandle(request, new MockHttpServletResponse(), this));
    }
}
