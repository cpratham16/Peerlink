// Exercise the production rules and deliver one synthetic notification on the smoke network.
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const { writeFileSync, mkdtempSync, mkdirSync, chmodSync } = require('node:fs');
const image = 'prom/prometheus@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const promtool = (...args) => console.log(docker('run', '--rm', '--network', 'none',
  '-v', path.resolve('deploy/monitoring') + ':/rules:ro', '-w', '/rules', '--entrypoint', '/bin/promtool', image, ...args));

async function check() {
  promtool('check', 'config', 'prometheus.yml');
  promtool('test', 'rules', 'alerts.test.yml');
  mkdirSync('build', { recursive: true });
  const dir = mkdtempSync(path.resolve('build', 'alerts-'));
  chmodSync(dir, 0o755);
  writeFileSync(path.join(dir, 'sink.conf'), `events {}
http {
  log_format receipt '$request_method $uri $status';
  access_log /dev/stdout receipt;
  server {
    listen 8081;
    location = /api/v2/alerts { return 200; }
    location / { return 404; }
  }
}
`);
  writeFileSync(path.join(dir, 'prom.yml'), `global:
  scrape_interval: 1s
  evaluation_interval: 1s
rule_files: ['/check/probe.yml']
scrape_configs:
  - job_name: peerlink
    metrics_path: /actuator/prometheus
    static_configs:
      - targets: ['signaling:9090']
alerting:
  alertmanagers:
    - static_configs:
        - targets: ['receipt:8081']
`);
  writeFileSync(path.join(dir, 'probe.yml'), `groups:
  - name: smoke
    rules:
      - alert: PeerLinkReleaseProbe
        expr: peerlink_rooms{job="peerlink"} >= 0
`);
  const run = (...args) => docker('run', '--rm', '-d', '--network', 'peerlink-m6_private',
    '-v', dir + ':/check:ro', ...args);
  const sink = run('--network-alias', 'receipt', '--entrypoint', 'nginx', 'peerlink-edge:smoke',
    '-c', '/check/sink.conf', '-g', 'daemon off;');
  try {
    const prom = run(image, '--config.file=/check/prom.yml', '--storage.tsdb.path=/tmp/prom');
    try {
      for (let i = 0; i < 20; i++) {
        await delay(1500);
        if (docker('logs', sink).includes('POST /api/v2/alerts 200')) {
          console.log('Prometheus scraped the smoke server and delivered the local alert');
          return;
        }
      }
      throw Error('No local alert receipt');
    } finally { docker('stop', '-t', '3', prom); }
  } finally { docker('stop', '-t', '3', sink); }
}
check().catch(error => { console.error(error.message); process.exitCode = 1; });
