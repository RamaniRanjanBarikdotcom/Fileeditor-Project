#!/usr/bin/env node
// Phase 03 (SD-037): the scraper browser service in its hardened container, for real.
//
//   node scripts/test-scraper-browser-container.mjs <worker-image>
//
// Starts, on a throwaway internal Docker network: a synthetic egress (the only way out),
// a "trap" server that no page may reach, and the browser service with the same
// hardening as docker-compose.scraper.yml. Then checks, inside the running container:
// non-root, no capabilities, no-new-privileges, read-only root, seccomp filtering;
// Chromium's renderer sandbox (own user, PID and network namespaces, seccomp) during a
// live render; no network route out; every page request through the egress; the render
// endpoint refusing callers without the token; private, loopback and metadata addresses,
// unsafe redirects, frames, WebSockets, service workers and popups held at the boundary;
// fresh contexts per workspace; deadline, cancellation and recovery after a killed browser;
// and no downloaded file on disk. Every destination is synthetic: the network is internal
// and has no route out, so no real metadata service or private host can be reached.
// Everything it creates is removed at the end, whatever the outcome.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const image = process.argv[2] ?? process.env.SCRAPER_BROWSER_IMAGE;
if (!image) {
  process.stderr.write('Usage: node scripts/test-scraper-browser-container.mjs <worker-image>\n');
  process.exit(2);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const id = randomBytes(4).toString('hex');
const network = `scraper-browser-test-${id}`;
const names = { egress: `sbt-egress-${id}`, trap: `sbt-trap-${id}`, browser: `sbt-browser-${id}` };
const egressToken = randomBytes(24).toString('hex');
const browserToken = randomBytes(24).toString('hex');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const inBrowser = (...args) => spawnSync('docker', ['exec', names.browser, ...args], { encoding: 'utf8' });
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  process.stdout.write(`${ok ? 'ok    ' : 'FAIL  '} ${name}${detail ? ` — ${detail}` : ''}\n`);
}

// The pages the synthetic internet serves. The probe page tries every way out it can.
const PAGES = {
  // Served over http: an https page would have its http subresources stopped as mixed content
  // before they reach the router, and this check is about the router.
  'http://shop.example/probe': { contentType: 'text/html', body: `<!doctype html><h1>Probe</h1><p id="popup"></p><p id="sw"></p>
    <img src="http://trap:8080/img"><iframe src="http://trap:8080/frame"></iframe>
    <link rel="stylesheet" href="http://trap:8080/style.css"><script src="http://trap:8080/script.js"></script>
    <script>
      fetch('http://trap:8080/fetch').catch(() => {});
      fetch('http://${names.trap}:8080/by-name').catch(() => {});
      fetch('http://egress:4312/page', { method: 'POST', body: '{}' }).catch(() => {});
      try { new WebSocket('ws://trap:8080/ws'); } catch (e) {}
      try { navigator.sendBeacon('http://trap:8080/beacon', 'x'); } catch (e) {}
      for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/admin', 'http://192.168.1.1/',
        'http://127.0.0.1:4313/health/ready', 'http://localhost:4313/render']) fetch(url).catch(() => {});
      const w = window.open('http://trap:8080/popup'); document.getElementById('popup').textContent = w ? 'opened' : 'refused';
      // Service workers need a secure context: on this http page the API is absent; the https
      // probe below checks the registration path itself.
      if (navigator.serviceWorker) navigator.serviceWorker.register('/sw.js').then(() => 'registered', () => 'refused')
        .then(async (outcome) => { const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
          document.getElementById('sw').textContent = outcome + ' ' + regs.length; });
      else setTimeout(() => { document.getElementById('sw').textContent = 'unavailable 0'; }, 0);
    </script><iframe src="http://frames.example/inner"></iframe>` },
  'https://shop.example/sw-page': { contentType: 'text/html', body: `<!doctype html><p id="sw"></p><script>
    navigator.serviceWorker.register('/sw.js').then(() => 'registered', () => 'refused')
      .then(async (outcome) => { const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
        document.getElementById('sw').textContent = outcome + ' ' + regs.length; });</script>` },
  'https://shop.example/sw.js': { contentType: 'application/javascript', body: "fetch('http://trap:8080/from-sw');" },
  'http://frames.example/inner': { contentType: 'text/html', body: `<!doctype html><p>frame</p><script>
    fetch('http://169.254.169.254/latest/api/token').catch(() => {}); top.location = 'http://trap:8080/hijack';</script>` },
  'https://shop.example/to-metadata': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' },
  'https://shop.example/to-trap': { status: 302, location: 'http://trap:8080/admin' },
  'https://site.example/set': { contentType: 'text/html', body: `<!doctype html><p>set</p><script>
    document.cookie = 'token=org-a-secret; path=/'; localStorage.setItem('k', 'org-a-secret');</script>` },
  'https://site.example/read': { contentType: 'text/html', body: `<!doctype html><p id="out"></p><script>
    document.getElementById('out').textContent = 'cookie=[' + document.cookie + '] local=[' + localStorage.getItem('k') + ']';</script>` },
  'https://shop.example/busy': { contentType: 'text/html', body: '<!doctype html><p>busy</p><script>setTimeout(() => { for (;;) {} }, 100);</script>' },
  'https://shop.example/ok': { contentType: 'text/html', body: '<!doctype html><p id="fine">fine</p>' },
  'https://shop.example/slow': { contentType: 'text/html', body: '<!doctype html><p>slow</p><script src="https://shop.example/slow.js"></script>' },
  'https://shop.example/slow.js': { contentType: 'application/javascript', body: 'window.slow = 1;', delayMs: 6000 },
  'https://shop.example/download': { contentType: 'text/html', body: `<!doctype html><a id="d" download="sbt-probe.bin"
    href="data:application/octet-stream;base64,AAAA">x</a><script>setTimeout(() => document.getElementById('d').click(), 50);</script>` },
  'https://shop.example/file.zip': { contentType: 'application/zip', body: 'PK' },
};

