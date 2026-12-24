# PeerLink

PeerLink transfers files between browsers. A Spring Boot server creates rooms and exchanges WebRTC signaling messages. The React client sends file bytes over a WebRTC DataChannel. TURN servers may relay encrypted traffic. Received chunks and history can persist in the receiving browser's IndexedDB.

Phase 7 supports one sender and one receiver. A dropped signaling socket can reconnect while the file channel stays open. See [room access and reconnect behavior](docs/SIGNALING.md). The sender advances after the receiver verifies and acknowledges a file or the current item fails or is cancelled. Both tabs must run [transfer protocol v1](docs/TRANSFER_PROTOCOL.md). A confirmation means the receiver has a verified browser copy. Use **Save** in Activity to write it to disk. Automatic download is attempted for files below 100 MiB. Delete stored copies to reclaim browser space. Keep the original until you have checked the saved file. Both peers can reload the same tabs and resume while the room is live.

## Send and receive

Choose files with the keyboard, file picker or drag and drop. Share the link with one trusted person. A new receiver chooses **Accept files** before connecting. This accepts all files in that room. **Decline** returns home. The connection display reports the selected direct or relay route when the browser exposes it.

**Activity** shows the last 50 confirmed sender receipts and local receiver copies, five at a time. A sent receipt contains metadata only. Deleting one leaves the original file untouched. Received copies stay available until deleted or cleared by the browser.

## Resume or recover a file

- **Sender** — Wait for the initial file check before sharing the link. After reloading, select each original file as prompted. PeerLink checks its contents before continuing, even if another file has the same name and size.
- **Receiver** — Reconnect in the same tab within the room's 90-second reconnect window. PeerLink reads the committed chunks and requests only missing data. **Activity** keeps verified copies available for saving even after a room expires.
- **Out of space** — Delete unneeded copies in the receiving browser or free space on the device. Select **Retry transfer** on the sender. The receiver keeps the last committed batch.
- **Save interrupted** — Select **Save** again. Cancelling or failing to write a destination leaves the browser copy intact. Without a streaming file picker the maximum supported file is 256 MiB.

Recovery needs site storage and a live room. Closing a tab can lose its room credential. Clearing site data or browser eviction can remove local copies. See [recovery and storage limits](docs/TRANSFER_PROTOCOL.md#recovery).

## Run locally

Use Node.js 24 with npm and JDK 21. The repository includes a Gradle wrapper. Install both locked dependency trees from the repository root.

```sh
npm ci
npm --prefix frontend ci
```

On Windows, run `npm run dev` from the root. On macOS or Linux, run `./gradlew bootRun` in `backend` and `npm --prefix frontend run dev` from the root in a second terminal.

Open [localhost on port 5173](http://localhost:5173). Select a small test file and open the generated link in another browser profile. The development server proxies `/api` and `/ws/signal` to port 8080. A localhost link only works on the same device.

### Configuration

The defaults work locally without an environment file. For a separate backend, copy [the frontend example](frontend/.env.example) to `frontend/.env.local` and set `VITE_API_URL` to the backend origin. Signaling uses the matching WebSocket origin and `/ws/signal` unless `VITE_WS_URL` overrides it. Use HTTPS and WSS on remote hosts. Route receive links under `/receive/` to the SPA.

Set `FRONTEND_URL` on the server for a different browser origin. Setting both `METERED_DOMAIN` and `METERED_SECRET_KEY` enables automatic creation and rotation of short-lived Metered TURN credentials. Keep those values out of frontend configuration. When no valid managed credential is available, the client uses public STUN only. Some networks require TURN. Live relay availability remains unverified.

## Deployment and release checks

The [deployment runbook](docs/DEPLOYMENT.md) covers the single-instance TLS deployment, certificate and provider setup, private health and Prometheus endpoints, smoke tests, scans and rollback. Use a fresh deployment with the matching client and server. See [production candidate validation](docs/validation/PRODUCTION.md) for the tested package, preflight and outstanding release gates.

## Verify changes

Run the following from the root.

```sh
npm --prefix frontend run build
npm --prefix frontend run lint
npm --prefix frontend run test -- --run
```

In `backend`, run `.\gradlew.bat test` on Windows or `./gradlew test` on macOS or Linux. The first run needs access to dependency registries. [CI](.github/workflows/ci.yml) runs both suites on Linux.

For the local browser suite, leave ports 5173 and 8080 free and run `npm run test:e2e` from the root. It starts both services. Windows uses installed Chrome. On Linux or macOS, install Chromium first with `npx playwright install chromium`. The suite uses isolated browser contexts and local ICE candidates.

## Continue development

- [Implementation plan](docs/IMPLEMENTATION_PLAN.md) lists milestones and acceptance criteria.
- [Repository audit](docs/REPOSITORY_AUDIT.md) describes the original failures.
- [M5 performance and accessibility measurements](docs/validation/M5.md) describe the local results and validation limits.
- [Phase 7 status](.planning/STATE.md) tracks current progress and open validation.
