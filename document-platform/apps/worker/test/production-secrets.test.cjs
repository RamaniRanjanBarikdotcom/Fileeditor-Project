const assert = require('node:assert/strict');
const test = require('node:test');
const { productionSecretErrors } = require('@docconv/shared-types');

const required = [
  'JWT_SECRET', 'JWT_REFRESH_SECRET', 'LICENSE_ENCRYPTION_KEY',
  'IP_HMAC_SECRET', 'BLOG_STUDIO_ENCRYPTION_KEY', 'STORAGE_SECRET_KEY',
];

function validEnvironment() {
  return {
    NODE_ENV: 'production',
    COOKIE_SECURE: 'true',
    DATABASE_URL: 'postgresql://user:synthetic-password@database.example/db',
    ...Object.fromEntries(required.map((name, index) => [name, String(index).repeat(40)])),
  };
}

test('production startup rejects empty, short and known default values for every key', () => {
  for (const key of required) {
    for (const value of ['', 'too-short', 'prefix-local-development-' + 'a'.repeat(40)]) {
      const errors = productionSecretErrors({ ...validEnvironment(), [key]: value });
      assert.equal(errors.length, 1);
      assert.match(errors[0], new RegExp(key));
      if (value) assert.equal(errors[0].includes(value), false);
    }
  }
});

test('checks decoded database passwords, production cookies and production deployment modes', () => {
  assert.deepEqual(productionSecretErrors(validEnvironment()), []);
  const errors = productionSecretErrors({
    ...validEnvironment(),
    NODE_ENV: 'development',
    DEPLOYMENT_MODE: 'STAGING',
    COOKIE_SECURE: 'false',
    DATABASE_URL: 'postgresql://user:docconv%5Fsecret@database.example/db',
  });
  assert.deepEqual(errors.map((error) => error.split(' must')[0]), ['DATABASE_URL password', 'COOKIE_SECURE']);
  assert.deepEqual(productionSecretErrors({ NODE_ENV: 'development' }), []);
});