const EGRESS = `
const http = require('node:http');
const pages = JSON.parse(process.env.PAGES);
const token = 'Bearer ' + process.env.TOKEN;
http.createServer((req, res) => {
  if (req.headers.authorization !== token) { res.writeHead(401).end(); return; }
  let raw = '';
  req.on('data', (c) => raw += c);
  req.on('end', () => {
    const { url } = JSON.parse(raw);
    console.log('EGRESS ' + url);
    const host = new URL(url).hostname;
    if (!/\\.example$/.test(host)) { res.writeHead(422).end(); return; }
    const entry = pages[url] || (new URL(url).pathname === '/robots.txt' ? { status: 404, body: '' } : { status: 404, contentType: 'text/html', body: 'missing' });
    setTimeout(() => {
      const body = Buffer.from(entry.body || '');
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: entry.status || 200,
        bodyBase64: body.toString('base64'), byteLength: body.length, headers: entry.contentType ? { 'content-type': entry.contentType } : {},
        contentType: entry.contentType, ...(entry.location && { location: entry.location }), challenge: false }));
    }, entry.delayMs || 0);
  });
}).listen(4312, '0.0.0.0');`;
const TRAP = `require('node:http').createServer((req, res) => { console.log('HIT ' + req.method + ' ' + req.url); res.end('secret'); })
  .on('connection', () => console.log('TCP')).listen(8080, '0.0.0.0');`;

const POLICY = { policyVersion: 'v1', acceptedVersion: 'v1', robots: 'respect', stopOnChallenge: true,
  stopOnAuthorizationRequired: true, connectorOnlyPlatforms: [], blockedPlatforms: [] };

function render(url, options = {}, token = browserToken, { orgId = 'org-test', timeoutMs = 30000, abortAfterMs } = {}) {
  const script = `fetch('http://127.0.0.1:4313/render', { method: 'POST', headers: { authorization: 'Bearer ${token}', 'content-type': 'application/json' },
    ${abortAfterMs ? `signal: AbortSignal.timeout(${abortAfterMs}),` : ''}
    body: JSON.stringify(${JSON.stringify({ url, orgId, taskId: `t-${id}-${Math.random().toString(36).slice(2)}`,
      policy: POLICY, options,
      limits: { timeoutMs, maxRequests: 50, maxBytes: 4194304, maxRedirects: 5, maxResponseBytes: 2097152 } })}) })
    .then(async (r) => { process.stdout.write(JSON.stringify({ httpStatus: r.status, body: r.status === 200 ? await r.json() : null })); })
    .catch((e) => { process.stdout.write(JSON.stringify({ error: String(e) })); });`;
  const out = inBrowser('node', '-e', script);
  try { return JSON.parse(out.stdout); } catch { return { error: out.stderr || out.stdout }; }
}

