# PeerLink implementation continuation plan

Date: 2026-12-22
Baseline: local 3caf0ac plus existing uncommitted changes.
Audit: [REPOSITORY_AUDIT.md](REPOSITORY_AUDIT.md)

## Goal and scope

Finish v1 as a dependable browser-to-browser transfer product with one sender and one receiver, sequential files, explicit receive/save status, reliable cancellation and supported recovery. Preserve React, Spring Boot, WebRTC and Dexie. Do not start preview, ZIP export, LAN discovery, PWA or multi-receiver broadcast until the release gates pass.

One receiver is a recommended v1 scope decision, not a claim that the existing partial multi-receiver work should be deleted. Preserve that work in the baseline. If broadcast is required for v1, add a separate per-peer architecture milestone and revise estimates.

This plan continues Phase 7 while reopening the incomplete acceptance criteria from earlier phases. Existing checkmarks are historical implementation claims, not proof of release readiness.

## Execution rules

- Snapshot and inspect existing uncommitted work before changing it; do not reset, overwrite, or commit it indiscriminately.
- Use focused codex/ branches and draft PRs. Each PR links findings, adds relevant regression evidence and updates acceptance status.
- Keep sender and receiver compatibility explicit when changing wire formats. Add a protocol version and reject incompatible versions clearly.
- Preserve browser-local received bytes until save/discard/retention policy permits deletion.
- Do not weaken standard WebRTC transport protections or replace established cryptographic libraries.
- Public documentation describes supported browser/size limits and TURN relay behavior honestly.
- Documentation-only audit publication does not upload the local source tree. Source/history reconciliation is the first implementation task.

## Ordered milestones

Estimates are rough engineer-days for one developer, excluding provider setup delays and access to real devices. Start with M0; revise after M2.

| Milestone | Effort | Depends on | Findings | Exit gate |
| --- | --- | --- | --- | --- |
| M0 — Preserve and reconcile the baseline | 0.5–1 | None | A29,A30 | Source history and dirty changes preserved; repository onboarding plan agreed. |
| M1 — Restore build and automated gates | 1–2 | M0 | A01–A03,A18,A23 | Frontend build/lint and backend tests green on clean checkout and CI. |
| M2 — Stabilize connection and room lifecycle | 2–4 | M1 | A12–A18,A22,A24 | Reliable two-peer setup; isolation and recovery-state tests pass. |
| M3 — Make transfer delivery transactional | 3–5 | M2 | A04–A06,A08–A11,A26 | Sequential files, acknowledgments and cancellation survive delayed processing. |
| M4 — Finish durable resume and saving | 3–5 | M3 | A07,A14,A19,A20,A28 | Reload/reconnect/save-cancel/quota tests pass across supported storage paths. |
| M5 — Performance, usability and accessibility | 2–3 | M4 | A21,A25–A29 | Measured resource behavior and usable keyboard/mobile/error flows. |
| M6 — Deployment and release validation | 2–4 | M5 | A03,A11,A17–A25,A29,A30 | Reproducible deployment, browser matrix and release evidence complete. |

Approximate total: 14–24 engineer-days. This is a planning range, not a delivery commitment.

## M0 — Preserve and reconcile the baseline

1. Record current HEAD, source diff and untracked source files; preserve a local recovery snapshot.
2. Inspect tracked generated files, agent scaffolding and scratch outputs. Run a secret scan before source publication; do not assume the ignore file removed previously tracked content.
3. Connect the local project to cpratham16/Peerlink. The destination was empty at audit start; these audit documents may now be its initial commits. Reconcile those documentation commits with the local history in an integration branch without force-pushing over either history.
4. Commit coherent existing source work separately from generated-file cleanup and the audit.
5. Establish docs/ as the durable shared plan location. Reconcile .planning/STATE.md, ROADMAP.md and REQUIREMENTS.md, preserving historical records and replacing the stale Phase 1 next action with M1.
6. Write root README with architecture, current limitations, setup and validation commands. Ask the owner to choose a license before adding one.

Acceptance: existing user changes are recoverable; source and documents can be reviewed in GitHub; generated caches are untracked; builds do not dirty tracked artifacts.

## M1 — Restore build and automated gates

Suggested PR: codex/restore-build-gates

- Fix QRCode import, unused declarations and byte-buffer types.
- Address lint errors and hook warnings by correcting component lifecycle/dependencies; do not suppress the entire ruleset.
- Update backend tests to the selected two-peer contract; test the actual TURN fallback behavior.
- Add frontend test scripts/configuration and a small smoke suite for queue transitions, protocol parsing and persistence.
- Add GitHub Actions for clean frontend install/build/lint/tests and Java 21 Gradle tests; pin/document the Node runtime required by the installed Vite version.
- Correct .env.example WebSocket endpoint and consolidate URL derivation. Check HTTP status, payload shape and timeouts.

