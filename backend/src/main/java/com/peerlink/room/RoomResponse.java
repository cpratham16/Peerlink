package com.peerlink.room;

public class RoomResponse {
    private String roomId;
    private String shareLink;

    public RoomResponse() {}

    public RoomResponse(String roomId, String shareLink) {
        this.roomId = roomId;
        this.shareLink = shareLink;
    }

    public String getRoomId() { return roomId; }
    public void setRoomId(String roomId) { this.roomId = roomId; }

    public String getShareLink() { return shareLink; }
    public void setShareLink(String shareLink) { this.shareLink = shareLink; }
}
