# Requirements: PeerLink

**Defined:** 2026-04-01
**Core Value:** Browser-to-browser transfers without application-server file storage.

## Phase 7 evidence

The checklist below records historical implementation claims. The [audit](../docs/REPOSITORY_AUDIT.md) reopens the following items for acceptance. The [plan](../docs/IMPLEMENTATION_PLAN.md) defines the release checks.

| Milestone | Open requirements | Evidence still needed |
| --- | --- | --- |
| M2 | CONN-02, CONN-04–06 | Room isolation, actual relay behavior, credential expiry and reconnect |
| M3 | XFER-02–05, VRFY-01–04, MFIL-02–03 | Indexed frames, complete delivery, validation and cancellation across peers |
| M4 | RESM-01–04 | Reload both sides, recover gaps and save byte-exact output |
| M5–M6 | UI-01–10, SHAR-01–04 | Browser, accessibility, QR and error recovery checks |

M1 tests cover queue state, control parsing, stored bytes across a database reopen and API configuration. Full browser acceptance remains open.

## v1 Requirements

### Connection & Signaling
- [x] **CONN-01**: User can create a new transfer room and receive a unique room ID
- [x] **CONN-02**: Signaling server implements a state machine (IDLE → OFFERING → ANSWERING → CONNECTED → DISCONNECTED) that prevents race conditions
- [x] **CONN-03**: Peer connection is established via WebRTC DataChannel with DTLS encryption
- [x] **CONN-04**: System performs ICE/STUN/TURN negotiation to traverse NAT (corporate wifi, symmetric NAT)
- [x] **CONN-05**: TURN credentials are fetched server-side (ephemeral, TTL < 1hr) — never exposed in client bundle
- [x] **CONN-06**: On disconnect, system attempts reconnection using signaling state machine DISCONNECTED → IDLE flow

### File Transfer Engine
- [x] **XFER-01**: Sender can select one or more files via drag-and-drop or file picker
- [x] **XFER-02**: File is chunked using adaptive tier sizing: <1MB→16KB, 1–100MB→64KB, 100MB–1GB→256KB, >1GB→1MB (with SCTP fragmentation for 1MB tier)
- [x] **XFER-03**: Each chunk is prefixed with a JSON metadata header (index, size, checksum) before binary payload
- [x] **XFER-04**: Sender emits a `transfer-complete` signal after all chunks are sent, including Merkle root hash
- [x] **XFER-05**: Backpressure loop prevents buffer overflow: pauses when `bufferedAmount > 1MB`, resumes on `onbufferedamountlow`
- [x] **XFER-06**: Sender uses `Blob.slice()` per chunk to avoid loading full file into memory

### Verification & Integrity
- [x] **VRFY-01**: Tier 1 (<1MB): SHA-256 of full file verified post-transfer
- [x] **VRFY-02**: Tier 2 (1–100MB): CRC32 per chunk using hash-wasm; mismatch triggers NACK for that chunk
- [x] **VRFY-03**: Tier 3 (100MB–1GB): SHA-256 per chunk + Merkle tree construction; receiver verifies root hash
- [x] **VRFY-04**: Tier 4 (>1GB): Merkle tree + IndexedDB resume map; partial verification on resume (only NACKed chunks re-verified)

### Resume Transfer Protocol
- [x] **RESM-01**: Receiver persists transfer state (chunk hashes + metadata) to IndexedDB (Dexie.js) — survives page reload
- [x] **RESM-02**: On reconnection, receiver sends NACK list of missing/corrupt chunk indices to sender
- [x] **RESM-03**: Sender re-sequences and retransmits only the NACKed chunks (no full restart)
- [x] **RESM-04**: After full receipt, receiver verifies assembly against Merkle root hash before presenting download

### Sharing & Discovery
- [x] **SHAR-01**: Sender can share a QR code that opens the receiver flow in the receiver's browser
- [x] **SHAR-02**: Sender can share a link (URL with room ID) for non-QR scenarios
- [x] **SHAR-03**: Room ID is cryptographically random (UUID v4 or 128-bit random) — not sequential
- [x] **SHAR-04**: Receiver opening a shared link/QR is dropped directly into the receiving state for that room

### Frontend UI
- [x] **UI-01**: Full-featured React SPA with dark and light mode (manual toggle, persisted to localStorage)
- [x] **UI-02**: Drag-and-drop file selection zone with visual feedback
- [x] **UI-03**: Real-time transfer progress bar with file name, percent complete, speed (MB/s), and ETA
- [x] **UI-04**: Chunk health indicator showing received / total / NACK'd / retrying counts
- [x] **UI-05**: Transfer history panel (past sessions in current browser session)
- [x] **UI-06**: QR code display on sender side with copy-link button
- [x] **UI-07**: Transfer completion state showing verification result (✓ Verified / ⚠ Checksum mismatch)
- [x] **UI-08**: Connection state indicators (connecting, connected, disconnected, reconnecting)
- [x] **UI-09**: Multi-file queue with per-file progress bars and queue management (cancel individual files)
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
- **ENH-02**: Persistent transfer history (across sessions, via IndexedDB)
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

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| CONN-01 | Phase 1 | Complete |
| CONN-02 | Phase 1 | Complete |
| CONN-03 | Phase 1 | Complete |
| CONN-04 | Phase 1 | Complete |
| CONN-05 | Phase 1 | Complete |
| CONN-06 | Phase 1 | Complete |
| XFER-01 | Phase 3 | Complete |
| XFER-02 | Phase 3 | Complete |
| XFER-03 | Phase 3 | Complete |
| XFER-04 | Phase 3 | Complete |
| XFER-05 | Phase 3 | Complete |
| XFER-06 | Phase 3 | Complete |
| VRFY-01 | Phase 4 | Complete |
| VRFY-02 | Phase 4 | Complete |
| VRFY-03 | Phase 4 | Complete |
| VRFY-04 | Phase 4 | Complete |
| RESM-01 | Phase 5 | Complete |
| RESM-02 | Phase 5 | Complete |
| RESM-03 | Phase 5 | Complete |
| RESM-04 | Phase 5 | Complete |
| SHAR-01 | Phase 2 | Complete |
| SHAR-02 | Phase 2 | Complete |
| SHAR-03 | Phase 2 | Complete |
| SHAR-04 | Phase 2 | Complete |
| UI-01 | Phase 2 | Complete |
| UI-02 | Phase 2 | Complete |
| UI-03 | Phase 3 | Complete |
| UI-04 | Phase 3 | Complete |
| UI-05 | Phase 6 | Complete |
| UI-06 | Phase 2 | Complete |
| UI-07 | Phase 4 | Complete |
| UI-08 | Phase 1 | Complete |
| UI-09 | Phase 6 | Complete |
| UI-10 | Phase 1 | Complete |
| MFIL-01 | Phase 6 | Complete |
| MFIL-02 | Phase 6 | Complete |
| MFIL-03 | Phase 6 | Complete |

**Coverage:**
- v1 requirements: 36 total
- Mapped to phases: 36
- Unmapped: 0 ✓

---
*Requirements defined: 2026-04-01*
*Updated 2026-12-23 for M0 and M1*
