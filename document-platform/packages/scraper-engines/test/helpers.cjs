// Test-only: runs fixtures through the real planner, pipeline and engines with an
// in-memory acquisition engine. Nothing here touches the network.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const core = require('@docconv/scraper-core');
const engines = require('../dist');

const job = () => ({ orgId: 'org-a', userId: 'user-a', roles: ['MEMBER'], jobId: 'job-1', correlationId: 'corr-1', requestedAt: '2026-12-17T00:00:00.000Z' });
const policy = () => ({ policyVersion: 'v1', acceptedVersion: 'v1', robots: 'respect', stopOnChallenge: true, stopOnAuthorizationRequired: true,
  connectorOnlyPlatforms: ['x', 'facebook', 'instagram', 'linkedin', 'tiktok', 'youtube', 'reddit'], blockedPlatforms: [] });
const adminBudget = () => ({ maxPages: 1, maxRequests: 10, maxRedirects: 5, maxDurationMs: 60_000, maxResponseBytes: 10 * 1024 * 1024, maxConcurrency: 1, perHostDelayMs: 0 });

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', 'pages', name), 'utf8');
}

function artifactFor(content, url = 'https://shop.example/page', overrides = {}) {
  return {
    id: 'artifact:fixture', requestedUrl: url, finalUrl: url, status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
    mediaType: 'text/html', contentKind: 'html', charset: 'utf-8', charsetSource: 'header', retrievedAt: '2026-12-17T00:00:00.000Z',
    byteLength: Buffer.byteLength(content), content, contentHash: `sha256:${crypto.createHash('sha256').update(content).digest('hex')}`,
    acquisitionEngineId: 'memory-http', acquisitionEngineVersion: '1.0.0', redirects: [], policyDecision: 'allowed', ...overrides,
  };
}

function memoryAcquisition(artifact) {
  const calls = { acquire: 0 };
  return {
    calls,
    definition: { id: 'memory-http', version: '1.0.0', description: 'In-memory test acquisition', stage: 'acquisition',
      capabilities: ['http-acquisition', 'source-evidence'], targetKinds: ['url'], modes: ['extract', 'preview'], fields: [] },
    available: () => true,
    async supports() { return { supported: true, reason: 'test' }; },
    async healthCheck() { return { status: 'healthy', checkedAt: new Date().toISOString() }; },
    async acquire() {
      calls.acquire++;
      return { outcome: 'success', artifact, errors: [], warnings: [], usage: { requests: 1, bytes: artifact.byteLength, pages: 1, redirects: 0, durationMs: 1 } };
    },
  };
}

/** Plans and executes an extract request for HTML (or an artifact), returning the validated result. */
async function extract(content, request = {}, { url = 'https://shop.example/page', artifact, limits } = {}) {
  const page = artifact ?? artifactFor(content, url);
  const acquisition = memoryAcquisition(page);
  const html = new engines.HtmlDomEngine({ limits });
  const structured = new engines.StructuredDataEngine({ limits });
  const registry = new core.EngineRegistry().register(acquisition).register(html).register(structured);
  const full = { contractVersion: 1, mode: 'extract', targets: [{ kind: 'url', url: page.requestedUrl }], ...request };
  const plan = await core.planExtraction(full, { registry, job: job(), policy: policy(), adminBudget: adminBudget() });
  if (plan.status !== 'ready') throw new Error(`plan rejected: ${JSON.stringify(plan.error)} ${JSON.stringify(plan.warnings)}`);
  const result = await core.executePlan(plan, registry, job(), policy(), new AbortController().signal);
  core.extractionResultSchema.parse(result);
  return Object.assign(result, { acquisitionCalls: acquisition.calls.acquire });
}

const byGroup = (result, group) => result.records.filter((record) => record.group === group);
const value = (record, field) => record?.fields[field]?.value;
const evidenceFor = (result, record, field) => result.evidence.filter((item) => record.fields[field]?.evidenceIds.includes(item.id));

module.exports = { core, engines, fixture, artifactFor, extract, byGroup, value, evidenceFor, job, policy };
