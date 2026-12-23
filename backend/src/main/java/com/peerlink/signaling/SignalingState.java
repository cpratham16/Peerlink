package com.peerlink.signaling;

public enum SignalingState {
    IDLE, OFFERING, ANSWERING, CONNECTED, DISCONNECTED;

    public static boolean isValidTransition(SignalingState current, String messageType) {
        return getNextState(current, messageType) != null;
    }

    public static SignalingState getNextState(SignalingState current, String messageType) {
        if (current == null || messageType == null) return null;
        
        return switch (current) {
            case IDLE -> {
                if ("offer".equals(messageType)) yield OFFERING;
                if ("ice-candidate".equals(messageType)) yield IDLE;
                yield null;
            }
            case OFFERING -> {
                if ("answer".equals(messageType)) yield ANSWERING;
                if ("ice-candidate".equals(messageType)) yield OFFERING;
                yield null;
            }
            case ANSWERING -> {
                if ("ice-candidate".equals(messageType)) yield ANSWERING;
                if ("connected".equals(messageType)) yield CONNECTED;
                yield null;
            }
            case CONNECTED -> {
                if ("offer".equals(messageType)) yield OFFERING; // allow re-negotiation / reconnect
                if ("ice-candidate".equals(messageType)) yield CONNECTED;
                if ("disconnect".equals(messageType) || "leave".equals(messageType)) yield DISCONNECTED;
                yield null;
            }
            case DISCONNECTED -> {
                if ("offer".equals(messageType)) yield IDLE;
                if ("leave".equals(messageType)) yield DISCONNECTED; // idempotent leave
                if ("ice-candidate".equals(messageType)) yield DISCONNECTED;
                yield null;
            }
        };
    }
}
