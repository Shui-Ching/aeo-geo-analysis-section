'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// 換掉抓取層，只驗證路由有把回應標頭交給分析器
const fetchPage = require('../lib/fetch-page');
fetchPage.fetchHtml = async (url) => ({
  finalUrl: url,
  status: 200,
  charset: 'utf-8',
  html: '<h1>t</h1>',
  redirectChain: [],
  xRobotsTag: 'noindex',
});
fetchPage.fetchTextFileBestEffort = async () => ({ exists: false, content: null });
const app = require('../index');

async function post(t, path, contentType, body) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, Connection: 'close' },
    body,
  });
  return res.json();
}

test('網址掃描回報 X-Robots-Tag 的 noindex', async (t) => {
  const body = await post(t, '/api/analyze', 'application/json', JSON.stringify({ url: 'https://a.example/' }));
  assert.equal(body.indexability.noindex, true);
  assert.equal(body.indexability.sources[0].source, 'header');
});

test('檔案掃描回報 meta 的 noindex', async (t) => {
  const body = await post(t, '/api/analyze-file', 'application/octet-stream', '<meta name="robots" content="noindex">');
  assert.equal(body.indexability.noindex, true);
});
