# Deploying PeerLink

Use one Linux Docker host with Compose v2, one DNS name and one signaling process. The [release matrix](validation/PRODUCTION.md) lists outstanding checks. This configuration does not provision a host, DNS, relay account or a certificate.

## Build a candidate

Build a clean checkout with Node 24 and Java 21. Keep VITE_API_URL and VITE_WS_URL unset so the built client uses its own HTTPS and WSS origin. Keep local environment files outside the checkout. The image build takes only the compiled distribution, server JAR and proxy template. Base images are pinned. Alpine packages are refreshed during a clean build, so retain the tested images for rollback.

```sh
npm ci
npm --prefix frontend ci
npm --prefix frontend run build
(cd backend && ./gradlew test bootJar --no-daemon)
```

## Validate locally

Use a disposable host without a conflicting 172.29.73.0/24 network. Run from the root with no exported overrides to [smoke.env](../deploy/smoke.env). These commands generate a temporary, self-signed certificate and use loopback ports 18080, 18443 and 19090. The smoke script starts a disposable coturn listener on 127.0.0.1:13478 for a forced relay check with generated credentials. It restarts only the peerlink-m6 signaling container. It disables certificate verification in its localhost clients. Never install this key or certificate on a public server.

```sh
mkdir -p build/tls
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout build/tls/localhost.key -out build/tls/localhost.crt
npx playwright install --with-deps chromium firefox webkit
export BUILD_REVISION=$(git rev-parse HEAD)
docker compose --env-file deploy/smoke.env -p peerlink-m6 up --wait --build --wait-timeout 120
node deploy/smoke.cjs
node deploy/check-alerts.cjs
node deploy/rehearse.cjs
npm audit --audit-level=high
npm --prefix frontend audit --audit-level=high
node deploy/security.cjs --bundle
node deploy/test-preflight.cjs
docker compose --env-file deploy/smoke.env -p peerlink-m6 down
```

The rehearsal checks TLS replacement and retained bytes on the private test stack. For an actual image rollback, supply the previous full commit as the argument to `node deploy/rehearse.cjs` after loading the corresponding local image tags. Only use an image pair compatible with this Compose layout. The alert test sends a notification to a disposable HTTP listener on the test network.

The scanner checks the current contents of tracked files, npm license declarations and exported smoke images. It requires Docker and downloads public advisory databases. It never mounts the Docker socket inside the scanner. Review all findings, including dependencies with no fix and license obligations. The release job fails on high or critical vulnerabilities, potential secrets, changes outside the reviewed npm runtime license set or missing image scan coverage. Keep build outputs and reports private. Review image and application notices before redistribution.

## Transfer the candidate

From a clean checkout the bundle command requires image revision labels matching HEAD and produces `build/peerlink-<full commit>/`. It includes the two scanned Linux image archives, the image IDs, a fixed-tag Compose file without build instructions, a preflight script, monitoring examples, runbooks and SHA256SUMS. The output directory must be new for each run. Keep test credentials, local trust overrides and machine-specific secrets out of the bundle. Preserve the previous bundle separately.

Transfer this directory through an authenticated private channel. Record the digest of SHA256SUMS separately at the source, then compare it on the destination before loading images. File checksums alone cannot establish who published them. Use Node 24, a compatible Linux Docker host and the production bundle directory for the steps below. Use a clean shell with no environment overrides. If starting from a source checkout instead, build and validate the package first.

## Configure a host

