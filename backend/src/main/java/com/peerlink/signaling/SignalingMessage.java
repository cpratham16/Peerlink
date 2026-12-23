package com.peerlink.signaling;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.Set;

// Only allow the signaling protocol here. File and resume messages use the DataChannel.
record SignalingMessage(String type, String roomId, String role, String token,
                        String targetId, String sdp, JsonNode candidate,
                        boolean live, long generation) {
    private static final Set<String> ICE_FIELDS = Set.of("candidate", "sdpMid", "sdpMLineIndex", "usernameFragment");

    private boolean allowedCandidateFields() {
        var fields = candidate.fieldNames();
        while (fields.hasNext()) if (!ICE_FIELDS.contains(fields.next())) return false;
        return true;
    }

    private static final Set<String> TYPES = Set.of("join", "ping", "leave", "offer", "answer",
            "connected", "ice-candidate", "restart");

    boolean valid() {
        if (type == null || !TYPES.contains(type) || roomId == null || roomId.length() != 36) return false;
        if ("join".equals(type)) {
            return ("sender".equals(role) || "receiver".equals(role)) && token != null &&
                    token.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
        }
        if (token != null || role != null) return false;
        return switch (type) {
            case "offer", "answer" -> sdp != null && !sdp.isBlank() && sdp.length() <= 32768;
            case "ice-candidate" -> candidate != null && candidate.isObject()
                    && candidate.path("candidate").isTextual()
                    && candidate.size() <= 4 && candidate.toString().length() <= 4096
                    && !candidate.path("candidate").textValue().isBlank()
                    && candidate.path("candidate").textValue().length() <= 2048
                    && allowedCandidateFields()
                    && (candidate.path("sdpMid").isTextual() || candidate.path("sdpMLineIndex").isInt());
            default -> true;
        };
    }
}
