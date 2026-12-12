import assert from 'node:assert/strict';
import test from 'node:test';
import { containerMatrix } from '../scripts/ci-container-matrix.mjs';

test('builds only the deployable apps affected by workspace tasks', () => {
  const changes = containerMatrix(['@docconv/worker', '@docconv/logging', 'web'], []);
  assert.deepEqual(changes.map((entry) => entry.app), ['web', 'worker']);
});

test('the API build file affects both API runtime images', () => {
  assert.deepEqual(containerMatrix([], ['document-platform/apps/api/Dockerfile']).map(({ app, target }) => [app, target]),
    [['api', 'api-runtime'], ['blog-studio-api', 'blog-runtime']]);
});

test('Docker settings and workspace resolution affect every deployable image', () => {
  assert.equal(containerMatrix([], ['document-platform/.dockerignore']).length, 4);
  assert.equal(containerMatrix([], ['document-platform/pnpm-lock.yaml']).length, 4);
  assert.deepEqual(containerMatrix([], ['document-platform/CONTRIBUTING.md']), []);
});
