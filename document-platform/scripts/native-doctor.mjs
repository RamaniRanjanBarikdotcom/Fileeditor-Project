import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { loadEnvFile } from 'node:process';

const checks = [];
const hostingerMode = process.argv.includes('--hostinger');
const nodeMajor = Number(process.versions.node.split('.')[0]);
checks.push({
  name: `Node.js ${process.versions.node}`,
  ok: nodeMajor >= 20,
  hint: 'Install Node.js 20 or newer.',
});

const nativeCommands = hostingerMode
  ? []
  : [
      ['pandoc', ['--version']],
      ['pdftotext', ['-v']],
      ['pdftoppm', ['-v']],
      ['fc-match', ['sans-serif']],
      ['tesseract', ['--version']],
      ['pdf2docx', ['--help']],
      ['libreoffice', ['--version']],
    ];

for (const [command, args] of nativeCommands) {
  const result = spawnSync(command, args, { stdio: 'ignore' });
  checks.push({
    name: command,
    ok: !result.error && result.status !== null,
    hint:
      command === 'pdf2docx'
          ? 'Install the layout-aware Word engine: python3 -m pip install pdf2docx==0.5.13.'
        : command === 'libreoffice'
          ? 'Install LibreOffice for DOCX compatibility validation.'
        : command === 'fc-match'
          ? 'Install fontconfig and broad fallback fonts (Debian/Ubuntu: fontconfig fonts-noto-core fonts-noto-cjk fonts-liberation2).'
          : `Install ${command} (macOS: brew install pandoc poppler tesseract fontconfig).`,
  });
}

try {
  await access('.env', constants.R_OK);
  loadEnvFile('.env');
  checks.push({ name: 'Root .env file', ok: true, hint: '' });
} catch {
  checks.push({
    name: 'Root .env file',
    ok: false,
    hint: 'Copy .env.example to .env and review its secrets.',
  });
}

if (process.env.RLS_ENABLED === 'true') {
  for (const [variable, expected] of [
    ['DATABASE_URL', 'docconv_app'],
    ['DATABASE_MIGRATION_URL', 'docconv_owner'],
    ['DATABASE_WORKER_URL', 'docconv_worker'],
  ]) {
    let ok = false;
    try {
      const url = new URL(process.env[variable] ?? '');
      ok = ['postgresql:', 'postgres:'].includes(url.protocol) && decodeURIComponent(url.username) === expected;
    } catch {
      ok = false;
    }
    checks.push({ name: `${variable} uses ${expected}`, ok, hint: 'Configure the dedicated PostgreSQL login without sharing its credentials.' });
  }
}

const services = hostingerMode
  ? []
  : [
      ['PostgreSQL', '127.0.0.1', 5432],
      ['Redis', '127.0.0.1', 6379],
      ['MinIO', '127.0.0.1', 9000],
      ['Gotenberg', '127.0.0.1', 3100],
      ...(process.env.CLAMAV_ENABLED === 'true'
        ? [['ClamAV', '127.0.0.1', Number(process.env.CLAMAV_PORT || 3310)]]
        : []),
    ];

const canConnect = (host, port) =>
  new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1500);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });

for (const [name, host, port] of services) {
  checks.push({
    name: `${name} (${host}:${port})`,
    ok: await canConnect(host, port),
    hint: 'Start it locally or run: corepack pnpm infra:up',
  });
}

console.log(`\nAppToolkitLab ${hostingerMode ? 'Hostinger' : 'native'} runtime check\n`);
for (const check of checks) {
  console.log(`${check.ok ? 'PASS' : 'FAIL'}  ${check.name}`);
  if (!check.ok) console.log(`      ${check.hint}`);
}

if (checks.some((check) => !check.ok)) {
  console.log(
    `\n${hostingerMode ? 'Hostinger' : 'Native'} prerequisites are incomplete. See README.md for setup options.\n`,
  );
  process.exitCode = 1;
} else {
  console.log(`\nAll ${hostingerMode ? 'Hostinger' : 'native'} prerequisites are available.\n`);
}
