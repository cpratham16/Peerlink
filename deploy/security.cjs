// Run from the repository root after building the two smoke images.
// Only tracked source and exported images are mounted into the scanner.
const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, copyFileSync, lstatSync, unlinkSync } = require('node:fs');
const path = require('node:path');
const scanner = 'aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36';
const build = path.resolve('build');
mkdirSync(build, { recursive: true });
const dir = mkdtempSync(path.join(build, 'security-'));
const source = path.join(dir, 'source');
for (const file of execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)) {
  if (!lstatSync(file).isFile()) throw Error('Expected tracked regular file');
  const dest = path.join(source, file);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(file, dest);
}

function scan(mode, ...args) {
  const raw = execFileSync('docker', ['run', '--rm', '-v', 'peerlink-m6-cache:/root/.cache/',
    '-v', dir + ':/scan:ro', scanner, mode, '--format', 'json', '--no-progress', ...args],
    { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(raw).Results || [];
}

let failed = false;
const secrets = scan('fs', '--scanners', 'secret', '/scan/source').flatMap(r => r.Secrets || []);
for (const finding of secrets) console.error('Review potential secret', finding.RuleID, finding.StartLine);
console.log('Tracked source secret findings:', secrets.length);
if (secrets.length) failed = true;

for (const file of ['../package-lock.json', '../frontend/package-lock.json']) {
  const licenses = {};
  for (const [name, pkg] of Object.entries(require(file).packages)) {
    if (!name) continue;
    const license = pkg.license || 'unknown';
    licenses[license] = (licenses[license] || 0) + 1;
    if (!pkg.dev && !['MIT', 'Apache-2.0', 'BSD-3-Clause'].includes(license)) {
      console.error('Review new runtime license', name, license);
      failed = true;
    }
  }
  console.log(file, licenses);
}

for (const service of ['signaling', 'edge']) {
  const tar = path.join(dir, service + '.tar');
  execFileSync('docker', ['image', 'save', '-o', tar, 'peerlink-' + service + ':smoke']);
  const results = scan('image', '--scanners', 'vuln,license', '--offline-scan', '--input', '/scan/' + service + '.tar');
  unlinkSync(tar);
  if (!results.some(r => r.Class === 'os-pkgs') || (service === 'signaling' && !results.some(r => r.Type === 'jar'))) {
    throw Error('Missing OS or Java coverage for ' + service);
  }
  const findings = results.flatMap(r => r.Vulnerabilities || []);
  const licenses = results.flatMap(r => r.Licenses || []);
  if (!licenses.length) throw Error('Missing license data');
  console.log(service, 'image licenses', [...new Set(licenses.map(l => l.Name))].sort());
  console.log(service, 'image vulnerabilities', findings.length);
  for (const finding of findings) {
    console.log(finding.PkgName, finding.InstalledVersion, finding.VulnerabilityID, finding.Severity);
    if (['HIGH', 'CRITICAL'].includes(finding.Severity)) failed = true;
  }
}
if (failed) process.exitCode = 1;
