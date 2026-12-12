'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');

const { analyzeSemanticHtml } = require('../lib/analyzers/semantic-html');

test('可見文字不含 script、style、noscript 與註解，且不改動原本的文件', () => {
  const $ = cheerio.load(
    '<body> 甲<div>乙<script>var x = 1;</script><style>p{}</style><noscript>丙</noscript><!-- 丁 --><b>戊</b></div></body>',
  );
  assert.equal(analyzeSemanticHtml($).bodyTextLength, '甲乙戊'.length);
  assert.equal($('script').length, 1, '其他分析器還要讀同一份文件');
});

test('大量節點的頁面不會拖住 event loop', () => {
  const $ = cheerio.load('<p>x</p>\n'.repeat(130_000));
  const start = performance.now();
  analyzeSemanticHtml($);
  // 線性作法遠低於 1 秒；平方作法在同樣輸入下超過 10 秒。門檻放寬以容忍慢機器
  assert.ok(performance.now() - start < 3000);
});

const jsStatus = (body) =>
  analyzeSemanticHtml(cheerio.load(`<body>${body}</body>`)).checks.find((c) => c.id === 'js-rendering-dependency').status;

test('空的掛載容器加一支 script 判定為依賴 JS 渲染', () => {
  for (const mount of ['<div id="root"></div>', '<div id="app">Loading...</div>', '<div id="__next"></div>', '<app-root></app-root>']) {
    assert.equal(jsStatus(`${mount}<script type="module" src="a.js"></script>`), 'fail', mount);
  }
});

test('文字很少且有 script 但看不出框架時只警告', () => {
  assert.equal(jsStatus('<h1>即將推出</h1><script src="a.js"></script>'), 'warn');
});

test('沒有 script，或內容充足時通過', () => {
  assert.equal(jsStatus('<h1>即將推出</h1>'), 'pass');
  assert.equal(jsStatus(`<div id="root">${'內容'.repeat(150)}</div><script src="a.js"></script>`), 'pass');
});
