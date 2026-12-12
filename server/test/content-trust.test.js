'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');

const { analyzeContentTrust } = require('../lib/analyzers/content-trust');

function check(id, nodes, html = '') {
  const { checks } = analyzeContentTrust(cheerio.load(html), { finalUrl: null, structuredDataNodes: nodes });
  return checks.find((c) => c.id === id);
}
const article = (extra) => ({ '@type': 'Article', ...extra });
const org = { '@type': 'Organization', '@id': '#org', name: '某公司' };

test('作者是組織時警告，直接寫或用 @id 參照都一樣', () => {
  assert.equal(check('author-info', [article({ author: org })]).status, 'warn');
  assert.equal(check('author-info', [article({ author: { '@id': '#org' } }), org]).status, 'warn');
  assert.equal(check('author-info', [article({ author: { '@id': '#org' }, publisher: org })]).status, 'warn');
});

test('作者含 Person 或類型無法判斷時通過', () => {
  const person = { '@type': 'Person', name: '王小明' };
  assert.equal(check('author-info', [article({ author: person })]).status, 'pass');
  assert.equal(check('author-info', [article({ author: [org, person] })]).status, 'pass');
  assert.equal(check('author-info', [article({ author: '王小明' })]).status, 'pass');
  assert.equal(check('author-info', [], '<meta name="author" content="王小明">').status, 'pass');
  assert.equal(check('author-info', []).status, 'na');
});

test('只有更新日期也算有日期', () => {
  assert.equal(check('publish-date', [article({ dateModified: '2026-01-01' })]).status, 'pass');
  assert.equal(check('publish-date', [], '<meta property="article:modified_time" content="2026-01-01">').status, 'pass');
  assert.equal(check('publish-date', []).status, 'na');
});

test('結構化資料的日期在頁面上找不到對應的 time 時警告', () => {
  const result = check('publish-date', [article({ datePublished: '2020-01-01' })], '<time datetime="2026-05-05">x</time>');
  assert.equal(result.status, 'warn');
  assert.match(result.evidence, /2020-01-01.*2026-05-05/);
});

test('日期對得上時通過：任一個 time 相符、格式或時區不同、沒有可比的 time', () => {
  const nodes = [article({ datePublished: '2026-01-01T23:00:00Z' })];
  for (const html of [
    '<time datetime="2025-03-03">舊留言</time><time datetime="2026-01-01">x</time>',
    '<time datetime="2026-01-02T07:00:00+08:00">x</time>',
    '<time datetime="2026-01-02">x</time>',
    '<time datetime="14:00">x</time>',
    '',
  ]) {
    assert.equal(check('publish-date', nodes, html).status, 'pass', html);
  }
});

function canonicalOf(href, finalUrl = 'https://www.example.com/a') {
  const $ = cheerio.load(`<link rel="canonical" href="${href}">`);
  return analyzeContentTrust($, { finalUrl, structuredDataNodes: [] }).checks.find((c) => c.id === 'canonical-url');
}

test('canonical 指向別的網域時警告', () => {
  for (const href of ['https://other.com/a', '//other.com/a', 'https://blog.example.com/a']) {
    const result = canonicalOf(href);
    assert.equal(result.status, 'warn', href);
    assert.match(result.evidence, /不同網域/);
  }
});

test('同網域的 canonical 通過：相對路徑、www 有無、協定不同', () => {
  for (const href of ['/b', 'https://example.com/a', 'http://WWW.EXAMPLE.COM/a']) {
    assert.equal(canonicalOf(href).status, 'pass', href);
  }
});

test('本機檔案沒有網域可比，只看有沒有 canonical', () => {
  assert.equal(canonicalOf('https://other.com/a', null).status, 'pass');
});
