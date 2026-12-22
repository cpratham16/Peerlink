# PeerLink repository audit

Date: 2026-12-22
Baseline: local main at 3caf0ac plus the pre-existing uncommitted working tree.
Destination: https://github.com/cpratham16/Peerlink

## Outcome

PeerLink is a substantial prototype, but it is not ready for a production release. Continue at Phase 7 with corrective work across Phases 1, 3, 5 and 6 before adding features. The most urgent work is restoring build/test gates, making transfer processing ordered and transfer-specific, repairing recovery, and enforcing signaling membership.

This is a source and build review, not a claim that every possible defect has been found. Runtime risks below need the listed regression tests. No live browser transfer, network impairment, load test, deployed service review, dependency vulnerability scan, or accessibility audit was completed.

## What exists and is worth keeping

- React 19 / TypeScript / Vite frontend with Zustand stores and CSS components.
- Spring Boot / Java 21 target with raw WebSocket signaling and room APIs.
- Browser DataChannels, file slicing, send-buffer thresholds, and a sequential queue.
- Existing standard-library/library-based file checks, Dexie persistence of received bytes, history, QR invites and themes.
- Backend unit tests and detailed historical planning artifacts.

Keep the stack. Concentrate on lifecycle correctness and observable acceptance evidence rather than a rewrite.

## Where development stopped

The latest local commit updates project documentation after Phase 6. The working tree already contains additional UI, receiver, transfer, and multi-receiver changes. STATE.md says Phase 7 hardening is in progress, but also says the next action is Phase 1. REQUIREMENTS.md marks everything complete, while PROJECT.md still lists many of those capabilities as active.

The GitHub destination had no branches when checked. The local checkout had no remote. These documents describe the local source snapshot; publishing them does not publish or reconcile the existing source history.

## Checks executed

| Check | Result |
| --- | --- |
| Frontend production build: npm --prefix frontend run build | Failed: 16 TypeScript diagnostics; Vite bundling did not run. |
| Frontend lint: npm --prefix frontend run lint | Failed: 19 errors and 2 warnings. |
| Backend: gradlew.bat test --offline --no-daemon | Main compilation succeeded; test compilation failed at SessionManagerTest.java:49 because receiverPeerId no longer exists. No backend tests executed. |
| Frontend automated tests | No test script or frontend test files found; Vitest/testing-library packages alone do not provide coverage. |
| Repository hygiene | 52 tracked files under backend/.gradle, backend/build and backend/bin; local agent scaffolding and scratch files also tracked. |

The initial Gradle attempt was blocked by cache permissions. An approved retry reached the actual test compilation failure. Existing tracked generated outputs may have changed as a result of validation.

## Findings

Severity: P0 = release-blocking delivery/build defect; P1 = required reliability/security/operational work before public release; P2 = usability, maintenance or performance improvement.
Evidence: Executed = reproduced by a command; Source = direct code observation with consequences requiring runtime validation.

### Build and quality gates

**A01 — P0 / Executed — Frontend cannot produce a release build.**
Evidence: frontend/src/components/SharePanel/SharePanel.tsx imports a nonexistent named QRCode export; ReceiverService.ts:279,298,400 has ArrayBuffer/Blob typing failures; remaining diagnostics are unused imports/variables.
Action: fix the import and actual byte-buffer types, remove dead declarations, and keep strict checks enabled.
Acceptance: clean install followed by build succeeds without disabling checks or broad unsafe casts.

**A02 — P0 / Executed — Backend test sources are stale.**
Evidence: backend/src/test/java/com/peerlink/signaling/SessionManagerTest.java:49 references receiverPeerId after the production model changed to receiverPeerIds.
Action: settle the v1 peer model and update behavioral tests. TurnCredentialServiceTest also expects one STUN-only entry while the current fallback returns four entries; that additional mismatch is source-observed, not an executed failure.
Acceptance: all backend tests compile and execute, including changed membership and TURN contracts.

**A03 — P1 / Executed and Source — No functioning regression gate.**
Evidence: lint reports 19 errors/2 warnings; frontend/package.json has no test script; no .github workflow found. test_webrtc.js is a browser experiment, not an assertion-based end-to-end test.
Action: fix reported issues, add focused service/store and browser tests, and gate pull requests on frontend build/lint/tests plus backend tests.
Acceptance: a clean checkout can run the documented suite; failures block release.

### Transfer correctness

**A04 — P0 / Source — Async receive work is not serialized.**
Evidence: useFileTransfer.ts dispatches onDataChannelMessage(event) without sequencing. ReceiverService.ts:63 awaits reset/database creation and :173 clears the flush buffer before awaiting storage.
Impact: ordered DataChannel delivery does not order asynchronous completion. Binary processing, completion, and the next file's metadata can overlap with database writes and mutate shared receiver state.
Action: a per-channel ordered processing queue with bounded buffering and explicit transfer sessions; await all writes before finalization.
Acceptance: delayed IndexedDB operations and back-to-back files never mix metadata, bytes, status or cleanup.

