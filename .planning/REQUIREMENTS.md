# Requirements: PeerLink

**Defined:** 2026-04-01
**Core Value:** Browser-to-browser transfers without application-server file storage.

## Phase 7 evidence

The following table supersedes the early phase checklists. See the [release matrix](../docs/validation/M6.md), [signaling contract](../docs/SIGNALING.md) and [wire protocol](../docs/TRANSFER_PROTOCOL.md). A passing local test only covers the configurations listed in the matrix.

| Requirements | Current implementation and evidence | Remaining acceptance |
| --- | --- | --- |
| CONN-01–03, CONN-06 | Random rooms, role checks, ordered negotiation and reconnection tested locally. Restart loses the registry. | Separate networks and interrupted mobile connections |
| CONN-04–05 | Short-lived credentials are issued server-side and delivered to browsers. Only the provider key stays private. STUN alone is the fallback. | Live credential use, refresh and NAT traversal |
| XFER-01–06, MFIL-01–03 | Ordered queue with cancellation, negotiated binary frames, committed windows and receiver acknowledgments tested. | Mobile and Safari behavior |
| VRFY-01–04, RESM-01–04 | Source fingerprint and tier-specific verification use committed bytes. IndexedDB recovery and missing ranges tested across tab reloads. | Device storage eviction and native saves |
| SHAR-01–04 | Link and QR carry the invite. Opening a fresh invite prompts for consent before joining. | Physical camera scanning and Safari |
| UI-01–10 | Activity, progress, queue controls, errors, light and dark themes and keyboard workflow tested. | Screen reader listening, physical phones and picker interaction |

## v1 Requirements

### Connection & Signaling
- [x] **CONN-01**: User can create a new transfer room and receive a unique room ID
- [x] **CONN-02** Enforce waiting, ready, offering, answering and connected states.
- [x] **CONN-03**: Peer connection is established via WebRTC DataChannel with DTLS encryption
- [ ] **CONN-04** Verify NAT traversal across separate networks.
- [ ] **CONN-05** Validate short-lived TURN issuance and rotation with the live provider.
- [x] **CONN-06** Reconnect and rejoin within a live room lease.

### File Transfer Engine
- [x] **XFER-01**: Sender can select one or more files via drag-and-drop or file picker
- [x] **XFER-02** Cap tier preferences by SCTP and the 256 KiB message ceiling.
- [x] **XFER-03** Prefix payloads with a 47-byte indexed binary header.
- [x] **XFER-04** Wait for a matching receiver receipt after sending the completion digest.
- [x] **XFER-05** Bound buffered data and wait for committed windows.
- [x] **XFER-06**: Sender uses `Blob.slice()` per chunk to avoid loading full file into memory

### Verification & Integrity
- [x] **VRFY-01** Check the source SHA-256 fingerprint for all tiers.
- [x] **VRFY-02** Verify the digest of ordered CRC32 values for 1 MiB to below 100 MiB.
- [x] **VRFY-03** Verify a Merkle root at and above 100 MiB.
- [x] **VRFY-04** Verify the entire restored copy after resume.

### Resume Transfer Protocol
- [x] **RESM-01** Persist chunks and metadata to IndexedDB.
- [x] **RESM-02** Request missing ranges on reconnect.
- [x] **RESM-03** Check the reselected source and resend only requested chunks.
- [x] **RESM-04** Verify the tier digest and fingerprint before offering a download.

### Sharing & Discovery
- [ ] **SHAR-01** Verify the rendered QR invite with a physical camera.
- [x] **SHAR-02**: Sender can share a link (URL with room ID) for non-QR scenarios
- [x] **SHAR-03**: Room ID is cryptographically random (UUID v4 or 128-bit random) — not sequential
- [x] **SHAR-04** Ask the receiver to accept before first connection.

### Frontend UI
- [x] **UI-01**: Full-featured React SPA with dark and light mode (manual toggle, persisted to localStorage)
- [x] **UI-02**: Drag-and-drop file selection zone with visual feedback
- [x] **UI-03**: Real-time transfer progress bar with file name, percent complete, speed (MB/s), and ETA
- [x] **UI-04** Show transfer progress and separate verification from delivery. The original per-chunk NACK counter was superseded by missing ranges.
- [x] **UI-05** Show receiver copies and up to 50 local sender receipts in Activity.
- [x] **UI-06**: QR code display on sender side with copy-link button
- [x] **UI-07**: Transfer completion state showing verification result (✓ Verified / ⚠ Checksum mismatch)
- [x] **UI-08**: Connection state indicators (connecting, connected, disconnected, reconnecting)
- [x] **UI-09** Display current progress and support queue cancellation.
- [x] **UI-10**: Error states with clear user-facing messages (Connection Failed, Partner Disconnected, Transfer Failed)

### Multi-File Support
- [x] **MFIL-01**: User can select multiple files in a single session
- [x] **MFIL-02**: Files are transferred sequentially (one at a time) with queue status display
- [x] **MFIL-03**: User can cancel individual files from the queue without interrupting others

## v2 Requirements

### File Preview
- **PREV-01**: Receiver can preview images inline before saving
- **PREV-02**: Receiver can preview first page of PDFs
- **PREV-03**: Receiver can preview text file content (first N lines)
- **PREV-04**: Lazy preview: render from received chunks before full transfer completes

### Enhancements
- **ENH-01**: "Download all as ZIP" for multi-file sessions
- **ENH-02** Persistent history shipped in M5.
- **ENH-03**: Optional LAN discovery (mDNS / WebSocket broadcast on same network)
- **ENH-04**: Transfer speed graph (throughput over time)
- **ENH-05**: PWA support (installable, offline signaling page)

## Out of Scope

| Feature | Reason |
|---------|--------|
| Server-side file storage | Core architecture — files never touch the server |
| User accounts / authentication (v1) | Ephemeral session model is the right v1 UX; no login friction |
| Native mobile app | Web-first; responsive design covers mobile use |
| End-to-end server relay for file data | The signaling application stores no files. TURN may relay encrypted traffic |
| Real-time chat alongside transfer | Adds complexity; not core to file sharing value |
| File compression (automatic) | User responsibility; adding it server-side breaks the no-storage model |
| Multiple concurrent DataChannels per session | Complexity vs benefit; sequential queue is sufficient for v1 |

The Phase 7 table above maps all 37 v1 IDs to evidence and open work.
