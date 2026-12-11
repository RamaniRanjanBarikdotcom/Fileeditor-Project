const test = require('node:test');
const assert = require('node:assert/strict');
const { UrlSecurityService, isSafeIp } = require('../dist');

const service = new UrlSecurityService();

test('allows public unicast IPv4 and IPv6 addresses', async () => {
  for (const host of ['8.8.8.8', '1.1.1.1', '[2606:4700:4700::1111]', '[::ffff:8.8.8.8]']) {
    await service.validateUrl(`https://${host}/example`);
  }
});

test('blocks alternate representations of private URLs and internal names', async () => {
  for (const host of [
    'localhost', 'localhost.', '127.0.0.1', '127.1', '0', '0.0.0.0',
    '2130706433', '0x7f000001', '0177.0.0.1', '[::1]',
    '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '169.254.169.254', '[fd00::1]',
    '100.64.0.1', 'metadata.google.internal.', 'metadata', 'instance-data',
  ]) {
    await assert.rejects(service.validateUrl(`http://${host}/`), { code: 'BLOCKED_PRIVATE_NETWORK' }, host);
  }
});

test('blocks special-use ranges and IPv6 transition addresses', () => {
  for (const address of [
    '0.1.2.3', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.0.1',
    '172.16.0.1', '192.0.0.1', '192.0.2.1', '192.168.0.1', '198.18.0.1',
    '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fe80::1', 'ff00::1', '2001:db8::1', '::7f00:1',
    '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001::1',
  ]) {
    assert.equal(isSafeIp(address), false, address);
  }
});

test('blocks unsupported protocols and embedded credentials', async () => {
  for (const url of [
    'file:///etc/passwd', 'ftp://example.com', 'gopher://example.com',
    'data:text/plain,hello', 'javascript:void(0)', 'blob:https://example.com/file',
  ]) {
    await assert.rejects(service.validateUrl(url), { code: 'UNSUPPORTED_PROTOCOL' });
  }
  await assert.rejects(service.validateUrl('https://user:password@example.com/'), { code: 'INVALID_URL' });
});
