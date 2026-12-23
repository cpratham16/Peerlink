# PeerLink transfer protocol v1

Use the same current client on both ends. The v1 framing is unchanged, but file identity and resume request fields are now required. Start a fresh room after upgrading from M3. The sender owns a sequential queue and opens one reliable, ordered WebRTC DataChannel. The receiver owns the IndexedDB records. Signaling messages never carry file contents.

The receiver accepts the room before joining. The same tab can reconnect with its previously accepted session credential. The first accepted participant holds the receiver slot.

## Wire format

Control messages are UTF-8 JSON objects with numeric `version: 1`, a lowercase UUID in `transferId` and a `type`. Their encoded size must fit both 32 KiB and the channel limit. Each binary message has one header followed by one payload.

| Byte offset | Size | Field |
| --- | --- | --- |
| 0 | 2 | ASCII PL |
| 2 | 1 | Version 1 |
| 3 | 36 | Transfer UUID in ASCII |
| 39 | 4 | Zero-based logical chunk index, unsigned big-endian |
| 43 | 4 | Payload length, unsigned big-endian |
| 47 | Variable | File bytes for this index |

1. The sender offers `file-metadata` with fileName, fileType, fileSize, chunkSize, totalChunks and a SHA-256 fingerprint of the complete source file. Sizes are bytes. The receiver responds with `ready`, an accepted chunkSize and inclusive missing ranges. The initial range covers the whole file. Empty files have zero chunks and no ranges.
2. Each end caps the payload by its tier and SCTP message limit minus the 47-byte header. Unknown limits default to 64 KiB. The implementation ceiling is 256 KiB per message. The minimum payload capacity is 1 KiB and a file can contain at most one million chunks. The receiver recomputes totalChunks after negotiation.
3. The receiver validates each index, declared length and expected length, including the final partial chunk. Database keys combine the UUID and index. During resume an identical retransmission at an existing index is ignored. Conflicting bytes or duplicate indices in a fresh transfer fail the attempt. Logical order may differ from arrival order. Stale frames for a different transfer are ignored.
4. The sender waits after each full window of `min(128, floor(2 MiB / chunkSize))` frames. The receiver sends `stored` with the cumulative count of new frames only after committing that batch and its count in one transaction. Buffer waits, peer responses and receiver inactivity have 30-second deadlines.
5. The sender sends `transfer-complete` with fileSize, totalChunks and rootHash. The receiver checks totals, flushes the last batch, reads committed bytes in index order and verifies the file. Only then can it return `ack` with matching fields. The sender keeps the current queue slot until a valid receipt or terminal failure or cancellation.
6. Either end may send `cancel` or `error`. Cancellation stops new work immediately. In-flight reads, writes and checks must settle before the same worker can process the next file. A cancellation cannot recall a copy already delivered to the peer.

## Verification and saving

| File size | rootHash as lowercase hex |
| --- | --- |
| Below 1 MiB | SHA-256 of the whole file, including an empty file |
| 1 MiB to below 100 MiB | SHA-256 of the concatenated eight-character lowercase CRC32 values in index order |
| 100 MiB and above | Merkle root of SHA-256 chunk hashes using the existing tree implementation |

The receiver also verifies the source fingerprint against the committed bytes, independently of chunk geometry. These checks detect transfer errors. The receiver confirms a verified local copy is ready to save. A receipt cannot prove the user saved a file to disk. Files below 100 MiB also trigger an automatic download attempt. Activity retains the verified bytes in browser storage until removed or evicted. Choose **Save** to write another copy or **Delete stored copy** to free space. The file picker streams from storage. Browsers without a file picker use a Blob up to 256 MiB and reject larger transfers before receiving data.

After a matching acknowledgment, the sender records a local receipt containing the transfer ID, filename, size, time and delivery state. The latest 50 sent receipts are retained. The live queue keeps up to 50 terminal items plus pending work. Terminal items release source File references. These limits never remove receiver bytes. Activity displays five rows per page.

## Recovery

### Reload and reconnect

1. Before creating a room the sender computes each file's SHA-256 fingerprint in 4 MiB slices. This adds one local read of the selection. The sender tab stores its room credential and pending queue descriptors in session storage. The snapshot includes IDs, original file details, fingerprints and agreed chunk geometry. It excludes file bytes. Completed, cancelled and failed items leave the pending list.
2. A signaling-only interruption leaves the working channel alone. On channel loss, the receiver tries to flush and pause. A hard reload can interrupt a transaction. After the server admits the returning receiver, PeerLink rebuilds the queue from the room's IndexedDB records and counts only committed indices, including the actual length of the final partial chunk.
3. Reload the same tabs within the [room lease](SIGNALING.md#admission). The sender reconnects before prompting for the next original file. It checks name, size and all file bytes against the original fingerprint. A wrong choice leaves the transfer paused. Both tabs can reload together. No file re-selection is needed when only the receiver reloads.
4. Each resume attempt uses a new UUID in `requestId`. The receiver checks the room, identity, original geometry and status. The `ready` response echoes the request ID and contains up to 512 ordered, disjoint missing ranges within the control-message limit. A repeated request cannot start another writer. The sender ignores stale replies, rechecks the file in order and sends only requested indices. A verified copy can confirm a lost receipt with zero missing chunks and no second automatic download.

### Storage and saving

Before accepting data the receiver compares the outstanding bytes with the origin's estimated free space when the browser supplies it. Estimates can change. A quota failure before intake or during a batch sends `storage-full`, pauses the sender queue and retains committed bytes. Free space on the receiving device and use **Retry transfer** on the sender. In-flight bytes may need to be resent.

**Save** uses a fresh user action and checks the stored file while reading it. A failed streaming write is aborted. A cancelled picker or failed destination leaves the verified record available for another attempt. In browsers with Web Locks, saves, active receives and deletions exclude each other across same-origin tabs. Other browsers use a tab-local guard and transactional status checks.

Copies stay in IndexedDB until the user removes them or the browser clears or evicts them. User cancellation removes an active partial copy. Explicitly ending a room clears the sender snapshot. A browser restart, expired room, cleared credential or signaling server restart may require a new invite and a fresh transfer. Completed copies can still be saved locally without the original room.

## Validation

Run the [standard checks](../README.md#verify-changes). The browser suite delays IndexedDB writes and delivery receipts, simulates storage failure, cancels from each end and compares downloaded bytes. It also reloads each peer and both peers together, checks rejection of different contents and exercises quota and save retries. The native picker and destination failures are simulated. One test writes a real file in Chrome's origin-private file system while a second tab attempts deletion. Blob downloads use the real browser download path. The optional boundary suite sends nine files through local WebRTC and checks every byte using the streaming save path with a test writer. It needs several GiB of temporary storage and can take several minutes.

```powershell
$env:PEERLINK_LARGE_TESTS = '1'
npm run test:e2e -- --grep 'byte-exact files'
```

On POSIX systems use `PEERLINK_LARGE_TESTS=1 npm run test:e2e -- --grep 'byte-exact files'`.