Acceptance commands:
- npm ci
- npm --prefix frontend ci
- npm --prefix frontend run build
- npm --prefix frontend run lint
- npm --prefix frontend run test -- --run (new script)
- Windows: cd backend, then .\gradlew.bat test
- Unix: cd backend, then ./gradlew test

Do not mark backend tests passing merely because compileJava succeeds.

## M2 — Stabilize connection and room lifecycle

Suggested PRs: codex/signaling-lifecycle and codex/room-isolation

- Document room/peer state transitions and legal message types.
- Bound v1 rooms to sender plus one receiver; reject extra peers explicitly.
- Make room owner assignment, join, leave and state transitions atomic; define reconnect ownership leases.
- Enforce sender/target membership and role on every relay. Parse malformed/oversized messages into bounded, safe errors.
- Serialize WebSocket outbound writes; set room/session/message limits and explicit cleanup behavior.
- Initialize the receiver before join or buffer early messages until ready. Prevent duplicate setup and dispose timers, connections and listeners.
- Handle connected, disconnected and retry transitions consistently on both sides. Add bounded reconnect/ICE recovery and a single recovery coordinator.
- Add TURN timeouts, safe logging, provider TTL validation and a truthful fallback indicator.

Acceptance tests:
- Slow credential fetch followed by immediate offer.
- Duplicate join, simultaneous join, third peer, leave/rejoin, owner disconnect and expired room.
- Unauthorized/nonmember and wrong-room messages rejected before state mutation.
- Signaling-only disconnect while a DataChannel remains healthy.
- Timers/listeners cleaned after failed setup and repeated retry.

## M3 — Make transfer delivery transactional

Implemented on `codex/transfer-protocol`. See [protocol v1, limits and test commands](TRANSFER_PROTOCOL.md).

- Define protocol v1 with transfer ID on every message, indexed data frames, declared lengths, negotiated chunk size, acknowledgment, cancel, error and resume controls.
- Use an ordered receive queue owned by a transfer session; bound pending data and await database writes before finalization.
- Separate bytes queued for sending from bytes received, checked and ready to save.
- Require receiver acknowledgment before finishing the sender and advancing the queue.
- Key every store update by transfer ID; eliminate dependence on a mutable global active ID inside asynchronous work.
- Use AbortController or equivalent cancellation through reading, buffer waits, checks and finalization; stop old work before dispatching the next item.
- Recheck channel and buffer state after every wait; treat timeout as failure, not permission to keep sending.
- Validate metadata, chunk indices, lengths, exact byte/count totals and required completion fields.
- Keep existing standard file-check implementations; test functional correctness and known expected outputs.

Acceptance tests:
- Three files back-to-back while database writes and completion are deliberately delayed.
- Cancel file 1 during read/buffer wait/finalization and confirm file 2 remains exact.
- Duplicate, stale, out-of-order logical indices, truncated payload and early completion.
- Receiver failure reaches sender; success is never reported from send() alone.
- Empty file and sizes just below/at/above 1 MiB, 100 MiB and 1 GiB.
- Connection-specific message limits respected in both directions.

## M4 — Finish durable resume and saving

