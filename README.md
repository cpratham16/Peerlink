# PeerLink

PeerLink transfers files between browsers. A Spring Boot server creates rooms and exchanges WebRTC signaling messages. The React client sends file bytes over a WebRTC DataChannel. TURN servers may relay encrypted traffic. Received chunks and history can persist in the receiving browser's IndexedDB.

The project is in Phase 7. Use one sender and one receiver for development. Reconnect, sparse resume, cancellation during a send, multiple simultaneous receivers and large downloads still need end-to-end validation. The sender can report completion before the receiver finishes saving. Check the received file before discarding the original.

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

Set `FRONTEND_URL` on the server for a different browser origin. The server reads `METERED_DOMAIN` and `METERED_SECRET_KEY` for TURN. Keep those values out of frontend configuration. Missing configuration or provider failure activates the existing public STUN and TURN fallback. Relay availability is unverified.

## Verify changes

Run the following from the root.

```sh
npm --prefix frontend run build
npm --prefix frontend run lint
npm --prefix frontend run test -- --run
```

In `backend`, run `.\gradlew.bat test` on Windows or `./gradlew test` on macOS or Linux. The first run needs access to dependency registries. [CI](.github/workflows/ci.yml) runs both suites on Linux.

## Continue development

- [Implementation plan](docs/IMPLEMENTATION_PLAN.md) lists milestones and acceptance criteria.
- [Repository audit](docs/REPOSITORY_AUDIT.md) describes the original failures.
- [Phase 7 status](.planning/STATE.md) tracks current progress and open validation.
