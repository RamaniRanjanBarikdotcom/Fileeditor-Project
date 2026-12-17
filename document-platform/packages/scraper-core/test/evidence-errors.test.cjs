const assert = require('node:assert/strict');
const test = require('node:test');
const {
  ScraperError, LEGACY_ERROR_CODES, SCRAPER_ERROR_CODES, evidenceId, evidenceIntegrityProblems, fieldWithEvidence, fromLegacyCode,
  isRetryable, redactUrl, toScraperError,
} = require('../dist');

const evidence = (recordId, field, status = 'observed') => ({ id: evidenceId(recordId, field), recordId, field, status,
  engineId: 'plan-k-crawler', engineVersion: '1.0.0', method: 'html-css', locator: 'title', artifactRef: null });

test('evidence is tied to its record and field, and missing values stay missing', () => {
  const title = evidence('page:a', 'title');
  const missing = evidence('page:b', 'title', 'missing');
  const records = [
    { id: 'page:a', fields: { title: fieldWithEvidence('Home', title) } },
    { id: 'page:b', fields: { title: fieldWithEvidence('', missing) } },
  ];
  assert.deepEqual(records[1].fields.title, { value: null, status: 'missing', evidenceIds: ['page:b#title'] });
  assert.equal(records[0].fields.title.status, 'observed', 'nothing is promoted to verified');
  assert.deepEqual(evidenceIntegrityProblems(records, [title, missing]), []);
  assert.match(evidenceIntegrityProblems([{ id: 'page:a', fields: { title: { value: 'x', status: 'observed', evidenceIds: ['page:b#title'] } } }], [missing])[0], /belongs to page:b\.title/);
  assert.match(evidenceIntegrityProblems([{ id: 'page:a', fields: { title: { value: 'x', status: 'observed', evidenceIds: ['nope'] } } }], [])[0], /unknown evidence/);
  assert.match(evidenceIntegrityProblems([{ id: 'page:a', fields: { title: { value: 'x', status: 'verified', evidenceIds: [title.id] } } }], [title])[0], /disagrees/);
  assert.match(evidenceIntegrityProblems([{ id: 'page:a', fields: { title: { value: 'x', status: 'observed', evidenceIds: [] } } }], [])[0], /without evidence/);
  assert.deepEqual(evidenceIntegrityProblems([], [title, title]), ['duplicate evidence ids']);
});

test('errors carry fixed safe messages, retryability and correlation ids', () => {
  for (const code of SCRAPER_ERROR_CODES) {
    const error = new ScraperError(code);
    assert.equal(typeof error.message, 'string');
    assert.ok(error.message.length > 0 && error.message.length <= 300);
    const json = error.toJSON('corr-9');
    assert.equal(json.correlationId, 'corr-9');
    assert.equal(json.stack, undefined);
  }
  for (const code of ['POLICY_RESTRICTED', 'ROBOTS_RESTRICTED', 'CHALLENGE_DETECTED', 'AUTHORIZATION_REQUIRED', 'UNSAFE_NETWORK_DESTINATION',
    'INVALID_REQUEST', 'CANCELLED', 'RESOURCE_LIMIT_EXCEEDED']) {
    assert.equal(isRetryable(code), false, `${code} must not trigger retries or fallback`);
  }
  for (const code of ['RATE_LIMITED', 'REQUEST_TIMEOUT', 'INTERNAL_ERROR']) assert.equal(isRetryable(code), true, code);
  const internal = toScraperError(new Error('connect ECONNREFUSED postgres://scraper_app:secret@db:5432'));
  assert.equal(internal.code, 'INTERNAL_ERROR');
  assert.doesNotMatch(JSON.stringify(internal.toJSON()), /secret|postgres|ECONNREFUSED/);
});

test('every PLAN K error code maps to a category and keeps its legacy value', () => {
  const planK = ['ROBOTS_UNAVAILABLE', 'ROBOTS_DENIED', 'BOT_CHALLENGE', 'SITE_ACCESS_DENIED', 'BANDWIDTH_BUDGET_UNAVAILABLE',
    'BANDWIDTH_BUDGET_REACHED', 'EGRESS_UNAVAILABLE', 'CRAWL_TIMEOUT', 'CRAWL_FAILED'];
  for (const code of planK) assert.ok(LEGACY_ERROR_CODES[code], code);
  assert.equal(fromLegacyCode('BOT_CHALLENGE').code, 'CHALLENGE_DETECTED');
  assert.equal(fromLegacyCode('ROBOTS_DENIED').code, 'ROBOTS_RESTRICTED');
  assert.equal(fromLegacyCode('UNSAFE_DESTINATION').code, 'UNSAFE_NETWORK_DESTINATION');
  assert.equal(fromLegacyCode('ROBOTS_DENIED').toJSON().legacyCode, 'ROBOTS_DENIED');
  assert.equal(fromLegacyCode('SOMETHING_NEW').code, 'EXTRACTION_FAILED');
});

test('diagnostic URLs drop credentials, fragments and secret query values', () => {
  assert.equal(redactUrl('https://user:pw@shop.example/p?id=7&token=abc&X-Amz-Signature=zzz&sig=1#frag'),
    'https://shop.example/p?id=7&token=REDACTED&X-Amz-Signature=REDACTED&sig=REDACTED');
  assert.equal(redactUrl('https://a.example/?api_key=1&session_id=2&code=3&page=4'), 'https://a.example/?api_key=REDACTED&session_id=REDACTED&code=REDACTED&page=4');
  assert.equal(redactUrl('not a url with password=x'), '[invalid-url]');
  // Signed storage and CDN URLs, OAuth flows, cookies passed as parameters, and personal contact data.
  const signed = new URL(redactUrl('https://bucket.example/o?X-Amz-Algorithm=AWS4&X-Amz-Credential=AK%2F1&X-Amz-Security-Token=t&X-Amz-Signature=s'
    + '&Expires=1&Policy=p&Key-Pair-Id=k&Signature=s2&sv=2024&sig=az&GoogleAccessId=g&x-goog-signature=gs'));
  for (const name of ['X-Amz-Algorithm', 'X-Amz-Credential', 'X-Amz-Security-Token', 'X-Amz-Signature', 'Policy', 'Key-Pair-Id', 'Signature', 'sig', 'x-goog-signature']) {
    assert.equal(signed.searchParams.get(name), 'REDACTED', name);
  }
  assert.equal(signed.searchParams.get('Expires'), '1');
  const oauth = new URL(redactUrl('https://a.example/cb?code=c&state=s&access_token=a&id_token=i&refresh_token=r&client_secret=x&PHPSESSID=p&JSESSIONID=j&cookie=k'));
  for (const [name, value] of oauth.searchParams) assert.equal(value, 'REDACTED', name);
  const personal = new URL(redactUrl('https://a.example/?email=a%40b.example&e-mail=c&phone=1&tel=2&q=shoes'));
  assert.deepEqual([...personal.searchParams.values()], ['REDACTED', 'REDACTED', 'REDACTED', 'REDACTED', 'shoes']);
  const credentials = redactUrl('https://admin:hunter2@a.example:8443/p');
  assert.equal(credentials, 'https://a.example:8443/p');
  assert.ok(!credentials.includes('hunter2'));
});
