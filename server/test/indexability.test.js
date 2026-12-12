'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');

const { analyzeIndexability } = require('../lib/analyzers/indexability');

const run = (head, header) => analyzeIndexability(cheerio.load(`<head>${head}</head>`), header);

test('沒有任何指示時不觸發', () => {
  assert.deepEqual(run('<meta name="robots" content="index, follow">', null), { noindex: false, sources: [] });
  assert.equal(run('', undefined).noindex, false);
});

test('meta robots 的 noindex 與 none 都算，大小寫不拘', () => {
  assert.equal(run('<meta name="robots" content="noindex, follow">').noindex, true);
  assert.equal(run('<meta name="ROBOTS" content="None">').noindex, true);
});

test('指名爬蟲的 meta 會標出是誰，無關的 meta 名稱忽略', () => {
  const { sources } = run('<meta name="googlebot" content="noindex">');
  assert.deepEqual(sources, [{ source: 'meta', agent: 'googlebot', value: 'noindex' }]);
  assert.equal(run('<meta name="description" content="noindex">').noindex, false);
});

test('X-Robots-Tag：全域與指名爬蟲', () => {
  assert.deepEqual(run('', 'noindex').sources, [{ source: 'header', agent: '*', value: 'noindex' }]);
  assert.deepEqual(run('', 'googlebot: nofollow, noindex').sources, [
    { source: 'header', agent: 'googlebot', value: 'googlebot: nofollow, noindex' },
  ]);
});

test('X-Robots-Tag：不追蹤的爬蟲不觸發，帶冒號的指令不當成爬蟲名', () => {
  assert.equal(run('', 'otherbot: noindex').noindex, false);
  assert.equal(run('', 'max-snippet: -1, max-image-preview: large').noindex, false);
  assert.equal(run('', 'unavailable_after: Wed, 25 Jun 2030 15:00:00 GMT, noindex').noindex, true);
});
