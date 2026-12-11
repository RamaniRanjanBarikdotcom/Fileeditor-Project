const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const { uploadLimit } = require('@docconv/shared-types');
const { parseTierUpload } = require('../dist/products/docs/files/tier-upload.interceptor');

test('anonymous 30 MiB multipart upload is rejected while streaming', async (t) => {
  const limit = uploadLimit(null, {});
  const server = http.createServer(async (request, response) => {
    try {
      await parseTierUpload(request, response, limit);
      response.writeHead(200).end();
    } catch (error) {
      response.writeHead(error.getStatus(), { 'content-type': 'application/json' });
      response.end(JSON.stringify(error.getResponse()));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const form = new FormData();
  form.append('file', new Blob([Buffer.alloc(30 * 1024 * 1024)]), 'large.pdf');
  const response = await fetch(`http://127.0.0.1:${server.address().port}/`, { method: 'POST', body: form });
  assert.equal(response.status, 413);
  assert.equal((await response.json()).code, 'FILE_TOO_LARGE');
});
