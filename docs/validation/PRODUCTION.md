# PeerLink production candidate

**Deployment status — staged locally.** The [deployment runbook](../DEPLOYMENT.md) describes package verification, startup, monitoring, renewal and rollback. No public host, production credential, live provider or release tag was used. The package records its source commit and image IDs in release.json. GitHub Actions records the Linux results per revision.

## Evidence since M6

Windows 11, Docker Desktop, Chrome 159.0.8154.110, Playwright Firefox 162.0.1 and WebKit 27.2. The [M6 evidence](M6.md) gives baseline checks and limitations. Use generated files only. No peak heap measurement was taken in this pass.

| Check | Result and scope |
| --- | --- |
| Browser compatibility | The Windows WebKit port had no RTCPeerConnection. It displayed a clear fallback at 375 × 812 without admitting a receiver. This is not a Safari transfer result. |
| QR and delivery | The test decoded the actual rendered QR pixels and verified the resulting URL against the room response before using it. Chrome to Chrome took 5.416 s, Chrome to Firefox 7.247 s, Firefox to Chrome 3.081 s and forced local TURN 2.876 s for 1,048,577 bytes each. Each download matched the source. |
| Connection and queue | The test closed two successive connections after committed windows. The replacement channels resumed without duplicate indices. Other cases delayed ready, checkpoint and final receipt messages by 650 ms and cancelled both a waiting file and an active file during a stalled checkpoint. Only the intended files were delivered. These are simulated protocol delays on loopback. |
| Storage and recovery | A blocked IndexedDB open now stops the receiver before signaling. A second browser successfully used the same invite. Two successive quota failures, picker denial and cancellation, a failed write and deletion of stored chunks were simulated. The app preserved usable data and reported a damaged copy without claiming a successful save. |
| Monitoring | Promtool validated the four rules and synthetic time series. A temporary Prometheus process scraped the live local server and sent an alert to a private test HTTP listener. No real on-call destination was contacted. |
| TLS and rollback | Changing the certificate mount path alone left the old certificate in use. The rehearsal now recreates the proxy and compares served fingerprints using an explicit local trust anchor. It started the saved M6 pair tagged 3607140768d4ca2a6e81dddcf6cb6c1060d0cfe3 and restored the candidate. A browser downloaded identical bytes from Activity after both changes and after certificate replacement. A fresh transfer also worked. |

## Repeating checks

From the source checkout, follow the runbook first. Use `PEERLINK_LARGE_TESTS=1 npm run test:e2e -- --reporter=list` in a POSIX shell for the additional 1 MiB, 100 MiB and 1 GiB boundary groups. Run `node deploy/rehearse.cjs <previous-full-commit>` with the prior images present on the smoke host. CI runs the certificate rehearsal without requiring a previous deployment. The packaging checks import the archives and exercise nine preflight cases, including an untrusted certificate, short lifetime, wrong host, mismatched key and incomplete TURN settings.

## Release decisions still open

1. Verify real macOS Safari and iOS transfers in both directions, physical QR scanning, keyboard and screen-reader output, native picker denial and actual storage eviction. Until then keep the documented 256 MiB limit without a streaming picker. Larger tested files used a test writer.
2. Test two physical LAN devices and separate networks, packet loss, real provider credentials and managed TURN rollover. The isolated relay overrides the browser configuration and cannot validate a provider account. Without a live credential PeerLink uses STUN only.
3. On the intended host verify DNS, firewall, public trust and renewal, provider spend limits and end-to-end notification delivery. Repeat the rollback exercise with the actual previous deployment. Review distribution licenses and select a project license before redistribution.
4. Record revision, OS and browser versions, route category, generated sizes, durations, peak memory if available and sanitized outcomes. Keep credentials, URLs, private addresses and filenames out of reports. Tag only after the open gates are accepted.
