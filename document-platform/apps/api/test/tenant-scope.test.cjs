const assert = require('node:assert/strict');
const test = require('node:test');
const { tenantWhere } = require('../dist/common/tenant-scope');
const { BlogProductsService } = require('../dist/products/blog-studio/blog-products.service');

test('tenant filters require a nonempty organization and override an untrusted filter', () => {
  assert.throws(() => tenantWhere(undefined, { id: 'item' }), /organization/i);
  assert.throws(() => tenantWhere(' ', { id: 'item' }), /organization/i);
  assert.deepEqual(tenantWhere('tenant-a', { id: 'item', organizationId: 'tenant-b' }), {
    id: 'item',
    organizationId: 'tenant-a',
  });
});

test('deleting a blog product requires its organization and collection in the write itself', async () => {
  const operations = [];
  const prisma = {
    blogProduct: {
      deleteMany: async (query) => {
        operations.push(query);
        return { count: 0 };
      },
    },
  };
  const service = new BlogProductsService(prisma);
  await assert.rejects(service.deleteProduct('tenant-a', 'collection-a', 'product-b'), /not found/i);
  assert.deepEqual(operations, [{ where: { id: 'product-b', collectionId: 'collection-a', organizationId: 'tenant-a' } }]);
});

test('direct file lookup still filters by the selected workspace for the same user', async () => {
  const { FilesService } = require('../dist/products/docs/files/files.service');
  const visits = [];
  const service = new FilesService({
    storedFile: { async findFirst({ where }) {
      visits.push(where);
      return where.organizationId === 'org-a' ? { id: 'file-a', sizeBytes: 5n } : null;
    } },
  });
  assert.equal((await service.getFile('file-a', 'same-user', 'org-a')).sizeBytes, 5);
  await assert.rejects(service.getFile('file-a', 'same-user', 'org-b'), { status: 404 });
  assert.equal(visits[1].organizationId, 'org-b');
});