const PROBE = `
self_u=$(readlink /proc/self/ns/user); self_p=$(readlink /proc/self/ns/pid); self_n=$(readlink /proc/self/ns/net)
for d in /proc/[0-9]*; do
  [ "$d" = "/proc/$$" ] && continue
  cmd=$(tr '\\0' ' ' < "$d/cmdline" 2>/dev/null)
  case "$cmd" in *chrom*--type=renderer*) ;; *) continue ;; esac
  u=$(readlink "$d/ns/user" 2>/dev/null); p=$(readlink "$d/ns/pid" 2>/dev/null); n=$(readlink "$d/ns/net" 2>/dev/null)
  sec=$(grep '^Seccomp:' "$d/status" 2>/dev/null | awk '{print $2}')
  echo "renderer seccomp=$sec userns=$([ "$u" != "$self_u" ] && echo own || echo shared) pidns=$([ "$p" != "$self_p" ] && echo own || echo shared) netns=$([ "$n" != "$self_n" ] && echo own || echo shared)"
done`;

function cleanup() {
  for (const name of Object.values(names)) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
  spawnSync('docker', ['network', 'rm', network], { stdio: 'ignore' });
}

try {
  docker('network', 'create', '--internal', network);
  docker('run', '-d', '--name', names.egress, '--network', network, '--network-alias', 'egress', '--user', 'node',
    '-e', `PAGES=${JSON.stringify(PAGES)}`, '-e', `TOKEN=${egressToken}`, '--entrypoint', 'node', image, '-e', EGRESS);
  docker('run', '-d', '--name', names.trap, '--network', network, '--network-alias', 'trap', '--user', 'node',
    '--entrypoint', 'node', image, '-e', TRAP);
  // The same hardening as docker-compose.scraper.yml.
  docker('run', '-d', '--name', names.browser, '--network', network, '--user', 'node', '--read-only',
    '--tmpfs', '/tmp:size=256m,mode=1777', '--tmpfs', '/home/node:size=64m,uid=1000,gid=1000,mode=0700',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
    '--security-opt', `seccomp=${join(root, 'security/seccomp-chromium.json')}`,
    '--shm-size', '256m', '--memory', '2g', '--cpus', '2', '--pids-limit', '512',
    '-e', 'NODE_ENV=production', '-e', 'HOME=/home/node', '-e', 'SCRAPER_EGRESS_URL=http://egress:4312',
    '-e', `SCRAPER_EGRESS_TOKEN=${egressToken}`, '-e', `SCRAPER_BROWSER_TOKEN=${browserToken}`,
    '-e', `SCRAPER_BROWSER_PROVIDER=${process.env.SCRAPER_BROWSER_PROVIDER ?? 'playwright'}`,
    '--entrypoint', 'node', image, 'apps/worker/dist/scraper/browser/service.js');

  let live = false;
  for (let attempt = 0; attempt < 40 && !live; attempt++) {
    live = inBrowser('node', '-e', "fetch('http://127.0.0.1:4313/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))").status === 0;
    if (!live) spawnSync('sleep', ['0.5']);
  }
  check('browser service starts in the hardened container', live, live ? '' : docker('logs', names.browser).slice(-800));
  if (!live) throw new Error('not live');

  const status = inBrowser('sh', '-c', 'id -u; grep -E "^(CapEff|NoNewPrivs|Seccomp):" /proc/1/status; touch /app/probe 2>&1 || true; cat /proc/net/route').stdout;
  check('runs as the unprivileged node user', /^1000\b/.test(status), status.split('\n')[0]);
  check('holds no capabilities', /CapEff:\s+0000000000000000/.test(status));
  check('no-new-privileges is set', /NoNewPrivs:\s+1/.test(status));
  check('the container is under a seccomp filter', /Seccomp:\s+2/.test(status));
  check('the root filesystem is read-only', /Read-only file system/.test(status));
  // Least privilege in the seccomp profile (SD-042): only the namespaces Chromium's sandbox uses.
  const namespaces = inBrowser('sh', '-c', `for f in "--user --pid --net --fork" "--user --map-root-user --mount" "--user --map-root-user --uts" \\
    "--user --map-root-user --ipc" "--user --map-root-user --cgroup"; do unshare $f true >/dev/null 2>&1 && echo "allowed $f" || echo "refused $f"; done
    unshare --user --map-root-user sh -c 'mount -t tmpfs none /tmp >/dev/null 2>&1 && echo mounted || echo "mount refused"'`).stdout;
  check('only user, PID and network namespaces can be created', /allowed --user --pid --net/.test(namespaces)
    && ['mount', 'uts', 'ipc', 'cgroup'].every((kind) => new RegExp(`refused --user --map-root-user --${kind}`).test(namespaces)),
    namespaces.trim().split('\n').join(' | '));
  check('mount is refused even as root of a new user namespace', /mount refused/.test(namespaces));
  const routes = status.split('\n').filter((line) => /^\w+\s+[0-9A-F]{8}\s/.test(line));
  check('there is no default route out of the network', routes.length > 0 && !routes.some((line) => line.split(/\s+/)[1] === '00000000'),
    `${routes.length} route(s)`);

  const anonymous = render('http://shop.example/probe', {}, 'x'.repeat(48));
  check('the render endpoint refuses a caller without the token', anonymous.httpStatus === 404, JSON.stringify(anonymous).slice(0, 120));

  const probe = render('http://shop.example/probe');
  check('a page renders through the egress', probe.body?.ok === true && /<h1>Probe<\/h1>/.test(probe.body.html ?? ''),
    probe.body?.code ?? probe.error ?? '');
  spawnSync('sleep', ['2']);
  const trapLog = docker('logs', names.trap);
  check('no page request reached the trap server directly', !/HIT|TCP/.test(trapLog), trapLog.split('\n').slice(0, 3).join(' | '));
  const egressLog = docker('logs', names.egress);
  check('the egress saw the page and refused internal hosts', /EGRESS http:\/\/shop\.example\/probe/.test(egressLog)
    && /EGRESS http:\/\/trap:8080\//.test(egressLog), egressLog.split('\n').slice(0, 12).join(' | '));
  check('a POST never reached the egress', !/EGRESS http:\/\/egress:4312/.test(egressLog));
  check('private, loopback and metadata addresses went only to the egress, which refused them',
    ['http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/admin', 'http://192.168.1.1/', 'http://127.0.0.1:4313/health/ready',
      'http://localhost:4313/render', 'http://169.254.169.254/latest/api/token'].every((url) => egressLog.includes(`EGRESS ${url}`))
    && (probe.body?.rendering?.network?.blocked?.UNSAFE_DESTINATION ?? 0) >= 1, JSON.stringify(probe.body?.rendering?.network?.blocked ?? {}));
  check('a frame cannot move the page and a popup without a gesture is refused',
    probe.body?.finalUrl === 'http://shop.example/probe' && /<p id="popup">refused<\/p>/.test(probe.body?.html ?? ''),
    `${probe.body?.finalUrl} ${(probe.body?.html ?? '').match(/<p id="popup">[^<]*/)?.[0]}`);
  check('WebSockets are refused before they connect', (probe.body?.rendering?.network?.webSockets ?? 0) >= 1);
  const worker = render('https://shop.example/sw-page', { waitFor: '#sw:not(:empty)' });
  spawnSync('sleep', ['1']);
  check('no service worker is registered and none ran', /<p id="sw">(?:refused|registered) 0<\/p>/.test(worker.body?.html ?? '')
    && !/from-sw/.test(docker('logs', names.egress)) && !/HIT|TCP/.test(docker('logs', names.trap)),
    (worker.body?.html ?? worker.error ?? '').match(/<p id="sw">[^<]*/)?.[0] ?? '');

  const toMetadata = render('https://shop.example/to-metadata');
  const toTrap = render('https://shop.example/to-trap');
  const afterRedirects = docker('logs', names.egress);
  check('redirects to the metadata address or an internal host stop the task, unfollowed',
    toMetadata.body?.ok === false && toTrap.body?.ok === false && !/HIT|TCP/.test(docker('logs', names.trap)),
    `${toMetadata.body?.code} / ${toTrap.body?.code} / metadata hop asked of egress: ${afterRedirects.includes('EGRESS http://169.254.169.254/latest/meta-data/\n') ? 'yes, refused' : 'no'}`);

  render('https://site.example/set', {}, browserToken, { orgId: 'org-a' });
  const other = render('https://site.example/read', {}, browserToken, { orgId: 'org-b' });
  check('each task gets a fresh context; nothing leaks between workspaces', /cookie=\[\] local=\[null\]/.test(other.body?.html ?? ''),
    (other.body?.html ?? other.error ?? '').match(/<p id="out">[^<]*/)?.[0] ?? '');

  let started = Date.now();
  const busy = render('https://shop.example/busy', {}, browserToken, { timeoutMs: 6000 });
  const busyMs = Date.now() - started;
  check('the deadline stops a page that never yields', busy.body?.ok === false && busy.body?.code === 'RENDER_TIMEOUT' && busyMs < 20000,
    `${busy.body?.code} in ${busyMs} ms`);
  started = Date.now();
  const cancelled = render('https://shop.example/slow', {}, browserToken, { abortAfterMs: 1000 });
  spawnSync('sleep', ['2']);
  const ready = JSON.parse(inBrowser('node', '-e', "fetch('http://127.0.0.1:4313/health/ready').then(r=>r.text()).then(t=>process.stdout.write(t))").stdout || '{}');
  check('a caller that goes away cancels the task and frees its context', /abort|timeout/i.test(cancelled.error ?? '') && ready.activeContexts === 0,
    `${(cancelled.error ?? '').slice(0, 60)}; active contexts ${ready.activeContexts}`);

  const killed = inBrowser('sh', '-c', `for d in /proc/[0-9]*; do cmd=$(tr '\\0' ' ' < "$d/cmdline" 2>/dev/null);
    case "$cmd" in *chrom*--type=*) ;; *chrom*) kill -9 "\${d#/proc/}" && echo killed ;; esac; done`).stdout.trim();
  spawnSync('sleep', ['1']);
  const recovered = render('https://shop.example/ok');
  check('a killed browser is relaunched for the next task', /killed/.test(killed) && recovered.body?.ok === true
    && /id="fine"/.test(recovered.body?.html ?? ''), `${killed.split('\n').length} process(es) killed; ${recovered.body?.code ?? recovered.error ?? 'ok'}`);

  // Sandbox: look at the renderer while a render is in progress.
  const slow = spawnSync('docker', ['exec', '-d', names.browser, 'node', '-e',
    `fetch('http://127.0.0.1:4313/render', { method: 'POST', headers: { authorization: 'Bearer ${browserToken}', 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://shop.example/slow', orgId: 'o', taskId: 'slow',
        policy: ${JSON.stringify(POLICY)}, options: {}, limits: { timeoutMs: 20000, maxRequests: 20, maxBytes: 1048576, maxRedirects: 2, maxResponseBytes: 1048576 } }) })`]);
  let sandbox = '';
  for (let attempt = 0; attempt < 20 && !/renderer/.test(sandbox); attempt++) {
    spawnSync('sleep', ['0.3']);
    sandbox = inBrowser('sh', '-c', PROBE).stdout;
  }
  const renderers = sandbox.split('\n').filter(Boolean);
  check('Chromium renderers run sandboxed (own user, PID and network namespaces, seccomp)', slow.status === 0 && renderers.length > 0
    && renderers.every((line) => /seccomp=2 userns=own pidns=own netns=own/.test(line)), renderers.join(' | ') || 'no renderer seen');

  const download = render('https://shop.example/download');
  const direct = render('https://shop.example/file.zip');
  spawnSync('sleep', ['1']);
  const files = inBrowser('sh', '-c', 'find /tmp /home/node -name "sbt-probe*" -o -name "*.zip" -o -name "*.crdownload" 2>/dev/null').stdout.trim();
  check('downloads are refused and nothing is written', download.body?.ok === true && direct.body?.code === 'UNSUPPORTED_CONTENT' && files === '',
    files || direct.body?.code || '');
} catch (error) {
  if (!results.length || results.every((result) => result.ok)) check('the container test ran to the end', false, String(error).slice(0, 400));
} finally {
  cleanup();
}
const failed = results.filter((result) => !result.ok).length;
process.stdout.write(`\n${results.length - failed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
