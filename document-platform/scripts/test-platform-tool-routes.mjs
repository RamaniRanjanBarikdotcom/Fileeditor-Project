import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const requireFromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { listToolManifests } = requireFromWeb('@docconv/tool-registry');
const base = new URL(process.argv[2] || 'http://127.0.0.1:4782');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Use a local web fixture.');

let checked = 0;
for (const manifest of listToolManifests().filter(({ published }) => published)) {
  const response = await fetch(new URL(manifest.routes.web, base), { signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200, manifest.routes.web);
  assert.match(response.headers.get('content-type') || '', /^text\/html/);
  await response.body?.cancel();
  checked++;
}
console.log(`HTTP availability verified for ${checked} tool routes.`);
