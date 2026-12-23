package com.peerlink.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Clock;
import java.util.HashMap;
import java.util.Map;

@Configuration
public class WebConfig implements WebMvcConfigurer {
    @Value("${app.frontend-url}")
    private String frontendUrl;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**").allowedOrigins(frontendUrl).allowedMethods("GET", "POST");
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new RequestBudget(Clock.systemUTC())).addPathPatterns("/api/**");
    }

    // Bound the number of buckets as well as requests. Never trust client-supplied forwarding headers.
    static class RequestBudget implements HandlerInterceptor {
        private final Map<String, Integer> counts = new HashMap<>();
        private long minute;
        private final Clock clock;

        RequestBudget(Clock clock) { this.clock = clock; }

        @Override
        public synchronized boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
            long now = clock.millis() / 60000;
            if (minute != now) {
                counts.clear();
                minute = now;
            }
            String address = request.getRemoteAddr();
            if ((!counts.containsKey(address) && counts.size() >= 4096) || counts.merge(address, 1, Integer::sum) > 120) {
                response.setStatus(429);
                response.setHeader("Retry-After", "60");
                return false;
            }
            return true;
        }
    }
}
