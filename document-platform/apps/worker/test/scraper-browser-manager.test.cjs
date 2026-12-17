// Phase 03B: the browser manager's pool, recycling and recovery, driven by a fake provider so
// the interleavings are exact. The security behaviour is covered with real Chromium in
// scraper-browser-security.test.cjs; this file covers resource control.
const assert = require('node:assert/strict');
const test = require('node:test');
const { BrowserManager, BrowserBusyError, BrowserUnavailableError } = require('../dist/scraper/browser/manager');

function fakeProvider() {
  const state = { launches: 0, sessions: [], openContexts: 0, peakContexts: 0 };
  const provider = {
    id: 'playwright-chromium',
    async launch() {
      state.launches++;
      const listeners = [];
      const session = {
        alive: true, closed: false, killed: false,
        providerId: 'playwright-chromium',
        version: async () => '1.0',
        connected: () => session.alive,
        pid: () => 1000 + state.launches,
        async newContext() {
          await new Promise((resolve) => setTimeout(resolve, 5));
          state.openContexts++;
          state.peakContexts = Math.max(state.peakContexts, state.openContexts);
          let open = true;
          return { async close() { if (open) { open = false; state.openContexts--; } }, newPage: async () => { throw new Error('not used'); } };
        },
        onDisconnected: (callback) => listeners.push(callback),
        async close() { session.closed = true; session.alive = false; listeners.forEach((callback) => callback()); },
        kill() { session.killed = true; session.alive = false; listeners.forEach((callback) => callback()); },
        crash() { session.alive = false; listeners.forEach((callback) => callback()); },
      };
      state.sessions.push(session);
      return session;
    },
  };
  return { provider, state };
}

const config = { viewport: { width: 800, height: 600 }, locale: 'en-US', userAgent: 'test', javaScriptEnabled: true };
const owner = (orgId, taskId = Math.random().toString(36)) => ({ orgId, taskId });
const managerWith = (provider, overrides = {}) => new BrowserManager({ provider, launch: { executablePath: '/x', headless: true, args: [], launchTimeoutMs: 1000 },
  maxContexts: 2, maxWaiting: 8, recycleAfterTasks: 100, recycleAfterMs: 60_000, closeTimeoutMs: 200, ...overrides });

test('the pool never holds more contexts than allowed, however releases interleave', async () => {
  const { provider, state } = fakeProvider();
  const manager = managerWith(provider, { maxContexts: 2, maxWaiting: 20 });
  const signal = new AbortController().signal;
  await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const lease = await manager.acquireContext(owner(`org-${i % 3}`), config, signal);
    assert.ok(manager.health().activeContexts <= 2);
    await new Promise((resolve) => setTimeout(resolve, (i * 7) % 13));
    await manager.releaseContext(lease, `org-${i % 3}`);
  }));
  assert.equal(state.peakContexts, 2, 'two at a time, never more');
  assert.equal(manager.health().activeContexts, 0);
  assert.equal(state.launches, 1);
  await manager.shutdown();
});

test('a full queue is refused at once, and a waiter can be cancelled', async () => {
  const { provider } = fakeProvider();
  const manager = managerWith(provider, { maxContexts: 1, maxWaiting: 1 });
  const signal = new AbortController().signal;
  const held = await manager.acquireContext(owner('a'), config, signal);
  const cancel = new AbortController();
  const waiting = manager.acquireContext(owner('b'), config, cancel.signal);
  await assert.rejects(manager.acquireContext(owner('c'), config, signal), BrowserBusyError);
  cancel.abort();
  await assert.rejects(waiting);
  assert.equal(manager.health().waiting, 0);
  await manager.releaseContext(held, 'a');
  const next = await manager.acquireContext(owner('d'), config, signal);
  await manager.releaseContext(next, 'd');
  assert.equal(manager.health().activeContexts, 0);
  await manager.shutdown();
});

test('the browser is recycled after its task budget, only when idle', async () => {
  const { provider, state } = fakeProvider();
  const manager = managerWith(provider, { maxContexts: 2, recycleAfterTasks: 2 });
  const signal = new AbortController().signal;
  for (let i = 0; i < 2; i++) await manager.releaseContext(await manager.acquireContext(owner('a'), config, signal), 'a');
  assert.equal(state.launches, 1);
  // Due now; the next lease starts a fresh browser and the old one is closed, not killed.
  const lease = await manager.releaseContext(await manager.acquireContext(owner('a'), config, signal), 'a');
  assert.equal(lease, undefined);
  assert.equal(state.launches, 2);
  assert.equal(state.sessions[0].closed, true);
  assert.equal(manager.health().crashes, 0, 'a recycle is not a crash');
  await manager.shutdown();
});

test('a crashed browser is counted and replaced; a lease of another workspace is refused', async () => {
  const { provider, state } = fakeProvider();
  const manager = managerWith(provider);
  const signal = new AbortController().signal;
  const lease = await manager.acquireContext(owner('org-a'), config, signal);
  await assert.rejects(manager.releaseContext(lease, 'org-b'), /another workspace/);
  state.sessions[0].crash();
  assert.equal(manager.health().crashes, 1);
  assert.equal(manager.health().state, 'down');
  await manager.releaseContext(lease, 'org-a');
  await manager.releaseContext(await manager.acquireContext(owner('org-a'), config, signal), 'org-a');
  assert.equal(state.launches, 2);
  assert.equal(manager.health().state, 'ready');
  await manager.shutdown();
});

test('shutdown refuses waiters and new leases and closes the browser', async () => {
  const { provider, state } = fakeProvider();
  const manager = managerWith(provider, { maxContexts: 1 });
  const signal = new AbortController().signal;
  await manager.acquireContext(owner('a'), config, signal);
  const waiting = manager.acquireContext(owner('b'), config, signal);
  await manager.shutdown();
  await assert.rejects(waiting, BrowserUnavailableError);
  await assert.rejects(manager.acquireContext(owner('c'), config, signal), BrowserUnavailableError);
  assert.equal(state.openContexts, 0, 'open contexts were closed');
  assert.equal(state.sessions[0].closed, true);
});
