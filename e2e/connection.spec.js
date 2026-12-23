const { test, expect } = require('@playwright/test');
const { readFile } = require('node:fs/promises');

async function prepare(page, credentialsReady = Promise.resolve()) {
  // Local host candidates suffice. Keep the real HTTP response but avoid contacting external relays.
  await page.route('**/api/turn-credentials', async route => {
    await credentialsReady;
    const response = await route.fetch();
    expect((await response.json()).fallback).toBe(true);
    await route.fulfill({ response, json: { fallback: true, iceServers: [{ urls: 'stun:127.0.0.1:3478' }] } });
  });
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.addInitScript(() => {
    window.signals = [];
    window.pairs = 0;
    window.connections = [];
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        if (this.url.endsWith('/ws/signal')) {
          window.signals.push(this);
          this.addEventListener('message', event => {
            if (JSON.parse(event.data).type === 'paired') window.pairs++;
          });
        }
      }
    };
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(...args) {
        super(...args);
        window.connections.push(this);
      }
    };
  });
}

async function share(page, bytes) {
  await prepare(page);
  await page.goto('/');
  const created = page.waitForResponse(r => r.url().endsWith('/api/rooms'));
  await page.locator('input[type=file]').setInputFiles((Array.isArray(bytes) ? bytes : [bytes])
    .map(buffer => ({ name: 'sample.bin', mimeType: 'application/octet-stream', buffer })));
  const { shareLink } = await (await created).json();
  await expect(page.getByText('WAITING', { exact: true })).toBeVisible();
  return shareLink;
}

