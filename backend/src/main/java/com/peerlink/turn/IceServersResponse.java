package com.peerlink.turn;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

public class IceServersResponse {
    private List<IceServer> iceServers;
    private boolean fallback;

    public boolean isFallback() { return fallback; }
    public void setFallback(boolean fallback) { this.fallback = fallback; }

    public IceServersResponse() {}

    public IceServersResponse(List<IceServer> iceServers) {
        this.iceServers = iceServers;
    }

    public List<IceServer> getIceServers() {
        return iceServers;
    }

    public void setIceServers(List<IceServer> iceServers) {
        this.iceServers = iceServers;
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public static class IceServer {
        private String urls;
        private String username;
        private String credential;

        public IceServer() {}

        public IceServer(String urls) {
            this.urls = urls;
        }

        public IceServer(String urls, String username, String credential) {
            this.urls = urls;
            this.username = username;
            this.credential = credential;
        }

        public String getUrls() { return urls; }
        public void setUrls(String urls) { this.urls = urls; }

        public String getUsername() { return username; }
        public void setUsername(String username) { this.username = username; }

        public String getCredential() { return credential; }
        public void setCredential(String credential) { this.credential = credential; }
    }
}
