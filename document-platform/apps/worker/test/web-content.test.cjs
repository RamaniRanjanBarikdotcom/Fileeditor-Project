const assert = require('node:assert/strict');
const test = require('node:test');
const { localizeWebImages, withPageBase } = require('../dist/adapters/web-content');

test('webpage DOCX assets use bounded HTTP and discard blocked image URLs', async (t) => {
  const blocked = t.mock.fn();
  const html = await localizeWebImages(
    '<img alt="protected" src="http://127.0.0.1/asset" srcset="http://127.0.0.1/other 2x"><img src="data:image/png;base64,AA==">',
    'https://fixture.example/document', 1024, undefined, blocked,
  );
  assert.doesNotMatch(html, /127\.0\.0\.1|srcset/);
  assert.match(html, /alt="protected"/);
  assert.match(html, /data:image\/png;base64,AA==/);
  assert.equal(blocked.mock.callCount(), 1);
});

test('captured PDF pages resolve relative resource URLs against the final page URL', () => {
  const html = withPageBase('<head><base href="https://wrong.example"></head><p>Content</p>', 'https://fixture.example/page?a=1&b=2');
  assert.match(html, /<base href="https:\/\/fixture.example\/page\?a=1&amp;b=2">/);
  assert.doesNotMatch(html, /wrong.example/);
});
