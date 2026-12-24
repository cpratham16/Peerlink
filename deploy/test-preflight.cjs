// Generate disposable fixtures outside the candidate. The trust override is scoped to test processes.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const cwd = path.resolve('build', 'peerlink-' + revision);
const test = mkdtempSync(path.resolve('build', 'preflight-'));
for (const entry of readFileSync(path.join(cwd, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
  const [digest, name] = entry.split('  ');
  assert.equal(createHash('sha256').update(readFileSync(path.join(cwd, name))).digest('hex'), digest);
}
for (const name of ['signaling', 'edge']) {
  execFileSync('docker', ['image', 'load', '-i', path.join(cwd, name + '.tar')]);
}
const host = 'share.peerlink.test';
const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
for (const [name, days] of [['valid', 30], ['expiring', 2]]) {
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', String(days),
    '-subj', '/CN=' + host, '-addext', 'subjectAltName=DNS:' + host,
    '-keyout', name + '.key', '-out', name + '.crt'], { cwd: test, stdio: 'ignore' });
}
const envFile = path.join(test, 'production.env');
const fixture = name => path.join(test, name).replaceAll('\\', '/');
const secret = 'fake-local-canary';
writeFileSync(fixture('test.secret'), secret, { mode: 0o600 });
const valid = { PUBLIC_HOST: host, TLS_CERT_FILE: fixture('valid.crt'), TLS_KEY_FILE: fixture('valid.key') };

function verify(settings, expected, trusted = true) {
  const values = { ...valid, ...settings };
  writeFileSync(envFile, Object.entries(values).map(([key, value]) => key + '=' + value).join('\n'), { mode: 0o600 });
  const result = spawnSync(process.execPath, ['deploy/preflight.cjs', envFile], { cwd, encoding: 'utf8',
    env: { ...process.env, NODE_EXTRA_CA_CERTS: trusted ? values.TLS_CERT_FILE : '' } });
  const output = result.stdout + result.stderr;
  assert.ok(!output.includes(secret));
  assert.equal(result.status, expected ? 0 : 1, output);
}
verify({}, true);
verify({ METERED_DOMAIN: 'test', METERED_SECRET_FILE: fixture('test.secret') }, true);
verify({}, false, false);
verify({ PUBLIC_HOST: 'wrong.peerlink.test' }, false);
verify({ TLS_KEY_FILE: fixture('expiring.key') }, false);
verify({ TLS_CERT_FILE: fixture('expiring.crt'), TLS_KEY_FILE: fixture('expiring.key') }, false);
verify({ METERED_DOMAIN: 'test' }, false);
verify({ METERED_SECRET_FILE: fixture('test.secret') }, false);
verify({ ORIGIN_PORT: ':8443' }, false);
console.log('Bundle checksums, image import and nine preflight cases passed');
