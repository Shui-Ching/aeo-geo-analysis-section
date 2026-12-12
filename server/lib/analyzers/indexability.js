'use strict';

const { TRACKED_BOTS } = require('./crawler-access');

// 只看會影響「被搜尋與 AI 答案引擎收錄」的名稱;指名其他爬蟲的指示忽略
const RELEVANT_AGENTS = new Set(['robots', 'googlebot', 'bingbot', ...TRACKED_BOTS.map((b) => b.ua.toLowerCase())]);
// X-Robots-Tag 裡本身帶冒號的指令,冒號前面不是爬蟲名稱
const COLON_DIRECTIVES = new Set(['unavailable_after', 'max-snippet', 'max-image-preview', 'max-video-preview']);
const BLOCKING = new Set(['noindex', 'none']);

/**
 * 解析 X-Robots-Tag。「名稱:」之後的指令都屬於該爬蟲,沒有名稱則套用全部。
 * 限制:多個同名標頭會被併成一條逗號字串,併完後分不出指令原本屬於哪一個標頭,
 * 排在指名爬蟲後面的全域 noindex 會被算給那支爬蟲。
 */
function headerSources(header) {
  const agents = new Set();
  let agent = '*';
  for (const token of String(header || '').toLowerCase().split(',')) {
    let directive = token.trim();
    const match = directive.match(/^([a-z0-9_-]+)\s*:\s*(.*)$/);
    if (match && !COLON_DIRECTIVES.has(match[1])) {
      [, agent, directive] = match;
    }
    if (BLOCKING.has(directive) && (agent === '*' || RELEVANT_AGENTS.has(agent))) agents.add(agent);
  }
  return [...agents].map((name) => ({ source: 'header', agent: name, value: header }));
}

function metaSources($) {
  return $('meta[name]')
    .toArray()
    .map((el) => ({
      source: 'meta',
      agent: $(el).attr('name').trim().toLowerCase(),
      value: ($(el).attr('content') || '').trim(),
    }))
    .filter(
      ({ agent, value }) =>
        RELEVANT_AGENTS.has(agent) && value.toLowerCase().split(',').some((d) => BLOCKING.has(d.trim())),
    );
}

/**
 * 檢查頁面是否要求不被收錄。和爬蟲封鎖一樣屬於獨立警示,不併入分數。
 */
function analyzeIndexability($, xRobotsTag) {
  const sources = [...metaSources($), ...headerSources(xRobotsTag)];
  return { noindex: sources.length > 0, sources };
}

module.exports = { analyzeIndexability };
