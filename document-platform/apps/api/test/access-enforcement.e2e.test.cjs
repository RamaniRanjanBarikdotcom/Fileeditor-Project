const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { after, before, test } = require('node:test');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');

const apiUrl = process.env.E2E_API_URL || process.env.API_URL || 'http://localhost:4201/api/v1';
const origin = process.env.E2E_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
const prisma = new PrismaClient();
const password = 'Fixture-enforcement-54!';
const slug = 'compress-pdf';
const fixture = resolve(__dirname, '../../../tests/fixtures/pdf/basic.pdf');
let owner;
let other;
let admin;
let member;
let viewer;
let draft;
let blogId;
let businessId;

async function call(actor, path, method = 'GET', body) {
  const headers = { Origin: origin };
  if (actor) headers.Authorization = `Bearer ${actor.token}`;
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const options = { method, headers };
  if (body !== undefined) options.body = body instanceof FormData ? body : JSON.stringify(body);
  const response = await fetch(`${apiUrl}${path}`, options);
  return { status: response.status, body: await response.json() };
}

async function success(actor, path, method, body, status = 201) {
  const result = await call(actor, path, method, body);
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body.data;
}

function account(token) {
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  return { token, userId: claims.sub, organizationId: claims.orgId };
}

async function register(label) {
  const data = await success(null, '/auth/register', 'POST', {
    email: `${label}-${randomUUID()}@fixture.invalid`, password, organizationName: 'Access enforcement fixtures',
  });
  return account(data.accessToken);
}

async function addMember(organizationId, key, passwordHash) {
  const email = `${key}-${randomUUID()}@fixture.invalid`;
  const role = await prisma.role.findFirstOrThrow({
    where: { key, organizationId: null, scope: 'TENANT', isSystem: true },
  });
  const created = await prisma.user.create({
    data: {
      email,
      passwordHash,
      memberships: { create: { organizationId, role: key.toUpperCase(), memberRoles: { create: { roleId: role.id } } } },
    },
  });
  const data = await success(null, '/auth/login', 'POST', { email, password }, 200);
  return { ...account(data.accessToken), membershipId: (await prisma.organizationMember.findUniqueOrThrow({
    where: { organizationId_userId: { organizationId, userId: created.id } },
  })).id };
}

async function forbidden(actor, path, method, body, permission) {
  const result = await call(actor, path, method, body);
  assert.equal(result.status, 403, JSON.stringify(result.body));
  assert.equal(result.body.code, 'PERMISSION_DENIED');
  if (permission) assert.equal(result.body.permission, permission);
}

before(async () => {
  owner = await register('enforce-owner');
  other = await register('enforce-other');
  const passwordHash = await bcrypt.hash(password, 4);
  [admin, member, viewer] = await Promise.all(
    ['admin', 'member', 'viewer'].map((key) => addMember(owner.organizationId, key, passwordHash)),
  );
  const business = await success(owner, '/invoicing/businesses', 'POST', { name: 'Fixture business', country: 'US' });
  businessId = business.id;
  draft = await success(owner, '/invoicing/documents', 'POST', {
    businessId, documentType: 'TAX_INVOICE', issueDate: new Date().toISOString().slice(0, 10),
    buyer: { name: 'Fixture buyer' },
    lines: [{ description: 'Fixture work', quantity: '1', unitPrice: '10', taxRate: '0', supplyKind: 'SERVICES' }],
  });
  const blog = await prisma.blogDocument.create({
    data: {
      organizationId: owner.organizationId, createdByUserId: viewer.userId, title: 'Fixture blog title',
      slug: 'fixture-blog', topic: 'Fixture workspace', html: '<p>Original text</p>',
      editorJson: {}, metadataJson: {}, language: 'en', wordCount: 2, status: 'READY',
    },
  });
  blogId = blog.id;
});

after(() => prisma.$disconnect());

test('viewer can read invoices and stock and cannot mutate expenses or stock', async () => {
  await success(viewer, `/invoicing/documents/${draft.id}`, 'GET', undefined, 200);
  await success(viewer, '/inventory/warehouses', 'GET', undefined, 200);
  await forbidden(viewer, '/invoicing/documents', 'POST', {}, 'invoice.documents.create');
  await forbidden(viewer, '/inventory/adjustments', 'POST', {}, 'inventory.stock.adjust');
});

test('member cannot void invoices or manage settings and admin can', async () => {
  await forbidden(member, `/invoicing/documents/${draft.id}/void`, 'POST', { reason: 'Fixture correction' }, 'invoice.documents.void');
  await forbidden(member, `/invoicing/businesses/${businessId}`, 'PATCH', { name: 'Member change' }, 'invoice.businesses.manage');
  await forbidden(member, '/inventory/reconcile', 'GET', undefined, 'inventory.stock.reconcile');
  await forbidden(member, '/blog-studio/settings', 'PATCH', {}, 'blog.settings.manage');
  await forbidden(viewer, '/blog-studio/settings', 'PATCH', {}, 'blog.settings.manage');
  await success(admin, `/invoicing/businesses/${businessId}`, 'PATCH', { name: 'Admin change' }, 200);
  await success(admin, '/inventory/reconcile', 'GET', undefined, 200);
  await success(admin, '/blog-studio/settings', 'PATCH', {}, 200);
  await success(admin, `/invoicing/documents/${draft.id}/issue`, 'POST', {});
  await success(admin, `/invoicing/documents/${draft.id}/void`, 'POST', { reason: 'Fixture correction' });
});