Implemented on `codex/durable-resume`. See [recovery behavior and limitations](TRANSFER_PROTOCOL.md#recovery).

- Persist immutable transfer identity, agreed chunk geometry, confirmed indices and recoverable status.
- On reload, rebuild receiver queue/progress from durable records; use persistent bytes for all supported file tiers.
- Restore sender role and request file re-selection where required. Reject a different file before resuming.
- Implement bounded, validated missing ranges; store retransmissions at their original indices, idempotently.
- Prevent repeated resume-init loops from reactive updates; use request IDs/states/timeouts.
- Integrate disconnect with pause/flush; distinguish durable from pending chunks.
- Obtain save destination via user gesture or expose a ready-to-save action. Cancelling the picker must retain data.
- Estimate storage capacity; display quota failures and stop intake safely. Add explicit fallback size limits and retention/discard policy.
- Prevent discard while active work still owns the database records.

Acceptance tests:
- Receiver reload, sender reload/reselection, both sides reconnect and expired room.
- Non-contiguous gaps including the first and final partial chunk.
- Wrong file selected; no missing chunks; duplicate resume request; storage write failure.
- Save picker cancellation followed by successful retry.
- Browser without File System Access support; explicit bounded Blob path.
- Final downloaded bytes equal source bytes after every recovery case.

## M5 — Performance, usability and accessibility

Implemented on `codex/transfer-ux-performance`. See [measurements, accessibility checks and remaining manual validation](validation/M5.md).

- Refresh history on lifecycle changes, not every chunk; throttle progress presentation without losing byte accounting.
- Release completed File references and bound retained records; include accurate sender and receiver history.
- Measure DB write latency, render rate, main-thread stalls, peak memory and throughput before optimizing.
- Move CPU-heavy work to a worker only if profiling establishes a need; avoid loading all bytes into memory on the supported large-file path.
- Provide structured user-facing errors and retry/discard actions; add an error boundary and handle asynchronous failures separately.
- Make the drop zone keyboard accessible; add meaningful names, focus handling and restrained progress announcements.
- Confirm responsive layout, dark/light contrast, reduced motion, long filenames and zero-byte status.
- Clarify consent, receive vs save state, local byte retention, direct vs relayed connections and supported size limits.

Acceptance: keyboard-only complete workflow; manual screen-reader/mobile review; no raw exception-only failures; measured memory and query behavior recorded in docs/validation.

## M6 — Deployment and release validation

Implemented on `codex/release-readiness`. See [deployment](DEPLOYMENT.md) and [validation status](validation/M6.md). [Production preparation](validation/PRODUCTION.md) adds packaging, alert checks and rollback rehearsal. Release approval and tagging remain open.

- Add deployment configuration and a runbook covering HTTPS/WSS, SPA receive routes, health/readiness, allowed origins, provider configuration, shutdown and rollback.
- Explicitly support one signaling instance initially. Record restart/reconnect effects and limits.
- Add privacy-preserving operational metrics and safe error correlation; avoid file content, provider secrets and invite URLs in telemetry.
- Run dependency/secret/license scans and review real findings.
- Execute the browser/network matrix below and attach reproducible evidence.
- Reconcile requirement status with results and publish known limitations; tag a release only after gates pass.

## Validation matrix

| Dimension | Required coverage |
| --- | --- |
| Browsers | Chrome to Chrome; Chrome to Firefox both directions; Chrome to Safari both directions. Record OS/browser versions; include real Safari/iOS validation, not only automated WebKit. |
| Sizes | 0 bytes, tiny, tier-boundary cases, 100 MiB, 1 GiB and >1 GiB on capable devices. Use generated nonsensitive files. |
| Queue | 1 file, several files, cancel waiting/active/finalizing, add more if supported, same filenames. |
| Recovery | Receiver reload, sender reselection, network interruption, expired room, server restart, repeated resume. |
| Storage | Low quota, failed write, denied picker, cancelled picker, unavailable storage, retention/discard. |
| Network | Same LAN, separate networks, forced TURN relay, high latency and stalled/closed channel. |
| Defense | Invalid envelopes, room isolation, rate/size caps, concurrent joins and sends; no live third-party testing. |
| UX | Keyboard, screen reader, mobile layout, error recovery, visible saving and verification states. |

For each result record commit SHA, versions, file sizes, duration, peak memory where available, outcome and sanitized diagnostics. CI browser tests are necessary but cannot substitute for real cross-network/real-device checks.

## Release gate

- [ ] Clean checkout builds and all automated gates pass.
- [ ] No unresolved P0 findings; P1 findings fixed or explicitly release-scoped with tested limitations.
- [x] Sequential files and cancellation pass with delayed receive processing.
- [x] Reload/reconnect recovery is byte-exact on supported paths.
- [x] No premature sender success; receiver and save states are truthful.
- [x] Room isolation, resource bounds and secret-redaction tests pass.
- [ ] Browser/network matrix recorded; published file-size limits match evidence.
- [x] Deployment, monitoring, retention and rollback documented.
- [ ] Existing requirements reconciled with evidence, including corrected TURN/privacy claims.

## After v1

Prioritize from user feedback: previews, batch download, richer history and transfer charts, then PWA/offline shell. Treat multi-receiver broadcast and horizontal signaling scale as separate architecture projects. Keep account systems and server-side file storage out of scope unless product requirements change.

## Progress on 2026-12-23

M0 preserved the original working tree locally and imported a source snapshot onto the GitHub documentation history. The original local history and local tooling remain separate. A pattern scan of both new source commits found no matching private keys, common provider tokens or machine paths. M6 removed the original public TURN fallback settings. License selection remains with the owner.

M1 restored the TypeScript build, lint and Java tests. It added Vitest coverage, a GitHub Actions workflow and shared endpoint configuration. The local clean clone passed both npm installs, build, lint, 8 frontend tests and 23 backend tests. See the [setup instructions](../README.md).

M2 implemented [room isolation and connection recovery](SIGNALING.md). The server enforces two participants. Tests cover role checks, reconnect leases, TURN rotation, retry limits and local browser transfers. A live provider and off-LAN network matrix remain open.

M3 introduced [indexed frames, receipts and cancellation](TRANSFER_PROTOCOL.md). M4 restores the pending queue and receiver progress, verifies reselected files and supports retries after quota or save failures. The M4 production build, lint, 43 frontend tests and 22 backend tests passed locally. The optional Chrome suite checked every byte for transfers immediately below, at and above 1 MiB, 100 MiB and 1 GiB over loopback WebRTC. M5 added sampled progress, delivery receipts, explicit consent, responsive layouts and keyboard workflows. See [M5 validation](validation/M5.md) and [M6 release evidence](validation/M6.md).

