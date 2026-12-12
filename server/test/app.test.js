'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

/**
 * 載入真正的 index.js(中介層順序與正式環境相同)。
 * 每個測試清掉快取重新載入,速率限制的計數才不會跨測試累加。
 */
async function startApp(t) {
  delete require.cache[require.resolve('../index')];
  const app = require('../index');
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  t.mock.method(console, 'warn', () => {});
  return server.address().port;
}

/** 用 node:http 而不是全域 fetch,理由見 error-exposure.test.js */
function post(port, path, body, contentType) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf-8');
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

const postFile = (port, buffer) => post(port, '/api/analyze-file', buffer, 'application/octet-stream');

test('速率限制在解析請求內容之前：超額後不再解析', async (t) => {
  const port = await startApp(t);
  for (let i = 0; i < 10; i++) await postFile(port, Buffer.from('<p>x</p>'));

  // 壞掉的 JSON 若先被解析會回 400,先被限流才會回 429
  const { status } = await post(port, '/api/analyze', '{bad', 'application/json');
  assert.equal(status, 429);
});
