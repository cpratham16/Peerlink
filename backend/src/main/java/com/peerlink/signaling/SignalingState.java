package com.peerlink.signaling;

enum SignalingState {
    WAITING, READY, OFFERING, ANSWERING, CONNECTED;

    SignalingState next(String type, boolean owner) {
        return switch (type) {
            case "offer" -> owner && this == READY ? OFFERING : null;
            case "answer" -> !owner && this == OFFERING ? ANSWERING : null;
            case "ice-candidate" -> this == WAITING ? null : this;
            case "connected" -> this == ANSWERING || this == CONNECTED ? CONNECTED : null;
            case "restart" -> this == WAITING ? null : READY;
            default -> null;
        };
    }
}
