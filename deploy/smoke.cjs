// Only target the disposable localhost Compose project in deploy/smoke.env.
const { chromium, firefox, webkit, request, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const { readFile } = require('node:fs/promises');
const assert = require('node:assert/strict');
const origin = 'https://localhost:18443';
const management = 'http://127.0.0.1:19090/actuator/';
const compose = (...args) => execFileSync('docker',
  ['compose', '--env-file', 'deploy/smoke.env', '-p', 'peerlink-m6', ...args], { encoding: 'utf8' });

async function transfer(sender, receiver, relay, inspectCopy) {
  const start = Date.now();
  const pages = [];
  let violations = 0;
  try {
    for (const engine of [sender, receiver]) {
      const page = await engine.newPage({ ignoreHTTPSErrors: true });
      pages.push(page);
      page.on('pageerror', () => violations++);
      await page.exposeFunction('recordViolation', () => violations++);
      await page.addInitScript(() => document.addEventListener('securitypolicyviolation', window.recordViolation));
      if (relay) await page.addInitScript(() => {
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(config) { super({ ...config, iceTransportPolicy: 'relay' }); }
        };
      });
      await page.route('**/api/turn-credentials', async route => {
        const response = await route.fetch();
        const ice = await response.json();
        assert.equal(ice.fallback, true);
        assert.equal(ice.iceServers.length, 1);
        assert.match(ice.iceServers[0].urls, /^stun:/);
        // Never contact an external ICE service during validation.
        ice.iceServers = [relay || { urls: 'stun:127.0.0.1:3478' }];
        await route.fulfill({ response, json: ice });
      });
    }
    const [a, b] = pages;
    await a.goto(origin);
    const creating = a.waitForResponse(r => r.url().endsWith('/api/rooms'));
    const payload = Buffer.alloc(1024 * 1024 + 1, 0xad);
    await a.locator('input[type=file]').setInputFiles({
      name: 'private-canary.bin', mimeType: 'application/octet-stream', buffer: payload,
    });
    const { shareLink } = await (await creating).json();
    await expect(a.getByText('WAITING', { exact: true })).toBeVisible({ timeout: 20000 });
    const invite = a.getByRole('img', { name: 'QR code for the private invite link' });
    const screenshot = await invite.screenshot();
    const pixels = await a.evaluate(async bytes => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      return { width: canvas.width, height: canvas.height,
        data: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data) };
    }, Array.from(screenshot));
    const decoded = require('jsqr')(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height);
    assert.ok(decoded?.data === origin + shareLink, 'Rendered QR does not match the invitation');
    await b.goto(decoded.data);
    const downloading = b.waitForEvent('download', { timeout: 45000 });
    await b.getByRole('button', { name: 'Accept files' }).click();
    const download = await downloading;
    assert.ok(payload.equals(await readFile(await download.path())), 'Saved bytes differ');
    await expect(a.getByText('Delivery confirmed by receiver', { exact: true })).toBeVisible();
    if (relay) await expect(a.getByText('Relayed connection')).toBeVisible({ timeout: 15000 });
    assert.equal(violations, 0, 'Browser reported script or content policy errors');
    console.log(sender.version(), 'to', receiver.version(), relay ? 'TURN' : 'local', payload.length, 'bytes verified in', Date.now() - start, 'ms');
    if (inspectCopy) await inspectCopy(b, payload);
  } finally {
    await Promise.all(pages.map(page => page.close()));
  }
}

async function testRelay(browser) {
  // Only expose the TCP listener to localhost. The relay can send to its own allocations only.
  const credential = require('node:crypto').randomUUID();
  const id = execFileSync('docker', ['run', '--rm', '-d', '--network', 'peerlink-m6_private',
    '--ip', '172.29.73.4', '-p', '127.0.0.1:13478:3478/tcp', '--entrypoint', 'turnserver',
    'coturn/coturn@sha256:974824bdefa8759b7aa4508daf5066fdd9f5411e925055b6132fb2904aecca01',
    '-n', '--no-tls', '--no-udp', '--no-tcp-relay', '--lt-cred-mech',
    '--realm=localhost', '--user=smoke:' + credential, '--relay-ip=172.29.73.4',
    '--denied-peer-ip=0.0.0.0-255.255.255.255', '--allowed-peer-ip=172.29.73.4'],
    { encoding: 'utf8' }).trim();
  try {
    await transfer(browser, browser, { urls: 'turn:127.0.0.1:13478?transport=tcp', username: 'smoke', credential });
  } finally {
    execFileSync('docker', ['stop', '-t', '2', id]);
  }
}

