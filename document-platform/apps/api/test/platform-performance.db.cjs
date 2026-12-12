const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { ToolsService } = require('../dist/products/docs/tools/tools.service');
const { ProductsService } = require('../dist/core/catalog/products.service');
const { cursorListArgs } = require('../dist/common/cursor-page');

test('tool totals use a single grouped query and catalog prices/releases are batched', async () => {
  const target = new URL(process.env.PLATFORM_DATABASE_TEST_URL);
  assert.equal(target.hostname, '127.0.0.1');
  const db = new PrismaClient({ datasourceUrl: target.href, log: [{ emit: 'event', level: 'query' }] });
  const statements = [];
  db.$on('query', ({ query }) => statements.push(query));
  const fixture = 'platform-perf-' + randomUUID();
  try {
    await db.tool.create({ data: { slug: fixture, category: fixture, name: 'Synthetic tool',
      acceptedFormats: ['txt'], outputFormats: ['html'], engine: 'fixture' } });
    const products = await Promise.all([0, 1, 2].map((n) => db.product.create({ data: {
      slug: fixture + '-' + n, name: 'Synthetic product', description: 'Fixture', type: 'AUTOMATION', isPublished: true,
      sortOrder: -1000, prices: { create: { currency: 'USD', amountMinorUnits: 100, provider: 'STRIPE' } },
      releases: { create: { version: '1.0.0', storageKey: 'fixture', fileSizeBytes: 1, fileSha256: 'fixture', isCurrent: true } },
    }})));
    statements.length = 0;
    const categories = await new ToolsService(db).getCategories();
    assert.equal(categories.find(({ category }) => category === fixture).count, 1);
    assert.equal(statements.length, 1);
    assert.match(statements.pop(), /GROUP BY/);
    const service = new ProductsService(db, { read: (_scope, _params, load) => load() });
    const first = await service.getPublishedProducts('AUTOMATION', cursorListArgs('start', 2));
    assert.equal(first.data.length, 2);
    assert.ok(first.data.every((product) => product.prices.length && product.currentRelease));
    assert.equal(statements.length, 3, 'Products, active prices and releases are loaded in three batched statements.');
    const second = await service.getPublishedProducts('AUTOMATION', cursorListArgs(first.nextCursor, 2));
    assert.ok(second.data.every((product) => !first.data.some((item) => item.id === product.id)));
    assert.equal([...first.data, ...second.data].filter((product) => products.some((item) => item.id === product.id)).length, 3);
  } finally {
    await db.product.deleteMany({ where: { slug: { startsWith: fixture } } });
    await db.tool.deleteMany({ where: { slug: fixture } });
    await db.$disconnect();
  }
});