**A05 — P0 / Source — Sender completion does not mean receiver completion.**
Evidence: TransferService.ts:122-126 sends transfer-complete and immediately calls completeTransfer; there is no receiver acknowledgment.
Impact: UI reports success and starts the next file before receiver persistence, validation or save preparation succeeds.
Action: explicit sent, received, checked, ready-to-save and completed states; transfer-specific acknowledgment and timeout.
Acceptance: receiver storage/check failures reach the sender; next file cannot reset unfinished receiver work.

**A06 — P0 / Source — Sparse resume cannot address original chunk positions.**
Evidence: TransferService.ts:197 retransmits bare binary chunks; ReceiverService.ts:145 assigns chunkIndex++ by arrival. No index accompanies a resumed chunk.
Impact: requested gaps can be stored in different positions, overwrite existing records, or append incorrectly.
Action: versioned transfer frames carrying transfer ID, index, length and bounded payload; persist the original negotiated chunk geometry.
Acceptance: non-contiguous missing ranges recover byte-for-byte without retransmitting all stored chunks.

**A07 — P0 / Source — Reload recovery does not reconstruct a transfer.**
Evidence: useTransferStore.ts resumeTransfer only maps existing queue items; after reload the queue is empty. App.tsx handleResume always joins as receiver. Sender File objects are not persisted/reselected. Small-file assembly uses the in-memory chunks array instead of rebuilding from persisted chunks.
Action: restore receiver state from durable records, provide sender re-selection with file-identity checks, and resume the correct role.
Acceptance: either side can reload mid-transfer and resume through a documented workflow; wrong files and expired rooms produce actionable messages.

**A08 — P0 / Source — Cancellation can overlap two send loops.**
Evidence: TransferQueue.tsx calls only store.cancelTransfer; it does not call the transport cancellation function. The hook advances on cancelled state. TransferService awaits reads/hashing/drain but does not consistently recheck cancellation after those waits. Progress/failure/completion store actions target whichever transfer is currently active.
Impact: old work can continue sending or mutate the next queued file.
Action: one controller/abort signal per transfer; all state writes keyed by ID; await stopped sender before advancing; send a cancellation control message.
Acceptance: cancel during read, buffer wait, resume and finalization; the next file remains correct and the receiver sees cancellation.

**A09 — P1 / Source — Receive completeness is not checked independently of content checks.**
Evidence: ReceiverService.ts:259 iterates received chunks for medium files without first requiring exact bytes/count against metadata; assembly branches allow an unverified download when expected check data is absent. Completion fields are trusted separately from original metadata.
Action: enforce agreed metadata, exact total bytes/count, required fields and valid state transitions before finishing; define whether unverified downloads are permitted and label them explicitly.
Acceptance: premature completion, absent fields, inconsistent sizes, duplicate chunks and zero-byte files follow deterministic, tested outcomes. This is functional protocol validation, not analysis of cryptographic algorithms.

**A10 — P1 / Source — Backpressure timeout silently permits sending to continue.**
Evidence: TransferService.ts:134 resolves after 30 seconds even if the buffer remains high; no close/error/cancel rejection and timer is not cleared on normal drain.
Action: abortable drain loop that rechecks readyState and buffer level, cleans listeners/timers and times out with a recoverable failure.
Acceptance: a stalled or closed channel stops promptly with no extra sends and no retained listeners.

