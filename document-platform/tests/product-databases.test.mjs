import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { productDatabaseUrl } = requireFromApi('@docconv/shared-types');

test('product database credentials select the owning schema with a local fallback', () => {
  const common = 'postgresql://local@127.0.0.1/workspace?schema=public';
  const env = { DATABASE_URL: common, COMMERCE_DATABASE_URL: 'postgresql://commerce@127.0.0.1/workspace?schema=commerce' };
  assert.equal(productDatabaseUrl('commerce', env), env.COMMERCE_DATABASE_URL);
  for (const schema of ['platform', 'docs', 'blog', 'invoice', 'memory', 'scraper']) {
    assert.equal(productDatabaseUrl(schema, env), common);
  }
  assert.equal(productDatabaseUrl('platform', { ...env, PLATFORM_DATABASE_URL: ' ' }), common);
});
