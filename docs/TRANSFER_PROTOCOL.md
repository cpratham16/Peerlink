# PeerLink transfer protocol v1

Both tabs must use v1. The sender owns a sequential queue and opens one reliable, ordered WebRTC DataChannel. The receiver owns the IndexedDB records. Signaling messages never carry file contents.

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

1. The sender offers `file-metadata` with fileName, fileType, fileSize, chunkSize and totalChunks. Sizes are bytes. The receiver responds with `ready`, an accepted chunkSize and inclusive missing ranges. The initial range covers the whole file. Empty files have zero chunks and no ranges.
2. Each end caps the payload by its tier and SCTP message limit minus the 47-byte header. Unknown limits default to 64 KiB. The implementation ceiling is 256 KiB per message. The minimum payload capacity is 1 KiB and a file can contain at most one million chunks. The receiver recomputes totalChunks after negotiation.
3. The receiver validates each index, declared length and expected length, including the final partial chunk. Database keys combine the UUID and index. Duplicate indices fail the transfer. Logical order may differ from arrival order. Stale frames for a different transfer are ignored.
4. The sender waits after each full window of `min(128, floor(2 MiB / chunkSize))` frames. The receiver sends `stored` with the cumulative count of new frames only after committing that batch and its count in one transaction. Buffer waits, peer responses and receiver inactivity have 30-second deadlines.
5. The sender sends `transfer-complete` with fileSize, totalChunks and rootHash. The receiver checks totals, flushes the last batch, reads committed bytes in index order and verifies the file. Only then can it return `ack` with matching fields. The sender keeps the current queue slot until a valid receipt or terminal failure or cancellation.
6. Either end may send `cancel` or `error`. Cancellation stops new work immediately. In-flight reads, writes and checks must settle before the same worker can process the next file. A cancellation cannot recall a copy already delivered to the peer.

## Verification and saving

| File size | rootHash as lowercase hex |
| --- | --- |
| Below 1 MiB | SHA-256 of the whole file, including an empty file |
| 1 MiB to below 100 MiB | SHA-256 of the concatenated eight-character lowercase CRC32 values in index order |
| 100 MiB and above | Merkle root of SHA-256 chunk hashes using the existing tree implementation |

These checks detect transfer errors. The receiver confirms a verified local copy is ready to save. A receipt cannot prove the user saved a file to disk. Files below 100 MiB also trigger an automatic download attempt. Session History retains the verified bytes in browser storage until removed or evicted. Choose **Save** to write another copy or **Delete stored copy** to free space. The file picker streams from storage. Browsers without a file picker use a Blob up to 256 MiB and reject larger transfers before receiving data.

## Recovery

A signaling-only interruption leaves the working channel alone. On channel loss, the receiver attempts to flush and pause. A replacement channel can negotiate `resume-init` with the original file metadata while the sender still has the File. The receiver checks room, identity and geometry, then returns at most 512 ordered, disjoint missing ranges. The sender checks the whole file and transmits just the requested indices. If a final receipt was lost on disconnect, a matching resume can confirm the already completed record without triggering a second download. A sender reload, manual file reselection and browser eviction remain M4 work.

## Validation

Run the [standard checks](../README.md#verify-changes). The browser suite delays IndexedDB writes and delivery receipts, simulates storage failure, cancels from each end and compares downloaded bytes. The optional boundary suite sends nine files through local WebRTC and checks every byte using the streaming save path with a test writer. It needs several GiB of temporary storage and can take several minutes.

```powershell
$env:PEERLINK_LARGE_TESTS = '1'
npm run test:e2e -- --grep 'byte-exact files'
```

On POSIX systems use `PEERLINK_LARGE_TESTS=1 npm run test:e2e -- --grep 'byte-exact files'`.
