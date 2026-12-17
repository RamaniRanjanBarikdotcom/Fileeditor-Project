// Test-only engines and contexts. Nothing here is registered by production code.
const { evidenceId } = require('../dist');

const job = (overrides = {}) => ({
  orgId: 'org-a', userId: 'user-a', roles: ['MEMBER'], jobId: 'job-1', correlationId: 'corr-1',
  requestedAt: '2026-12-17T00:00:00.000Z', ...overrides,
});

const policy = (overrides = {}) => ({
  policyVersion: 'public-crawl-v1', acceptedVersion: 'public-crawl-v1', robots: 'respect', stopOnChallenge: true,
  stopOnAuthorizationRequired: true, connectorOnlyPlatforms: ['x', 'facebook', 'instagram', 'linkedin', 'tiktok', 'youtube', 'reddit'],
  blockedPlatforms: [],
  ...overrides,
});

const adminBudget = () => ({
  maxPages: 50, maxRequests: 55, maxRedirects: 10, maxDurationMs: 120_000, maxResponseBytes: 524_288, maxConcurrency: 1, perHostDelayMs: 1000,
});

const crawlRequest = (url = 'https://shop.example/', overrides = {}) => ({
  contractVersion: 1, mode: 'crawl', targets: [{ kind: 'url', url }], ...overrides,
});

/** A configurable fake engine that records calls. */
function fakeEngine(overrides = {}) {
  const calls = { execute: 0, supports: 0, health: 0 };
  const engine = {
    calls,
    definition: {
      id: 'fake-crawler', version: '1.0.0', description: 'Test engine',
      capabilities: ['http-acquisition', 'static-html-extraction', 'link-discovery', 'source-evidence'],
      targetKinds: ['url'], modes: ['crawl'], fields: ['url', 'title', 'status'], ...overrides.definition,
    },
    available: overrides.available ?? (() => true),
    async supports() { calls.supports++; return overrides.supports ?? { supported: true, reason: 'test support' }; },
    async healthCheck() {
      calls.health++;
      if (overrides.healthThrows) throw new Error('internal detail: connection string postgres://secret');
      return { status: 'healthy', checkedAt: new Date().toISOString() };
    },
    async execute(request, context) {
      calls.execute++;
      calls.lastContext = context;
      if (overrides.execute) return overrides.execute(request, context);
      const recordId = 'page:1';
      const id = evidenceId(recordId, 'title');
      return {
        engineId: engine.definition.id, engineVersion: engine.definition.version, outcome: 'success',
        records: [{ id: recordId, targetUrl: request.targets[0].url, fields: { title: { value: 'Home', status: 'observed', evidenceIds: [id] } } }],
        evidence: [{ id, recordId, field: 'title', status: 'observed', engineId: engine.definition.id, engineVersion: '1.0.0',
          method: 'html-css', locator: 'title', sourceUrl: request.targets[0].url, artifactRef: null }],
        warnings: [], errors: [], usage: { requests: 2, bytes: 100, pages: 1, redirects: 0, durationMs: 5 },
      };
    },
  };
  return engine;
}

module.exports = { job, policy, adminBudget, crawlRequest, fakeEngine };