async function main() {
  const api = await request.newContext({ baseURL: origin, ignoreHTTPSErrors: true });
  const browsers = [];
  try {
    const redirect = await api.get('http://127.0.0.1:18080/receive/test', { maxRedirects: 0 });
    assert.equal(redirect.status(), 308);
    assert.equal(redirect.headers().location, origin + '/receive/test');
    for (const probe of ['health/liveness', 'health/readiness']) {
      assert.equal((await (await api.get(management + probe)).json()).status, 'UP');
    }
    for (const path of ['/actuator/prometheus', '/actuator/health', '/.env', '/assets/missing']) {
      assert.equal((await api.get(path)).status(), 404);
    }
    const invitation = await api.get('/receive/secret-canary');
    assert.equal(invitation.status(), 200);
    assert.match(invitation.headers()['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(invitation.headers()['referrer-policy'], 'no-referrer');
    const foreign = { Origin: 'https://untrusted.invalid' };
    assert.equal((await api.post('/api/rooms', { headers: foreign })).status(), 403);
    assert.equal((await api.get('/ws/signal', { headers: { ...foreign, Upgrade: 'websocket',
      Connection: 'Upgrade', 'Sec-WebSocket-Key': Buffer.alloc(16).toString('base64'), 'Sec-WebSocket-Version': '13' } })).status(), 403);
    const response = await api.post('/api/rooms', { headers: { 'X-Request-ID': 'secret-canary' } });
    assert.equal(response.status(), 200);
    assert.match(response.headers()['x-request-id'], /^[0-9a-f-]{36}$/);
    assert.match(response.headers()['cache-control'], /no-store/);
    const room = await response.json();
    const path = '/api/rooms/' + room.roomId;
    assert.equal((await api.get(path)).status(), 200);
    const chrome = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome' } : {});
    browsers.push(chrome);
    const fox = await firefox.launch();
    browsers.push(fox);
    await transfer(chrome, chrome);
    await transfer(chrome, fox);
    await transfer(fox, chrome);
    await testRelay(chrome);
    const kit = await webkit.launch();
    browsers.push(kit);
    const mobile = await kit.newPage({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 812 },
      isMobile: true, hasTouch: true });
    await mobile.goto(origin + '/receive/test');
    const supportsRTC = await mobile.evaluate(() => typeof RTCPeerConnection === 'function');
    if (supportsRTC) {
      await expect(mobile.getByRole('button', { name: 'Accept files' })).toBeVisible();
      await mobile.getByRole('link', { name: 'Decline' }).tap();
      await expect(mobile.getByRole('heading', { name: 'Send files' })).toBeVisible();
    } else {
      await expect(mobile.getByText('File transfer unavailable')).toBeVisible();
      await expect(mobile.getByRole('button', { name: 'Accept files' })).toHaveCount(0);
    }
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('WebKit', kit.version(), supportsRTC ? 'touch invitation' : 'unsupported RTC fallback');
    await mobile.close();
    const stats = await (await api.get(management + 'prometheus')).text();
    for (const metric of ['peerlink_rooms', 'peerlink_sockets', 'peerlink_api_seconds_count',
      'peerlink_signal_rejections_total', 'peerlink_turn_available']) assert.ok(stats.includes(metric), metric);
    const telemetry = stats + compose('logs', '--no-color');
    for (const marker of [room.roomId, room.ownerToken, 'private-canary.bin', 'secret-canary', '/receive/']) {
      assert.ok(!telemetry.includes(marker), 'Sensitive data in telemetry');
    }
    compose('restart', 'signaling');
    await expect.poll(async () => {
      try { return (await api.get(management + 'health/readiness')).status(); } catch { return 0; }
    }, { timeout: 90000, intervals: [1500] }).toBe(200);
    assert.equal((await api.get(path)).status(), 404);
    assert.equal((await api.post('/api/rooms')).status(), 200);
    console.log('Production probes, origin checks, redaction and restart passed');
  } finally {
    await Promise.all(browsers.map(browser => browser.close()));
    await api.dispose();
  }
}
module.exports = { transfer };
if (require.main === module) main().catch(error => {
  // Do not print raw request diagnostics, page content, invite paths or credentials.
  console.error('Smoke failed:', error.name, error.stack?.match(/smoke\.cjs:\d+:\d+/)?.[0]);
  process.exitCode = 1;
});
