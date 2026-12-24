// Run from the unpacked candidate after verifying SHA256SUMS and loading both images.
const { execFileSync } = require('node:child_process');
const { readFileSync, statSync } = require('node:fs');
const { X509Certificate, createPrivateKey } = require('node:crypto');
const tls = require('node:tls');
const path = require('node:path');
const { once } = require('node:events');

function requireSetting(condition, message) {
  if (!condition) throw Error(message);
}

function file(name, sensitive = false) {
  requireSetting(name && path.isAbsolute(name), 'Expected an absolute host file path');
  const stat = statSync(name);
  requireSetting(stat.isFile() && stat.size > 0 && stat.size < 1024 * 1024, 'Expected a nonempty configuration file');
  if (sensitive && process.platform !== 'win32') {
    requireSetting(!(stat.mode & 0o037), 'Private files must not be writable by group or accessible to others');
  }
  return readFileSync(name);
}

// Check the key, SAN and trust chain using a temporary loopback listener. No DNS or remote traffic.
async function verifyTLS(host, cert, key) {
  const leaf = new X509Certificate(cert);
  requireSetting(leaf.checkHost(host) && leaf.checkPrivateKey(createPrivateKey({ key, passphrase: '' })),
    'TLS host or key mismatch');
  requireSetting(Date.parse(leaf.validTo) > Date.now() + 7 * 86400000, 'TLS certificate expires within seven days');
  const server = tls.createServer({ key, cert }, socket => socket.end());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const client = tls.connect({ host: '127.0.0.1', port: server.address().port, servername: host, rejectUnauthorized: true });
    client.setTimeout(5000, () => client.destroy(Error('TLS handshake timeout')));
    try { await once(client, 'secureConnect'); }
    finally { client.destroy(); }
  } finally { server.close(); }
}

function docker(...args) {
  return JSON.parse(execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}

async function main() {
  const env = process.argv[2];
  file(env, true);
  const manifest = JSON.parse(readFileSync('release.json', 'utf8'));
  const config = docker('compose', '--env-file', env, '-f', 'compose.yaml', 'config', '--format', 'json');
  const { edge, signaling } = config.services;
  const host = edge.environment.PUBLIC_HOST;
  const dns = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  requireSetting(dns.test(host) && !host.endsWith('.example.org') && !host.endsWith('.localhost'),
    'Set PUBLIC_HOST to the production DNS name');
  requireSetting(signaling.environment.FRONTEND_URL === 'https://' + host && !edge.environment.ORIGIN_PORT,
    'Use a single HTTPS origin on port 443');
  requireSetting(signaling.ports.length === 1 && signaling.ports[0].host_ip === '127.0.0.1' &&
    signaling.ports[0].target === 9090, 'Management must remain private');
  requireSetting(edge.ports.length === 2 && [80, 443].every(p => edge.ports.some(item =>
    item.target === p && Number(item.published) === p && !item.host_ip)), 'Check public HTTP and HTTPS port bindings');
  for (const [service, spec] of Object.entries({ edge, signaling })) {
    const tag = 'peerlink-' + service + ':' + manifest.revision;
    requireSetting(spec.image === tag && !spec.build, 'Expected a pinned production image');
    const [image] = docker('image', 'inspect', tag);
    requireSetting(image.Id === manifest.images[tag] && image.Os === 'linux' &&
      image.Config.Labels['org.opencontainers.image.revision'] === manifest.revision, 'Image does not match the tested revision');
  }
  const domain = signaling.environment.METERED_DOMAIN;
  const secret = config.secrets.relay.file;
  if (domain || path.resolve(secret) !== path.resolve('deploy/no-relay')) {
    requireSetting(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(domain) &&
      file(secret, true).toString().trim().length > 0, 'Check both managed TURN settings');
  }
  await verifyTLS(host, file(config.secrets.certificate.file), file(config.secrets.key.file, true));
  console.log('Preflight passed', manifest.revision, domain ? 'managed TURN configured' : 'STUN only');
}

main().catch(error => {
  const safe = error.stack?.split('\n')[1]?.includes('requireSetting');
  console.error('Preflight failed.', safe ? error.message : 'Check configuration, images and TLS files.', error.code || '');
  process.exitCode = 1;
});
