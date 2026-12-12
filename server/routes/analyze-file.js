'use strict';

const express = require('express');
const cheerio = require('cheerio');

const { analyzeStructuredData } = require('../lib/analyzers/structured-data');
const { analyzeSemanticHtml } = require('../lib/analyzers/semantic-html');
const { analyzeContentTrust } = require('../lib/analyzers/content-trust');
const { analyzeIndexability } = require('../lib/analyzers/indexability');
const { buildScoreSummary } = require('../lib/scoring');
const { decodeHtmlBuffer } = require('../lib/charset');

const router = express.Router();

// 與 lib/fetch-page.js 的 MAX_HTML_BYTES 同值。本機掃描不經過那支檔案的抓取流程,
// 所以在這裡重新宣告一份,而不是改動該檔案的 exports。
const MAX_HTML_BYTES = 5 * 1024 * 1024;

// 直接收檔案原始位元組:編碼判斷與網址掃描共用 decodeHtmlBuffer(Big5 才不會亂碼),
// 大小上限也就等於檔案大小,不會因為 JSON 跳脫字元而膨脹。
const readFileBody = express.raw({ type: 'application/octet-stream', limit: MAX_HTML_BYTES });

router.post('/analyze-file', readFileBody, (req, res, next) => {
  const html = Buffer.isBuffer(req.body) ? decodeHtmlBuffer(req.body, null).html : '';
  if (!html.trim()) {
    return res.status(400).json({ error: '請提供要分析的 HTML 內容' });
  }

  // 本機掃描不做任何外部連線(不抓 robots.txt、llms.txt),所以省略 analyzeCrawlerAccess,
  // 也不需要像 routes/analyze.js 那樣把抓取失敗與分析失敗分兩段 try/catch。
  try {
    const $ = cheerio.load(html);

    const structuredData = analyzeStructuredData($);
    const semanticHtml = analyzeSemanticHtml($);
    const contentTrust = analyzeContentTrust($, {
      finalUrl: null,
      structuredDataNodes: structuredData.nodes,
    });

    // 本機檔案沒有真實網域,「外部引用連結」這項判斷本來就無法成立——
    // lib/analyzers/content-trust.js 用 finalUrl 的 hostname 當作「自己網域」的比對基準,
    // 傳 null 會讓每一個絕對網址都被判定為外部連結(包含實際上屬於同網域的連結),
    // 那是誤導而不是不準確。這裡直接把這一項改標成不適用,比讓判斷退化更誠實。
    const externalCitationsCheck = contentTrust.checks.find((check) => check.id === 'external-citations');
    if (externalCitationsCheck) {
      externalCitationsCheck.status = 'na';
      externalCitationsCheck.evidence = '本機檔案沒有網域資訊,無法判斷連結是否為外部來源';
    }

    const scoreSummary = buildScoreSummary({ structuredData, semanticHtml, contentTrust });

    res.json({
      source: 'file',
      indexability: analyzeIndexability($),
      overallScore: scoreSummary.overallScore,
      categories: scoreSummary.categories,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
