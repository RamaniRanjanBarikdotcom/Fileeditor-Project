const assert = require('node:assert/strict');
const dns = require('node:dns');
const test = require('node:test');
const { UrlSecurityService } = require('@docconv/url-security');
const { UrlSecurityFilter } = require('../dist/common/url-security.filter');

test('URL security API errors expose a stable code without DNS addresses', async (t) => {
  const address = '10.42.3.4';
  t.mock.method(dns.promises, 'lookup', async () => [{ address, family: 4 }]);
  const onBlocked = t.mock.fn();
  let status;
  let body;
  const response = {
    status(code) { status = code; return this; },
    json(value) { body = value; },
  };
  const host = { switchToHttp: () => ({ getResponse: () => response }) };
  await assert.rejects(new UrlSecurityService().validateUrl('https://external.example', onBlocked), (error) => {
    new UrlSecurityFilter().catch(error, host);
    return true;
  });
  assert.equal(status, 400);
  assert.equal(body.code, 'BLOCKED_PRIVATE_NETWORK');
  assert.doesNotMatch(JSON.stringify(body), /10\.42\.3\.4|external\.example/);
  assert.deepEqual(onBlocked.mock.calls[0].arguments, [{ hostname: 'external.example', address }]);
});
