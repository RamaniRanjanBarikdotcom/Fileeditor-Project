const assert = require('node:assert/strict');
const test = require('node:test');
const { runBenchmark } = require('./benchmark.cjs');

// The gold set is small and local: these thresholds describe these fixtures only and
// are not a claim about accuracy on arbitrary websites (BENCHMARKS.md).
test('gold fixtures: every expected value is extracted exactly, nothing is invented, every value has evidence', async () => {
  const { metrics, pages } = await runBenchmark();
  const problems = pages.flatMap((page) => [...page.missingRecords, ...page.wrong, ...page.forbidden, ...page.status, ...page.text]
    .map((problem) => `${page.fixture}: ${problem}`));
  assert.deepEqual(problems, []);
  assert.equal(metrics.fieldPrecision, 1);
  assert.equal(metrics.fieldRecall, 1);
  assert.equal(metrics.recordRecall, 1);
  assert.equal(metrics.falseRecords, 0);
  assert.equal(metrics.statusAccuracy, 1);
  assert.equal(metrics.textChecks, 1);
  assert.equal(metrics.renderingAccuracy, 1);
  assert.equal(metrics.evidenceCoverage, 1);
});
