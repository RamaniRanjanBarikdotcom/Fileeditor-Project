const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// scraper-core is shared by web, API and worker: it must stay free of I/O,
// Node built-ins, server frameworks and browser-automation libraries.
test('compiled package requires only zod and its own modules', () => {
  const dist = path.join(__dirname, '../dist');
  const files = fs.readdirSync(dist).filter((name) => name.endsWith('.js'));
  assert.ok(files.length >= 10);
  for (const file of files) {
    const source = fs.readFileSync(path.join(dist, file), 'utf8');
    for (const [, specifier] of source.matchAll(/require\("([^"]+)"\)/g)) {
      assert.ok(specifier === 'zod' || specifier.startsWith('./'), `${file} requires ${specifier}`);
    }
    assert.doesNotMatch(source, /\bprocess\.env\b|\bfetch\(|XMLHttpRequest|WebSocket\(/, `${file} performs I/O or reads configuration`);
  }
  const manifest = require('../package.json');
  assert.deepEqual(Object.keys(manifest.dependencies), ['zod']);
});
