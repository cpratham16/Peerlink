# PeerLink

## What This Is

PeerLink is a real-time, browser-to-browser P2P file sharing platform built on WebRTC. Users can transfer files of any size directly between browsers — no cloud storage, no upload/download round-trip, no server touching the file data. A lightweight Spring Boot signaling server orchestrates connection establishment via a WebSocket state machine, then steps aside while files flow peer-to-peer with DTLS encryption.

## Core Value

Zero-cloud direct transfer: any file, any size, browser to browser — fast, private, and free of storage costs.

## Requirements

### Validated

- [x] Multi-file transfer in a single session (Validated in Phase 06: multi-file-transfer-history)

### Active

- [ ] Peer connection established via WebSocket signaling with a defined state machine (IDLE → OFFERING → ANSWERING → CONNECTED → DISCONNECTED)
- [ ] Adaptive chunk sizing based on file size tier (Tiny <1MB → 16KB, Medium 1–100MB → 64KB, Large 100MB–1GB → 256KB, Huge >1GB → 1MB)
- [ ] Backpressure / flow control merged into chunk transfer loop (bufferedAmount high watermark check, back-off strategy)
- [ ] Checksum per chunk for corruption detection (CRC32 for medium, SHA-256 + Merkle tree for large/huge)
- [ ] Metadata header sent before each binary chunk; transfer-complete signal from sender
- [ ] Resume transfer protocol: IndexedDB state persistence on receiver, NACK list on reconnect, sender re-sequences missing chunks only
- [ ] QR code sharing for mobile-friendly session invite
- [ ] Shareable link / room code sharing
- [ ] Full-featured React frontend with dark/light mode toggle, drag-and-drop, transfer history, speed metrics, progress visualization
- [ ] Spring Boot backend handling signaling, STUN/TURN config, and session management
- [ ] File preview for common types (images, PDFs, text) — post-transfer or inline

### Out of Scope

- Server-side file storage — files never touch the server; this is core to the product identity
- Native mobile app — web-first; PWA-style mobile support via responsive design is acceptable
- User accounts / authentication for v1 — sessions are ephemeral and link/QR based
- End-to-end server relay for file data — TURN is only for ICE traversal, not data relay
- Real-time chat alongside transfer — out of scope for v1

## Context

- **P2P via WebRTC**: Browser DataChannel API carries all file bytes; signaling server only bootstraps the WebRTC handshake
- **Signaling state machine**: States prevent race conditions during rapid offer/answer exchanges and enable safe reconnection
- **Chunking tiers**: Four tiers sized to balance JSON overhead, WebRTC MTU, chunk-event count, and resume granularity
- **Verification tiers**: SHA-256 whole-file for tiny, CRC32 per chunk for medium, SHA-256 per chunk + Merkle tree for large, Merkle + IndexedDB offset map for huge
- **IndexedDB for resume**: Receiver-side persistence survives page reload; NACK protocol avoids re-sending already-received chunks
- **Stitch for UI design**: Frontend design contracts generated via Stitch MCP before coding
- **Target users**: Developers, teams, and power users who want fast, private, zero-cost file handoffs without cloud overhead

## Constraints

- **Tech Stack — Frontend**: React (Vite), vanilla CSS or CSS Modules, Stitch for UI design spec
- **Tech Stack — Backend**: Spring Boot (Java/Kotlin), WebSocket (STOMP or raw WS), STUN/TURN via Coturn or public STUN
- **Browser API**: WebRTC DataChannel, IndexedDB, Web Crypto API, File System Access API (where supported)
- **File Size**: Functionally unlimited — chunking + resume protocol handle arbitrarily large files
- **Security**: DTLS encryption is default WebRTC behavior; no additional TLS overhead needed for data channel
- **No cloud storage**: Core architectural constraint — signals can touch server, files cannot

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Spring Boot signaling server | User's specified stack; provides robust WS support, easy CORS config | — Pending |
| React + Vite frontend | Modern, fast dev experience; ecosystem match for WebRTC libs | — Pending |
| Adaptive chunk sizing (4 tiers) | Fixed chunk size is a known pitfall; adaptive sizing optimizes for file-size regime | — Pending |
| Backpressure merged into transfer loop | Prevents memory crash under large transfers; coupled concern — separate section would create drift | — Pending |
| IndexedDB for resume state | Survives page reload; browser-native; no server dependency for resume | — Pending |
| Merkle tree verification for large files | Enables partial verification on resume without re-hashing everything | — Pending |
| QR + link sharing (no accounts) | Frictionless for v1; ephemeral session model fits P2P paradigm | — Pending |
| File preview as later phase | Adds complexity; transfer reliability is the core value, preview is enhancement | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-04-18 after Phase 06 completion*