test('exact file delivery, occupied room, signaling reconnect and peer rebuild', async ({ page, browser }) => {
  const bytes = Buffer.from('PeerLink receiver test'.repeat(2000));
  const link = await share(page, bytes);
  const receiver = await browser.newPage();
  const { promise, resolve } = Promise.withResolvers();
  await prepare(receiver, promise);
  const download = receiver.waitForEvent('download');
  await receiver.goto(new URL(link, page.url()).href);
  await expect(receiver.getByText('CONNECTING', { exact: true })).toBeVisible();
  expect(await receiver.evaluate(() => window.signals.length)).toBe(0);
  resolve();
  await expect(receiver.getByText('Integrity Verified', { exact: false })).toBeVisible();
  expect(await readFile(await (await download).path())).toEqual(bytes);

  const extra = await browser.newPage();
  await prepare(extra);
  await extra.goto(new URL(link, page.url()).href);
  await expect(extra.getByText('Room full', { exact: true })).toBeVisible();
  await extra.close();

  await page.evaluate(() => window.signals.at(-1).close());
  await expect.poll(() => page.evaluate(() => window.signals.length)).toBe(2);
  await expect(page.getByText('Copy Link')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.pairs)).toBe(2);
  expect(await page.evaluate(() => window.connections.length)).toBe(1);
  await expect(receiver.getByText('SECURE', { exact: true })).toBeVisible();

  await receiver.evaluate(() => window.signals.at(-1).close());
  await expect.poll(() => receiver.evaluate(() => window.signals.length)).toBe(2);
  await expect(receiver.getByText('Public fallback')).toBeVisible();
  await expect.poll(() => receiver.evaluate(() => window.pairs)).toBe(3);
  expect(await receiver.evaluate(() => window.connections.length)).toBe(1);

  await receiver.evaluate(() => window.connections.at(-1).close());
  await expect.poll(() => page.evaluate(() => window.connections.length)).toBeGreaterThan(1);
  await expect(receiver.getByText('SECURE', { exact: true })).toBeVisible();
  await expect(page.getByText('SECURE', { exact: true })).toBeVisible();

  await receiver.reload();
  await expect(receiver.getByText('SECURE', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End room' }).click();
  await expect(receiver.getByText('Partner Disconnected')).toBeVisible();
  await receiver.close();
});

test('invalid invite fails with an actionable error', async ({ page }) => {
  await prepare(page);
  await page.goto('/receive/00000000-0000-4000-8000-000000000001');
  await expect(page.getByRole('alert')).toContainText('Room Not Found');
  await page.getByRole('button', { name: 'Create New Room' }).click();
  await expect(page.getByText('Drag & drop files here')).toBeVisible();
});

test('room creation retries with the original selection after an HTTP failure', async ({ page }) => {
  await prepare(page);
  await page.route('**/api/rooms', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({
    name: 'retry.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('retry'),
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Try Again' }).click();
  await expect(page.getByText('WAITING', { exact: true })).toBeVisible();
  await expect(page.getByText('Copy Link')).toBeVisible();
});

// Hold the first write transaction before it enters IndexedDB, then optionally
// hold the first delivery acknowledgment after the verified file is available.
async function delayedReceiver(browser, link, holdAck = false) {
  const receiver = await browser.newPage();
  const gate = Promise.withResolvers();
  await prepare(receiver, gate.promise);
  const downloads = [];
  receiver.on('download', download => downloads.push(download));
  await receiver.goto(link);
  await receiver.evaluate(async holdAck => {
    const { db } = await import('/src/services/TransferDatabase.ts');
    const transaction = db.transaction.bind(db);
    db.transaction = function (...args) {
      if (args[0] !== 'rw' || !args.includes(db.chunks)) return transaction(...args);
      db.transaction = transaction;
      return new Promise((resolve, reject) => {
        window.releaseWrite = () => resolve(transaction(...args));
        window.failWrite = () => reject(new Error('Test storage failure'));
      });
    };
    const send = RTCDataChannel.prototype.send;
    window.responses = [];
    RTCDataChannel.prototype.send = function (raw) {
      const message = JSON.parse(raw);
      window.responses.push(message.type);
      if (holdAck && message.type === 'ack') {
        holdAck = false;
        window.releaseAck = () => send.call(this, raw);
        return;
      }
      return send.call(this, raw);
    };
  }, holdAck);
  gate.resolve();
  await receiver.waitForFunction(() => !!window.releaseWrite);
  return { receiver, downloads };
}

test('three files wait for persistence and a matching receipt, including empty and multi-window files', async ({ page, browser }) => {
  const files = [Buffer.from('first'), Buffer.alloc(0), Buffer.alloc(2 * 1024 ** 2 + 13, 173)];
  const link = await share(page, files);
  const { receiver, downloads } = await delayedReceiver(browser, new URL(link, page.url()).href, true);
  const waiting = page.getByText('Waiting for receiver confirmation…');
  await expect(waiting).toBeVisible();
  await expect(page.getByText('• waiting')).toHaveCount(2);
  expect(downloads).toHaveLength(0);
  await receiver.evaluate(() => window.releaseWrite());
  await receiver.waitForFunction(() => !!window.releaseAck);
  await expect(waiting).toBeVisible();
  await expect(page.getByText('• waiting')).toHaveCount(2);
  expect(await receiver.evaluate(() => window.responses)).toEqual(['ready', 'ack']);
  await receiver.evaluate(() => window.releaseAck());
  await expect(page.getByText('• completed')).toHaveCount(3);
  await expect.poll(() => downloads.length).toBe(3);
  for (const [i, download] of downloads.entries()) {
    expect((await readFile(await download.path())).equals(files[i])).toBe(true);
  }
  expect(await receiver.evaluate(() => window.responses)).toContain('stored');
  await receiver.close();
});

for (const action of ['sender cancel', 'receiver cancel', 'storage failure']) {
  test(action + ' during finalization leaves the next file intact', async ({ page, browser }) => {
    const expected = Buffer.from('deliver only this file');
    const link = await share(page, [Buffer.from('first'), Buffer.from('skip'), expected]);
    const { receiver, downloads } = await delayedReceiver(browser, new URL(link, page.url()).href);
    await page.getByTitle('Cancel transfer').nth(1).click();
    if (action === 'storage failure') {
      await receiver.evaluate(() => window.failWrite());
    } else {
      const side = action === 'sender cancel' ? page : receiver;
      await side.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.getByText('• cancelled')).toHaveCount(2);
      await receiver.evaluate(() => window.releaseWrite());
    }
    await expect(page.getByText('Delivery confirmed by receiver')).toBeVisible();
    await expect(page.getByText('• completed')).toHaveCount(1);
    if (action === 'storage failure') await expect(page.getByText('• failed')).toHaveCount(1);
    await expect.poll(() => downloads.length).toBe(1);
    expect(await readFile(await downloads[0].path())).toEqual(expected);
    await receiver.close();
  });
}

test('a replacement channel resumes at the first uncommitted index', async ({ page, browser }) => {
  const expected = Buffer.alloc(2 * 1024 ** 2 + 17000, 90);
  await page.addInitScript(() => {
    window.sentIndices = [];
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (data) {
      if (data instanceof ArrayBuffer) window.sentIndices.push(new DataView(data).getUint32(39));
      return send.call(this, data);
    };
  });
  const link = await share(page, expected);
  const receiver = await browser.newPage();
  await prepare(receiver);
  await receiver.addInitScript(() => {
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (raw) {
      const msg = JSON.parse(raw);
      if (msg.type === 'stored' && !window.interrupted) {
        window.interrupted = msg.count;
        window.connections.at(-1).close();
        return;
      }
      return send.call(this, raw);
    };
  });
  const file = receiver.waitForEvent('download');
  await receiver.goto(new URL(link, page.url()).href);
  await expect(page.getByText('Delivery confirmed by receiver')).toBeVisible({ timeout: 30000 });
  expect(await receiver.evaluate(() => window.interrupted)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.connections.length)).toBeGreaterThan(1);
  const indices = await page.evaluate(() => window.sentIndices);
  expect(indices).toEqual(indices.map((_, i) => i));
  expect((await readFile(await (await file).path())).equals(expected)).toBe(true);
  await receiver.close();
});

test('a lost final receipt is confirmed after reconnect without a second download', async ({ page, browser }) => {
  const expected = Buffer.from('delivered before reconnect');
  const link = await share(page, expected);
  const { receiver, downloads } = await delayedReceiver(browser, new URL(link, page.url()).href, true);
  await receiver.evaluate(() => window.releaseWrite());
  await receiver.waitForFunction(() => !!window.releaseAck);
  await receiver.evaluate(() => window.connections.at(-1).close());
  await expect(page.getByText('Delivery confirmed by receiver')).toBeVisible({ timeout: 30000 });
  expect(await receiver.evaluate(() => window.responses)).toEqual(['ready', 'ack', 'ready', 'ack']);
  expect(downloads).toHaveLength(1);
  expect(await readFile(await downloads[0].path())).toEqual(expected);
  await receiver.close();
});

// Opt in to several GiB of local WebRTC traffic and temporary browser storage.
if (process.env.PEERLINK_LARGE_TESTS === '1') {
  for (const mib of [1, 100, 1024]) {
    test(`byte-exact files around ${mib} MiB`, async ({ page, browser }) => {
      test.setTimeout(900_000);
      await prepare(page);
      await page.goto('/');
      const created = page.waitForResponse(r => r.url().endsWith('/api/rooms'));
      await page.evaluate(mib => {
        // Reuse an immutable block to avoid allocating a GiB of JS heap.
        const block = new Blob([Uint8Array.from({ length: 1024 ** 2 }, (_, i) => i % 256)]);
        const source = new Blob(Array(mib + 1).fill(block));
        const dataTransfer = new DataTransfer();
        for (const delta of [-1, 0, 1]) {
          const size = mib * 1024 ** 2 + delta;
          dataTransfer.items.add(new File([source.slice(0, size)], size + '.bin'));
        }
        document.querySelector('input[type=file]').parentElement.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
      }, mib);
      const { shareLink } = await (await created).json();
      await expect(page.getByText('WAITING', { exact: true })).toBeVisible();
      const receiver = await browser.newPage();
      await prepare(receiver);
      await receiver.goto(new URL(shareLink, page.url()).href);
      await expect(page.getByText(/• (completed|failed)/)).toHaveCount(3, { timeout: 720_000 });
      await expect(page.getByText('• completed')).toHaveCount(3);
      const sizes = await receiver.evaluate(async () => {
        const { getSessionHistory } = await import('/src/services/TransferDatabase.ts');
        const { saveFile } = await import('/src/services/ReceiverService.ts');
        const sizes = [];
        window.showSaveFilePicker = async () => {
          let offset = 0;
          return { createWritable: async () => ({
            write(bytes) {
              for (let i = 0; i < bytes.length; i++) {
                if (bytes[i] !== (offset++ % 256)) throw new Error('Incorrect byte at ' + (offset - 1));
              }
            },
            close() { sizes.push(offset); },
            abort() {},
          }) };
        };
        for (const file of await getSessionHistory()) await saveFile(file);
        return sizes.sort((a, b) => a - b);
      });
      expect(sizes).toEqual([-1, 0, 1].map(delta => mib * 1024 ** 2 + delta));
      await receiver.close();
    });
  }
}