**A11 — P1 / Source — Chunk sizing relies on sender browser detection.**
Evidence: ChunkingService.ts uses a sender-only Firefox user-agent cap; no use of negotiated SCTP maxMessageSize. Resume recalculates sizes rather than using the stored agreement.
Action: negotiate capabilities and bound frame sizes to the active connection's limit; preserve chunk geometry across resume.
Acceptance: both transfer directions work across supported browsers at each size boundary. The browser API exposes the negotiated maximum: [MDN maxMessageSize](https://developer.mozilla.org/en-US/docs/Web/API/RTCSctpTransport/maxMessageSize).

### Connection and backend lifecycle

**A12 — P0 / Source — Join is sent before the receiver is ready for an offer.**
Evidence: App.tsx handleJoinRoom sends join before awaiting initConnection; useWebRTC.ts ignores messages when pcRef is null.
Impact: an offer arriving during TURN fetching can be dropped.
Action: initialize capabilities/peer state before announcing readiness, or queue early signaling until initialization completes; make setup idempotent.
Acceptance: slow TURN fetches and repeated mounts do not lose negotiation.

**A13 — P1 / Source — Multi-receiver architecture is incomplete.**
Evidence: useWebRTC.ts creates multiple peer connections but every channel replaces one global dataChannel; useConnectionStore and ReceiverService hold one transfer context. Backend state is room-wide rather than peer-pair-specific.
Impact: the newest receiver can replace the transfer destination; simultaneous negotiations share state.
Action: explicitly limit v1 to two peers, or implement per-peer connection, state, queue and delivery acknowledgments end to end. Recommended plan: two peers for v1.
Acceptance: additional joins are clearly rejected for v1 without disrupting the existing transfer.

**A14 — P1 / Source — Reconnection is not an implemented recovery loop.**
Evidence: SignalingService.ts records socket closure but does not reconnect; useWebRTC does not restart ICE; pauseCurrentTransfer has no caller. No connected notification is sent to match the backend transition, and DISCONNECTED + offer transitions to IDLE rather than OFFERING.
Action: one explicit connection/retry state machine with bounded backoff, readiness, role retention and recovery handoff.
Acceptance: network interruption and signaling restart either recover or stop with a useful retry action; no indefinite connecting/resuming states.

**A15 — P1 / Source — Signaling does not enforce room membership for relay.**
Evidence: SignalingHandler.java:89-125 and :157-170 check room existence, then use targetId to look up a session globally without verifying sender and target membership.
Action: authorize membership and allowed roles before every relay/state update; resolve destinations from the room; reject invalid envelopes safely.
Acceptance: backend isolation tests ensure messages never cross room boundaries and nonmembers cannot change state.

**A16 — P1 / Source — Room ownership and mutations are not atomic.**
Evidence: SessionManager.java:63 checks null initiator and assigns without locking; mutable room state is read/updated separately. RoomService creates unowned rooms; leave does not remove membership; disconnected initiator ownership is retained.
Action: atomic room operations, explicit creator capability/role claim, idempotent leave and a bounded reconnect lease.
Acceptance: simultaneous joins have one owner; leaving and reconnecting yield a consistent membership/state model.

**A17 — P1 / Source — Socket writes and resource limits need hardening.**
Evidence: SignalingHandler.java:218 writes directly from multiple event paths; receiver lists and room creation have no application-level caps or rate policy. cleanupStaleRooms drops session-map entries without closing sockets and can expire a long transfer with no signaling traffic.
Action: serialized/bounded socket sends, explicit message/session/room limits, heartbeat-aware expiry, consistent close cleanup and safe malformed-message errors.
Acceptance: concurrency and expiry tests pass; sustained overload is bounded; live transfer recovery does not lose its room unexpectedly.

**A18 — P1 / Source — Deployment configuration disagrees with runtime usage.**
Evidence: frontend/.env.example gives VITE_WS_URL=ws://localhost:8080, but App uses it as the complete URL and needs /ws/signal. Room creation defaults to localhost while TURN fetch uses a relative /api path.
Action: central URL configuration, validated environment examples, same-origin production defaults, response.ok checks, fetch deadlines and documented SPA/WebSocket reverse-proxy routing.
Acceptance: documented local, mobile-on-LAN and HTTPS deployment setups work without source edits.

### Storage, performance and operations

**A19 — P1 / Source — Large-file saving is triggered outside a user gesture.**
Evidence: ReceiverService.ts:365 calls showSaveFilePicker from asynchronous receive completion.
Action: obtain a save destination from an explicit user action, or display a ready-to-save button; preserve bytes if the picker is cancelled.
Acceptance: saving a large file succeeds after explicit user interaction and picker cancellation leaves it retryable. This API requires transient user activation and has limited browser availability: [MDN showSaveFilePicker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showSaveFilePicker).

**A20 — P1 / Source — Unlimited-size and storage claims are not supported.**
Evidence: streamToBlob collects every chunk; every receive persists bytes to IndexedDB; quota failures are logged and retained only as an in-memory failed-index set. No storage preflight/retention policy.
Action: quota estimation and reserve, bounded receive flow, visible storage failures, optional disk-backed receiving, explicit fallback size limits, expiry/discard controls.
Acceptance: quota exhaustion pauses/fails clearly without claiming completion; unsupported large downloads are explained before transfer.

**A21 — P2 / Source — Per-chunk state changes trigger excessive history work.**
Evidence: store.updateProgress replaces queue on every chunk; TransferHistory effect depends on queue and re-queries history/paused records. saveChunks recounts stored chunks after each batch. Resume rereads the full file for final check data.
Action: throttle UI updates separately from byte accounting; refresh history on lifecycle events; profile batch writes/counts and cache reusable transfer metadata.
Acceptance: record throughput, write latency, render frequency and memory on representative devices; no repeated history queries per chunk.

**A22 — P1 / Source — TURN credential service lacks an operational contract.**
Evidence: TurnCredentialService.java assumes a one-hour expiry, uses default RestTemplate without explicit timeouts, caches response and expiry separately, and labels a public TURN fallback STUN-only. Raw exception logging can include the request URL containing the provider secret.
Action: verify provider expiry semantics, use explicit deadlines and synchronized refresh, redact credentials/URLs, make fallback policy explicit, and limit credential endpoint usage.
Acceptance: provider outage/slow response/expiry tests return truthful status; logs contain no provider keys. Cache duration is not proof of credential expiration.

**A23 — P1 / Source — No reproducible deployment or release runbook.**
Evidence: no CI/deployment/container configuration or project root README found; root backend dev script is Windows-specific.
Action: pin supported runtimes, document Windows and Unix commands, health/readiness endpoints, TLS/WSS proxy settings, environment variables, rollback and clean-checkout installation.
Acceptance: deploy from a clean checkout and perform a real off-LAN/forced-relay transfer.

**A24 — P1 / Source — Backend is single-instance stateful infrastructure.**
Evidence: SessionManager stores all peers/rooms in process memory.
Action: document single-instance v1 with restart effects and connection limits. Before horizontal scaling, design session affinity and cross-instance signaling/state coordination.
Acceptance: deployment topology is explicit; restart and expiry behavior are tested.

**A25 — P2 / Source — Observability and dependency maintenance are missing release evidence.**
Evidence: console/log statements exist, but no measured release baseline, dependency update workflow, vulnerability report, or operational metrics configuration was found.
Action: structured redacted connection/transfer failure codes, aggregate latency/failure/relay metrics, dependency/license inventory and scheduled update checks.
Acceptance: diagnose a failed transfer without collecting file content or sensitive URLs; record scan results and triage actual advisories. This audit does not assert dependencies are vulnerability-free.

### Product, accessibility and documentation

**A26 — P1 / Source — Some failures only reach invisible logs.**
Evidence: App.tsx create/join catches call addLog, but logs is unused; no error boundary; fetch status is not checked. useFileTransfer parses JSON outside the receiver's catch and does not await resume/receiver operations.
Action: typed, user-facing error mapping; catch async paths; retry/discard affordances and an error boundary.
Acceptance: API errors, malformed messages, denied storage and disconnects produce recoverable UI states instead of a silent stall.

**A27 — P2 / Source — Keyboard and assistive-technology support is incomplete.**
Evidence: DropZone.tsx has a clickable div with no keyboard handler, role or tabIndex; history discard buttons are symbol-only; progress/focus behavior needs manual review.
Action: native button/label semantics, accessible names, progress announcements, focus management, contrast/reduced-motion checks.
Acceptance: keyboard-only send/receive/retry/cancel works; automated accessibility checks and screen-reader review pass.

**A28 — P2 / Source — Queue/history lifecycle and UX are inconsistent.**
Evidence: queue retains completed File objects; sender sessions are not written to the history database; receiver active sessions appear in getPausedTransfers; discard can remove currently receiving records. The file picker disappears once a room exists, and no onPause is supplied from App.
Action: retain bounded history metadata, release File references, distinguish active/resumable/history states, guard discard and expose supported add-more/pause actions.
Acceptance: sender and receiver history is truthful; discard cannot race active writes; long sessions do not retain all selected files.

**A29 — P1 / Source — Planning and privacy claims need correction.**
Evidence: .planning claims headers per chunk, full recovery, hashes-only persistence and unlimited file size, while implementation differs. It says TURN never relays file data and max-bundle prevents private IP exposure.
Action: reconcile requirements against executed evidence. Explain direct vs relayed paths, browser-local stored bytes and history retention; do not promise IP privacy based on bundlePolicy.
Acceptance: docs match tested behavior. TURN can relay traffic when a direct path is unavailable: [MDN WebRTC protocols](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols). Provider secrets remain server-side; temporary TURN credentials necessarily reach the browser.

**A30 — P2 / Source — Repository hygiene and onboarding are unfinished.**
Evidence: generated files remain tracked despite .gitignore; .planning is ignored even though some planning files are tracked; frontend README is a scaffold; no root license found.
Action: preserve the dirty work first, remove generated artifacts from tracking without deleting source, decide which planning artifacts are shared, add README/architecture/contributing docs and choose a license with the owner.
Acceptance: fresh clone has no generated files and build/test execution leaves tracked files clean; source publication preserves existing history.

## Review boundaries and follow-up evidence

- Findings apply to the dirty local snapshot, not just commit 3caf0ac.
- No application fixes were made in this audit.
- Security findings concern defensive application controls and secret handling; no exploitation was performed.
- Browser interoperability, multi-GB memory behavior, mobile UX, throughput, provider TTLs and production configuration remain unverified.
- See [implementation plan](IMPLEMENTATION_PLAN.md) for sequencing, acceptance tests and release gates.