test('legacy Blog Studio editing remains available to a viewer with the permission', async () => {
  await success(viewer, `/blog-studio/blogs/${blogId}`, 'PATCH', { title: 'Authorized viewer edit', version: 1 }, 200);
});

test('cross-tenant invoice, file, blog and memory IDs all return 404', async () => {
  const file = await success(owner, '/files/paste', 'POST', { format: 'txt', content: 'Fixture text' });
  const project = await success(owner, '/ai/projects', 'POST', { name: 'Fixture project' });
  const memory = await success(owner, '/ai/memories', 'POST', {
    projectId: project.id, type: 'FACT', title: 'Fixture language', content: 'Keep example templates in plain English.',
  });
  for (const path of [
    `/invoicing/documents/${draft.id}`, `/files/${file.id}`,
    `/blog-studio/blogs/${blogId}`, `/ai/memories/${memory.id}`,
  ]) {
    assert.equal((await call(owner, path)).status, 200, path);
    assert.equal((await call(other, path)).status, 404, path);
  }
});

test('public invoice links disappear while their tenant is suspended or its app is disabled', async () => {
  const invoice = await success(admin, '/invoicing/documents', 'POST', {
    businessId, documentType: 'TAX_INVOICE', issueDate: new Date().toISOString().slice(0, 10),
    buyer: { name: 'Share fixture' },
    lines: [{ description: 'Fixture work', quantity: '1', unitPrice: '15', taxRate: '0', supplyKind: 'SERVICES' }],
  });
  await success(admin, `/invoicing/documents/${invoice.id}/issue`, 'POST', {});
  const link = await success(admin, `/invoicing/documents/${invoice.id}/share-links`, 'POST', {});
  const path = `/public/invoices/${link.token}`;
  assert.equal((await call(null, path)).status, 200);
  await prisma.organization.update({ where: { id: owner.organizationId }, data: { status: 'SUSPENDED' } });
  try {
    assert.equal((await call(null, path)).status, 404);
    assert.equal((await call(null, `${path}/pdf`)).status, 404);
  } finally {
    await prisma.organization.update({ where: { id: owner.organizationId }, data: { status: 'ACTIVE' } });
  }
  const key = { organizationId: owner.organizationId, appKey: 'invoice' };
  await prisma.tenantApp.update({ where: { organizationId_appKey: key }, data: { status: 'DISABLED' } });
  try {
    assert.equal((await call(null, path)).status, 404);
  } finally {
    await prisma.tenantApp.update({ where: { organizationId_appKey: key }, data: { status: 'ENABLED' } });
  }
  assert.equal((await call(null, path)).status, 200);
});

test('the free plan can prepare a purchase draft and still gets 402 on issue', async () => {
  const order = await success(member, '/invoicing/documents', 'POST', {
    businessId, documentType: 'PURCHASE_ORDER', issueDate: new Date().toISOString().slice(0, 10),
    buyer: { name: 'Fixture supplier' },
    lines: [{ description: 'Fixture supplies', quantity: '1', unitPrice: '10', taxRate: '0', supplyKind: 'GOODS' }],
  });
  assert.equal((await call(member, `/invoicing/documents/${order.id}/issue`, 'POST', {})).status, 402);
  assert.equal((await call(member, '/invoicing/recurring', 'POST', {
    sourceDocumentId: draft.id, frequency: 'MONTHLY', startOn: new Date().toISOString().slice(0, 10),
  })).status, 402);
});

test('an explicit tool denial is immediate while anonymous use remains available', async () => {
  await prisma.$transaction([
    prisma.memberPermissionOverride.create({ data: {
      membershipId: member.membershipId, permissionKey: `tools.run.${slug}`, effect: 'DENY',
    } }),
    prisma.organization.update({ where: { id: owner.organizationId }, data: { accessVersion: { increment: 1 } } }),
  ]);
  const form = new FormData();
  form.set('file', new Blob([readFileSync(fixture)], { type: 'application/pdf' }), 'fixture.pdf');
  await forbidden(member, `/tools/${slug}/execute`, 'POST', form, `tools.run.${slug}`);
  const source = await success(member, '/files/upload', 'POST', form);
  await forbidden(member, '/conversions', 'POST', {
    sourceFileId: source.id, targetFormat: 'pdf', settings: { pdfOperation: 'pdf.compress' },
  }, `tools.run.${slug}`);
  const job = await call(null, `/tools/${slug}/execute`, 'POST', form);
  assert.equal(job.status, 201, JSON.stringify(job.body));
  assert.ok(job.body.data.jobId ?? job.body.data.id);
});
