# Roadmap: PeerLink

**Milestone:** v1.0 — Full P2P File Transfer
**Phases:** 7
**Requirements:** 36 v1 requirements
All 36 requirements are mapped to phases. Historical plan completion records describe implementation progress. See [Phase 7 status](STATE.md) for verification.

---

## Phase 1: Signaling Server & WebRTC Foundation

**Goal:** Two browsers can establish a reliable, encrypted WebRTC DataChannel connection through the Spring Boot signaling server.

**Requirements:** CONN-01, CONN-02, CONN-03, CONN-04, CONN-05, CONN-06, UI-08, UI-10

**UI hint**: yes (connection state UI)

**Plans:** 4/4 plans complete
- [x] 01-01-PLAN.md — Spring Boot WebSocket signaling server with state machine enforcement
- [x] 01-02-PLAN.md — TURN credential service + Room creation REST API
- [x] 01-03-PLAN.md — React frontend scaffold + WebRTC hook + Zustand store
- [x] 01-04-PLAN.md — End-to-end connection test page + ConnectionStatus UI

**Success Criteria:**
1. Two browser tabs on different networks can connect through the signaling server as verified by DataChannel `open` event
2. Signaling state machine rejects invalid transitions without crashing
3. ICE fails gracefully with TURN fallback
4. TURN credentials are fetched from server and expire after configured TTL
5. UI shows correct connection state

---

## Phase 2: Frontend UI & Sharing (Stitch)

**Goal:** A polished, product-quality React UI with dark/light mode, drag-and-drop, QR code sharing, and link-based room invites is live.

**Requirements:** SHAR-01, SHAR-02, SHAR-03, SHAR-04, UI-01, UI-02, UI-06

**Plans:** 3/3 plans complete
- [x] 02-01-PLAN.md — Design system implementation (dark/light mode, typography)
- [x] 02-02-PLAN.md — DropZone & SharePanel components
- [x] 02-03-PLAN.md — Layout, navigation, and theme toggle

**Success Criteria:**
1. Dark/light mode toggle persists to localStorage
2. QR code generated from room ID correctly navigates receiver
3. Copy-link button copies the full shareable URL
4. Drag-and-drop zone accepts files and shows visual feedback
5. UI renders correctly on mobile and desktop

---

## Phase 3: Core Transfer Engine

**Goal:** Files of all sizes transfer successfully between peers with adaptive chunking and backpressure.

**Requirements:** XFER-01, XFER-02, XFER-03, XFER-04, XFER-05, XFER-06, UI-03, UI-04

**Plans:** 1/1 plans complete
- [x] 03-01-PLAN.md — ChunkingService, TransferService, and Progress UI

**Success Criteria:**
1. 1GB file transfers successfully without tab crash
2. Backpressure loop prevents buffer overflow
3. Transfer speed and ETA update accurately
4. Chunk health indicator shows correct status

---

## Phase 4: Verification & Integrity

**Goal:** File integrity is verified using the appropriate algorithm for each file size tier.

**Requirements:** VRFY-01, VRFY-02, VRFY-03, VRFY-04, UI-07

**Plans:** 1/1 plans complete
- [x] 04-01-PLAN.md — VerificationService, Merkle tree builder, and Integrity UI

**Success Criteria:**
1. Corrupted chunks are detected for all size tiers
2. SHA-256 computation does not block UI thread
3. Merkle root mismatch correctly identified
4. Verification result displayed post-transfer

---

## Phase 5: Resume Transfer Protocol

**Goal:** A transfer interrupted by disconnect or page reload resumes from the last verified chunk.

**Requirements:** RESM-01, RESM-02, RESM-03, RESM-04

**Plans:** 1/1 plans complete
- [x] 05-01-PLAN.md — ResumeService + IndexedDB state management

**Success Criteria:**
1. Transfer resumes from point of interruption after reconnect
2. IndexedDB state survives page reload
3. NACK list contains only missing/corrupt chunk indices
4. Final assembled file matches SHA-256 (end-to-end correctness)

---

## Phase 6: Multi-File & Transfer History

**Goal:** Users can transfer multiple files in one session with per-file progress and view history.

**Requirements:** MFIL-01, MFIL-02, MFIL-03, UI-05, UI-09

**Plans:** 2/2 plans complete
- [x] 06-01-PLAN.md — Transfer queue manager and sequential orchestration
- [x] 06-02-PLAN.md — Multi-file UI and transfer history panel

**Success Criteria:**
1. Files queued transfer sequentially without user interruption
2. Cancelling individual files does not interrupt the queue
3. Transfer history shows completed files accurately
4. Queue UI shows correct state for all file statuses

---

## Phase 7: Hardening, Testing & Polish

**Goal:** PeerLink is production-ready — browser compatibility confirmed, security hardened, edge cases handled, performance optimized.

[Implementation milestones](../docs/IMPLEMENTATION_PLAN.md) guide the remaining work. M0 preserved the source baseline. M1 restored the build, lint and test suites and added CI. M2 added room isolation, leases and connection recovery. M3 added indexed delivery, receiver confirmation and cancellation. M4 added tab reload recovery, file reselection, storage checks and retryable saves. M5 added measured performance changes, accessible transfer controls and a responsive Activity view. M6 adds the single-instance TLS deployment, monitoring and release checks. See [remaining validation](../docs/validation/M6.md).

**Release checks**

1. Cross-browser testing matrix (Chrome↔Chrome, Chrome↔Firefox, Chrome↔Safari) — Safari keepalive pings, chunk size compatibility
2. Security hardening — `bundlePolicy: 'max-bundle'`, `rtcpMuxPolicy: 'require'`, chunk index validation, room ID entropy audit
3. Error boundary + graceful degradation — all error states have user-facing messages, no raw exceptions exposed
4. Performance audit — transfer throughput, Merkle tree compute time, IndexedDB write latency
5. Accessibility (a11y) — keyboard navigation, ARIA labels, focus management

**Success Criteria:**
1. Transfer succeeds Chrome↔Firefox and Chrome↔Safari for 100MB test file
2. Record candidate exposure in direct and relay modes and document the privacy tradeoffs
3. All error states show user-facing message (not blank screen or console error)
4. Lighthouse performance score ≥ 90 on desktop
5. DataChannel keepalive ping prevents Safari idle disconnect over 60s session

---

## Backlog (v2)

- **PREV-01–04**: File preview system (images, PDF, text, lazy streaming)
- **ENH-01**: Download all as ZIP
- **ENH-02**: Persistent transfer history (across sessions, IndexedDB)
- **ENH-03**: LAN auto-discovery
- **ENH-04**: Transfer speed graph
- **ENH-05**: PWA / installable

---
*Roadmap created: 2026-04-01*
*Updated 2026-12-23 for M0 and M1*
