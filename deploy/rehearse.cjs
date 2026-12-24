// Only operates on the local, disposable smoke project. Never run on a production host.
const { chromium, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync } = require('node:fs');
const { get } = require('node:https');
const path = require('node:path');
const assert = require('node:assert/strict');
const { transfer } = require('./smoke.cjs');
const origin = 'https://localhost:18443';
const previous = process.argv[2];
const base = { ...process.env, PUBLIC_HOST: 'localhost', ORIGIN_PORT: ':18443',
  HTTP_BIND: '127.0.0.1:18080', HTTPS_BIND: '127.0.0.1:18443', METRICS_PORT: '19090',
  METERED_DOMAIN: '', METERED_SECRET_FILE: './deploy/no-relay',
  TLS_CERT_FILE: './build/tls/localhost.crt', TLS_KEY_FILE: './build/tls/localhost.key', RELEASE: 'smoke' };

function start(env, edgeOnly = false) {
  execFileSync('docker', ['compose', '-f', 'compose.yaml', '--env-file', 'deploy/smoke.env', '-p', 'peerlink-m6',
    'up', '--wait', '--wait-timeout', '120', '--no-build', '--pull', 'never', '--force-recreate',
    ...(edgeOnly ? ['--no-deps', 'edge'] : [])], { env, timeout: 165000 });
}

function checkCertificate(file) {
  return new Promise((resolve, reject) => {
    const req = get(origin, { ca: readFileSync(file), agent: false, rejectUnauthorized: true }, res => {
      res.resume();
      if (res.statusCode !== 200) reject(Error('HTTPS probe failed'));
      else resolve(res.socket.getPeerCertificate().fingerprint256);
    });
    req.setTimeout(10000, () => req.destroy(Error('TLS timeout')));
    req.on('error', reject);
  });
}

async function savedBytes(page, payload) {
  await page.goto(origin);
  await page.evaluate(() => { window.showSaveFilePicker = undefined; });
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  assert.ok(payload.equals(readFileSync(await file.path())), 'Browser copy changed during deployment');
}

async function main() {
  if (previous) {
    assert.match(previous, /^[0-9a-f]{40}$/);
    for (const service of ['edge', 'signaling']) {
      execFileSync('docker', ['image', 'inspect', 'peerlink-' + service + ':' + previous]);
    }
  }
  const dir = mkdtempSync(path.resolve('build/tls/renew-'));
  const rotated = { ...base, TLS_CERT_FILE: path.join(dir, 'next.crt'), TLS_KEY_FILE: path.join(dir, 'next.key') };
  execFileSync(process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost', '-keyout', rotated.TLS_KEY_FILE, '-out', rotated.TLS_CERT_FILE],
    { stdio: 'ignore' });
  const initial = await checkCertificate(base.TLS_CERT_FILE);
  const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome' } : {});
  try {
    await transfer(browser, browser, null, async (page, payload) => {
      try {
        start(rotated, true);
        assert.notEqual(await checkCertificate(rotated.TLS_CERT_FILE), initial);
        await savedBytes(page, payload);
        if (previous) {
          start({ ...rotated, RELEASE: previous });
          await checkCertificate(rotated.TLS_CERT_FILE);
          await savedBytes(page, payload);
          console.log('Prior image pair recovered the verified browser copy');
        }
      } finally {
        start(base, !previous);
      }
      assert.equal(await checkCertificate(base.TLS_CERT_FILE), initial);
      await savedBytes(page, payload);
      console.log('Verified TLS replacement, restoration and stored bytes');
    });
    await transfer(browser, browser);
  } finally { await browser.close(); }
}

main().catch(error => {
  console.error('Rehearsal failed:', error.name, error.code, error.stack?.match(/(?:rehearse|smoke)\.cjs:\d+:\d+/)?.[0]);
  process.exitCode = 1;
});
