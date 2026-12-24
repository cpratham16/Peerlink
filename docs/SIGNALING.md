# PeerLink signaling and recovery

Deploy the matching client and server together. Older clients lack role tokens and generation numbers. Run a single signaling instance. Restarting it invalidates in-memory rooms. A healthy WebRTC connection can continue to transfer data independently, but after a server restart both peers need a new room to negotiate again.

## Admission

1. The sender calls `POST /api/rooms`. The response carries a public room ID, a receiver path and a private random owner token. Only the receiver path goes into the QR code or shared link. The sender keeps the owner token in its tab's session storage to rejoin after reload. It never appears in a shared URL or IndexedDB.
2. The browser fetches ICE configuration and connects to `/ws/signal`. A join includes the room ID, role, token and whether the browser still has a live channel. The sender presents its owner token. The first receiver presents a random token generated in the receiving tab and retained in session storage when available.
3. A socket can join one room. A duplicate join on the same socket is acknowledged. The server rejects an occupied receiver slot with `ROOM_FULL`. A reconnect with the same credential while the previous socket remains registered receives `SLOT_BUSY` and backs off.
4. Each disconnected participant has 90 seconds to reclaim their own slot. Expired leases invalidate the entire room to prevent a different peer from inheriting an interrupted session. Explicit leave ends the room. An unclaimed room expires after 30 minutes. Public lookup never extends a lease.

The link grants the first receiver access. Share it only with the intended recipient. Use HTTPS and WSS outside localhost. After a reload the sender reclaims the same slot and reselects files. Ending the room or receiving an expired-room response clears the sender snapshot. With session storage disabled, keep both tabs open.

## Negotiation

The backend assigns peer identities and chooses the opposite occupied slot. It validates membership, any supplied target, role, generation and transition before forwarding. The client sends file data and resume controls through the DataChannel. The server accepts only signaling controls.

| Current state | Event | Result |
| --- | --- | --- |
| Waiting | Both slots present | Paired, ready for the sender to offer |
| Ready | Sender offer | Offering |
| Offering | Receiver answer | Answering |
| Answering or connected | DataChannel open reported | Connected |
| Any paired state | ICE candidate | Same state, forward to the other slot |
| Any paired state | Restart | New generation, fresh negotiation |
| Any state | Signaling loss | Wait for the same participant |
| Rejoined with both channels live | Paired with live flag | Keep the current channel |
| Any state | Leave or lease expiry | Invalidate room |

Each pairing increments the generation. Old messages cannot change the new negotiation. Both clients serialize signaling processing and buffer up to 128 early ICE candidates. Only the sender creates a channel. The UI marks the connection ready when that channel opens.

## Recovery and limits

- Clients send a ping every 10 seconds. Missing replies for 35 seconds trigger recovery on the next tick. A join has a 10-second deadline. Reconnect delays start at 500 ms, double to a 12-second cap and stop after ten retries. Failed invitations show an error.
- A transient peer disconnect gets a five-second grace period. Failed negotiation or channel loss triggers at most two local rebuilds before prompting a retry. Each negotiation has a 25-second deadline.
- A lost signaling socket alone leaves a working DataChannel open. An interrupted receive attempts to flush and pause local storage. See [transfer protocol v1](TRANSFER_PROTOCOL.md) for acknowledgment and same-session resume. Both tabs can rejoin within the original lease. Signaling recovery never grants a new participant access to a partial transfer.
- The registry caps rooms at 1,024 and sockets at 2,048. Cleanup runs every five seconds. Unjoined sockets expire after 15 seconds and joined sockets after 60 seconds of inactivity. Text frames are capped at 48 KiB and each socket gets 160 messages per 10-second window. Spring serializes outbound writes with a 128 KiB buffer and a five-second send limit.
- API requests share a budget of 120 per source address per minute. Behind a reverse proxy the source may be the proxy itself. Configure trusted address handling and edge limits before scaling. The server accepts the configured frontend origin for cross-origin requests.

## TURN

With both Metered variables set, the server uses the [credential creation endpoint](https://www.metered.ca/docs/turn-rest-api/post-create-credential/) to provision a short-lived credential shared across sessions. It requests 45 minutes and accepts returned durations from 10 to 45 minutes. It waits two minutes for propagation, starts rotation six minutes before expiry and stops handing out credentials in the last minute. Invalid responses and failed refreshes retain a still-valid credential. The provider secret stays server-side.

Startup, missing configuration or lack of a valid credential selects Google STUN only. No shared public TURN password is supplied. Networks requiring a relay may fail until the managed credential becomes available. The UI displays relay configuration separately from the selected ICE route. While the channel is open it checks the selected pair every ten seconds. Either relay candidate yields a relayed route. Missing or incomplete evidence yields an unknown route. Candidate addresses are never added to the display or history. Automated tests use a fake provider and local host candidates. Live relay authentication and off-LAN behavior remain release checks.
