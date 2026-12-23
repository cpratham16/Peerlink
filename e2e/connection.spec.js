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
  await page.locator('input[type=file]').setInputFiles({ name: 'sample.bin', mimeType: 'application/octet-stream', buffer: bytes });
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
