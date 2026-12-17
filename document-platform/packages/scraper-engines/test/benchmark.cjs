// Accuracy benchmark over the local gold dataset (docs/scraper/BENCHMARKS.md).
// Formulas follow MASTER_PLAN.md: field precision = correct accepted / accepted;
// field recall = correct / expected; record recall = matched / expected records.
const { extract, fixture } = require('./helpers.cjs');
const gold = require('./fixtures/gold.json');

const norm = (value) => {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (Array.isArray(value)) return value.map(norm);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, norm(value[key])]));
  return value;
};
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

function scoreRecords(expectedRecords, actualRecords, totals, page) {
  const used = new Set();
  for (const expected of expectedRecords) {
    const candidates = actualRecords.filter((record) => (record.group ?? 'custom') === expected.group && !used.has(record));
    const matchKey = expected.match;
    const found = candidates.find((record) => !matchKey || same(record.fields[matchKey]?.value, expected.fields[matchKey]));
    totals.expectedRecords++;
    totals.expectedFields += Object.keys(expected.fields).length;
    if (!found) { page.missingRecords.push(`${expected.group}:${matchKey ? expected.fields[matchKey] : ''}`); continue; }
    used.add(found);
    totals.matchedRecords++;
    for (const [key, want] of Object.entries(expected.fields)) {
      const got = found.fields[key];
      if (got && got.status !== 'missing') {
        totals.accepted++;
        if (got.status === 'observed' && same(got.value, want)) totals.correct++;
        else page.wrong.push(`${expected.group}.${key}: got ${JSON.stringify(got.value)} (${got.status}), want ${JSON.stringify(want)}`);
      } else {
        page.wrong.push(`${expected.group}.${key}: not found, want ${JSON.stringify(want)}`);
      }
    }
    // Fields the gold says the record does not have must not be invented.
    for (const key of Object.keys(found.fields)) {
      if (!(key in expected.fields) && expected.closed) { totals.accepted++; page.wrong.push(`${expected.group}.${key}: unexpected`); }
    }
  }
}

async function runBenchmark() {
  const totals = { expectedRecords: 0, matchedRecords: 0, expectedFields: 0, accepted: 0, correct: 0, forbiddenRecords: 0,
    statusChecks: 0, statusCorrect: 0, textChecks: 0, textCorrect: 0, valuesWithEvidence: 0, values: 0, renderingChecks: 0, renderingCorrect: 0 };
  const pages = [];
  for (const spec of gold.pages) {
    const page = { fixture: spec.fixture, missingRecords: [], wrong: [], forbidden: [], status: [], text: [] };
    const result = await extract(fixture(spec.fixture), spec.custom ? { schema: spec.custom.schema } : {}, { url: spec.url });
    scoreRecords(spec.records, result.records, totals, page);
    if (spec.custom) {
      const custom = result.records.filter((record) => record.group === 'custom');
      scoreRecords(spec.custom.records.map((fields) => ({ group: 'custom', match: 'name', fields })), custom, totals, page);
      // A card without a valid price must not get one.
      for (const [index, fields] of spec.custom.records.entries()) {
        if (!('price' in fields) && custom[index]?.fields.price?.status === 'observed') { totals.accepted++; page.wrong.push(`custom[${index}].price invented`); }
      }
    }
    for (const group of spec.forbidden ?? []) {
      const count = result.records.filter((record) => record.group === group).length;
      totals.forbiddenRecords += count;
      if (count) page.forbidden.push(`${group} ×${count}`);
    }
    for (const check of spec.statuses ?? []) {
      totals.statusChecks++;
      const record = result.records.find((item) => item.group === check.group
        && Object.entries(check.where).every(([key, want]) => same(item.fields[key]?.value, want)));
      if (record?.fields[check.field]?.status === check.status) totals.statusCorrect++;
      else page.status.push(`${check.group}.${check.field}: ${record?.fields[check.field]?.status ?? 'absent'}, want ${check.status}`);
    }
    const text = result.records.filter((record) => record.group === 'article').map((record) => String(record.fields.text?.value ?? '')).join('\n');
    const everything = JSON.stringify(result);
    for (const needle of spec.textIncludes ?? []) { totals.textChecks++; if (text.includes(needle)) totals.textCorrect++; else page.text.push(`missing "${needle}"`); }
    for (const needle of spec.textExcludes ?? []) { totals.textChecks++; if (!text.includes(needle)) totals.textCorrect++; else page.text.push(`article text contains "${needle}"`); }
    for (const needle of spec.absentEverywhere ?? []) { totals.textChecks++; if (!everything.includes(needle)) totals.textCorrect++; else page.text.push(`result contains "${needle}"`); }
    if (spec.rendering) { totals.renderingChecks++; if (result.rendering.assessment === spec.rendering) totals.renderingCorrect++; else page.status.push(`rendering ${result.rendering.assessment}`); }
    const byId = new Map(result.evidence.map((item) => [item.id, item]));
    for (const record of result.records) {
      for (const field of Object.values(record.fields)) {
        if (field.status === 'missing') continue;
        totals.values++;
        if (field.evidenceIds.length && field.evidenceIds.every((id) => {
          const item = byId.get(id);
          return item && item.artifactRef && item.contentHash && item.locator;
        })) totals.valuesWithEvidence++;
      }
    }
    pages.push(page);
  }
  const ratio = (a, b) => (b ? a / b : 1);
  return {
    pages,
    totals,
    metrics: {
      fieldPrecision: ratio(totals.correct, totals.accepted),
      fieldRecall: ratio(totals.correct, totals.expectedFields),
      recordRecall: ratio(totals.matchedRecords, totals.expectedRecords),
      falseRecords: totals.forbiddenRecords,
      statusAccuracy: ratio(totals.statusCorrect, totals.statusChecks),
      textChecks: ratio(totals.textCorrect, totals.textChecks),
      renderingAccuracy: ratio(totals.renderingCorrect, totals.renderingChecks),
      evidenceCoverage: ratio(totals.valuesWithEvidence, totals.values),
    },
  };
}

module.exports = { runBenchmark };