Use the included `deploy/production.env.example` as a template for a protected file outside Git such as `/etc/peerlink/production.env`. Use a lowercase host without scheme, path or port. Supply the public certificate chain and corresponding unencrypted private key from your certificate manager. Restrict host access to these files. Permit inbound TCP 80 and 443. Port 80 redirects to HTTPS. Management binds to host loopback only. The proxy terminates TLS, serves SPA entry points including /receive/* and forwards /api/* and /ws/signal. The private hop is unencrypted. Keep unrelated containers off this network.

```dotenv
PUBLIC_HOST=share.example.org
TLS_CERT_FILE=/etc/peerlink/fullchain.pem
TLS_KEY_FILE=/etc/peerlink/privkey.pem
```

Compose supplies the Spring prod profile and FRONTEND_URL. Only the edge at 172.29.73.2 is trusted for forwarded source addresses. It overwrites client forwarding headers. If the subnet conflicts, change both service addresses, IPAM and the Tomcat proxy pattern together. Do not add a CDN or shared upstream without revisiting address handling. API requests are limited to 120 per address per minute. Carrier NAT can share this budget. Monitor the 1,024-room and 2,048-socket limits.

For managed TURN, set METERED_DOMAIN to the account label and METERED_SECRET_FILE to an absolute path containing only the provider key. The Spring config tree reads the mounted file as metered.secret-key. Make it readable by container UID 10001 through file ownership or an ACL. Do not put the key in the env file, browser variables, image or logs. Recreate signaling on rotation. Omit both settings for STUN only. A malformed or partial configuration fails startup. During startup, missing credentials or provider outages the app can use Google STUN and direct connections. Restricted networks may need a relay. A short-lived TURN credential is available to API callers and shared across rooms. Set provider spend limits and monitor usage. See [leases](SIGNALING.md#turn).

## Start and observe

Stop the smoke project first. Set mode 600 on the environment file and TLS private key. For the optional TURN key grant read access only to the operator and the signaling container user. Check the host firewall and verify DNS points at the intended host. The preflight checks the Compose configuration, image identities, private management binding, key pair, hostname, trust chain and over seven days of certificate life using a temporary loopback listener. It does not call the provider or validate public DNS. Stage before exposing the host.

```sh
sha256sum -c SHA256SUMS
docker image load -i signaling.tar
docker image load -i edge.tar
node deploy/preflight.cjs /etc/peerlink/production.env
docker compose --env-file /etc/peerlink/production.env up -d --no-build --pull never --wait
curl -fsS http://127.0.0.1:9090/actuator/health/liveness
curl -fsS http://127.0.0.1:9090/actuator/health/readiness
curl -fsS https://share.example.org/receive/check -o /dev/null
```

Confirm a small transfer from two browser profiles and check the saved bytes. Verify the certificate with normal browser trust. Renew through the host certificate manager before expiration and recreate edge with `docker compose --env-file /etc/peerlink/production.env up -d --force-recreate --no-build edge --no-deps` so bind-mounted files are reloaded. Changing the path alone can leave the old certificate mounted. Compare the served certificate with the replacement and recheck WSS after renewal.

The included `deploy/monitoring/prometheus.yml` and `alerts.yml` are host-side examples. Set the relay label to managed only if using TURN, connect Prometheus to your Alertmanager and verify delivery to your actual on-call destination before launch. Scrape `http://127.0.0.1:9090/actuator/prometheus` from the host every 15 seconds. Monitor the public landing page separately. Health covers Spring availability. Test actual WebRTC, relay and saving separately. Suggested initial alerts follow.

| Signal | Response |
| --- | --- |
| Readiness down for 1 minute or public HTTPS unavailable | Check container health, host memory, TLS expiry and port bindings. Pause new invites. |
| peerlink_rooms > 820 or peerlink_sockets > 1638 for 5 minutes | Investigate demand and disconnects. Drain before capacity is exhausted. |
| Sustained increase in peerlink_signal_rejections_total or peerlink_api_seconds_count with result limited | Check browser/server versions and rate budgets. Review edge traffic without storing invite URLs. |
| API result error or rising peerlink_api_seconds_sum divided by count rates | Correlate the X-Request-ID on a failing response with the server's API failure entry. Check process and JVM metrics. |
| peerlink_turn_available stays 0 beyond 5 minutes with managed TURN configured | Check provider status, provisioning, quotas and key rotation. This gauge measures credential availability only. |

Keep proxy access logs off. Do not enable request bodies, HTTP debug traces or provider request logging. The provider request includes a secret query parameter. Do not collect file names, room IDs, invite links, SDP, candidates or tokens in incident reports. Use the timestamp, build ID, status code and server-generated correlation ID. Restrict operator access and expire diagnostic records according to your retention policy. Browser data retention is described in [recovery](TRANSFER_PROTOCOL.md#recovery).

## Drain, stop or roll back

Notify participants and stop distributing invitations. Wait for transfers to finish and check the socket gauge. Stop edge first, then signaling with `docker compose --env-file /etc/peerlink/production.env stop`. Spring has 20 seconds per shutdown phase and Compose allows 35 seconds for the server. Rooms and leases are in memory. A restart invalidates invitations and prevents renegotiation in old rooms. Ask both participants to open a fresh room and select the originals again. Browser copies may remain available in Activity.

For rollback, return to the previous bundle directory, restore the matching configuration and repeat checksum verification, import, preflight, startup and probes. Keep the same Compose project name (peerlink). Deploy the two images together. Check IndexedDB compatibility before downgrading. Save existing browser copies first. Never clear user storage as part of rollback. Adding signaling replicas requires shared, atomic room ownership and routing.
