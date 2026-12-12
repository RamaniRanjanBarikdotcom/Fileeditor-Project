const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Readable } = require('node:stream');
const test = require('node:test');
const { CommerceCredentialVault, minimizeCommercePage, commerceMasterKey } = require('../dist');

test('credentials use independent envelopes, reject tenant swaps and reject tampering', async () => {
  const objects = new Map();
  const storage = {
    async upload(_bucket, key, body) { objects.set(key, Buffer.from(body)); },
    async download(_bucket, key) { return Readable.from([objects.get(key)]); },
  };
  const vault = new CommerceCredentialVault(storage, randomBytes(32));
  const values = { accessToken: 'only-a-fixture', refreshToken: 'synthetic-only' };
  const key = await vault.store('a', 'store', values);
  const second = await vault.store('a', 'store', values);
  assert.notEqual(key, second);
  assert.notDeepEqual(objects.get(key), objects.get(second));
  assert.equal(objects.get(key).includes(values.accessToken), false);
  assert.deepEqual(await vault.load('a', 'store', key), values);
  await assert.rejects(vault.load('b', 'store', key), /reference/);
  objects.set(second, objects.get(key));
  await assert.rejects(vault.load('a', 'store', second), /authentication/);
  const corrupted = JSON.parse(objects.get(key).toString());
  const cipher = Buffer.from(corrupted.payload.ciphertext, 'base64');
  cipher[0] ^= 1;
  corrupted.payload.ciphertext = cipher.toString('base64');
  objects.set(key, Buffer.from(JSON.stringify(corrupted)));
  await assert.rejects(vault.load('a', 'store', key), /authentication/);
});

test('only dedicated, canonical 32-byte master keys are accepted', () => {
  const COMMERCE_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  assert.equal(commerceMasterKey({ COMMERCE_ENCRYPTION_KEY }).length, 32);
  assert.throws(() => commerceMasterKey({ COMMERCE_ENCRYPTION_KEY: 'placeholder' }), /32-byte/);
  assert.throws(() => commerceMasterKey({ COMMERCE_ENCRYPTION_KEY, LICENSE_ENCRYPTION_KEY: COMMERCE_ENCRYPTION_KEY }), /dedicated/);
});

test('orders retain operational identifiers, totals and lines while discarding buyer data', () => {
  const orders = minimizeCommercePage('orders', [{
    externalId: 'o-1', status: 'complete', currency: 'USD', orderedAt: '2026-12-11T04:00:00.000Z', totalMinor: 2000,
    buyer: { name: 'Synthetic Buyer', address: 'Fixture Street', email: 'fixture@example.invalid', phone: '+0000' },
    buyerName: 'Synthetic Buyer', paymentToken: 'excluded',
    items: [{ externalProductId: 'p-1', qty: 2, priceMinor: 1000, feeMinor: 20, buyerEmail: 'excluded' }],
  }]);
  assert.deepEqual(orders, [{
    externalId: 'o-1', status: 'complete', currency: 'USD', orderedAt: '2026-12-11T04:00:00.000Z', totalMinor: 2000,
    items: [{ externalProductId: 'p-1', qty: 2, priceMinor: 1000, feeMinor: 20 }],
  }]);
});
