'use strict';

const MIN_TEXT_LENGTH_FOR_NON_SPA = 200;

const HIDDEN_TAGS = new Set(['script', 'style', 'noscript']);

// 常見前端框架掛載點。內容由 JS 產生時,原始 HTML 裡的掛載點是空的或只有載入中字樣
const MOUNT_SELECTOR = '#root, #app, #__next, #__nuxt, app-root';
const MAX_MOUNT_TEXT_LENGTH = 50;

// 走訪一次節點樹收集文字。不用 clone().find().remove():cheerio 的 .find() 在子節點
// 很多的元素上是平方時間,數 MB 的頁面會同步卡住整個伺服器數十秒。
// 用陣列當堆疊而不是遞迴,巢狀很深的頁面才不會 stack overflow。
function getVisibleText(roots) {
  const parts = [];
  // 堆疊從尾端取出,先反轉才能維持文件順序
  const stack = [...roots].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.type === 'text') {
      parts.push(node.data);
    } else if (node.children && !HIDDEN_TAGS.has(node.name)) {
      // 反向推入,取出時才是文件順序
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function headingLevel(tagName) {
  return Number(tagName.slice(1));
}

/**
 * 分析語意化 HTML 結構。這裡刻意只看伺服器回傳的原始 HTML(不執行 JS),
 * 因為主流 AI 爬蟲(GPTBot、ClaudeBot 等)本身也不執行 JS —— 這正是
 * 「JS 渲染依賴度」檢查要抓的問題:原始 HTML 裡有沒有實質內容。
 */
function analyzeSemanticHtml($) {
  const checks = [];
  const bodyText = getVisibleText($('body').toArray());
  const scriptCount = $('script').filter((_, el) => {
    const type = $(el).attr('type');
    return !type || type === 'text/javascript' || type === 'module';
  }).length;

  // 打包後的單頁應用常常只有一支 script,所以不能只看數量,還要看掛載點是不是空的
  const thinText = bodyText.length < MIN_TEXT_LENGTH_FOR_NON_SPA;
  const hasEmptyMount = $(MOUNT_SELECTOR)
    .toArray()
    .some((el) => getVisibleText([el]).length < MAX_MOUNT_TEXT_LENGTH);
  let jsStatus = 'pass';
  if (thinText && scriptCount > 0) {
    jsStatus = scriptCount >= 3 || hasEmptyMount ? 'fail' : 'warn';
  }
  checks.push({
    id: 'js-rendering-dependency',
    label: '原始 HTML 內容完整度(非 JS 渲染依賴)',
    status: jsStatus,
    evidence: `原始 HTML 可見文字約 ${bodyText.length} 字,偵測到 ${scriptCount} 個 script 標籤`,
    why: 'GPTBot、ClaudeBot 等主流 AI 爬蟲不執行 JavaScript,若內容仰賴前端渲染,爬蟲抓到的會是近乎空白的頁面。',
  });

  const h1s = $('h1');
  checks.push({
    id: 'h1-uniqueness',
    label: 'H1 標題唯一性',
    status: h1s.length === 1 ? 'pass' : h1s.length === 0 ? 'fail' : 'warn',
    evidence: `頁面中偵測到 ${h1s.length} 個 <h1>`,
    why: '單一明確的 H1 是 AI 引擎判斷頁面主題的第一個訊號,多個或缺少都會造成主題模糊。',
  });

  const headings = $('h1, h2, h3, h4, h5, h6')
    .toArray()
    .map((el) => headingLevel(el.tagName.toLowerCase()));
  let skipped = false;
  for (let i = 1; i < headings.length; i++) {
    if (headings[i] - headings[i - 1] > 1) skipped = true;
  }
  checks.push({
    id: 'heading-hierarchy',
    label: '標題階層是否跳級',
    status: headings.length === 0 ? 'na' : skipped ? 'warn' : 'pass',
    evidence: headings.length === 0 ? '頁面沒有任何標題標籤' : `標題序列: ${headings.map((h) => `H${h}`).join(' > ')}`,
    why: '跳級的標題結構(如 H2 直接跳 H4)會讓內容的層級關係難以被自動解析。',
  });

  const title = $('title').first().text().trim();
  const titleLen = title.length;
  checks.push({
    id: 'title-tag',
    label: 'Title 標籤',
    status: !title ? 'fail' : titleLen >= 10 && titleLen <= 60 ? 'pass' : 'warn',
    evidence: title ? `「${title}」(${titleLen} 字)` : '未找到 <title>',
    why: '通常是 AI 引擎顯示引用來源時的標準顯示文字,過短或過長都會被截斷或缺乏資訊量。',
  });

  const metaDesc = $('meta[name="description"]').attr('content')?.trim() || '';
  checks.push({
    id: 'meta-description',
    label: 'Meta Description',
    status: !metaDesc ? 'fail' : metaDesc.length >= 50 && metaDesc.length <= 160 ? 'pass' : 'warn',
    evidence: metaDesc ? `${metaDesc.length} 字` : '未找到 meta description',
    why: '許多 AI 摘要在缺乏更好素材時會退而使用 meta description 作為頁面摘要來源。',
  });

  const listCount = $('ul, ol').length;
  const tableCount = $('table').length;
  checks.push({
    id: 'structured-content-blocks',
    label: '結構化內容區塊(清單/表格)',
    status: listCount + tableCount > 0 ? 'pass' : 'warn',
    evidence: `偵測到 ${listCount} 個清單、${tableCount} 個表格`,
    why: '條列與表格是最容易被 AI 引擎精準抽取、逐項引用的內容形式,純長篇段落較難被精確摘要。',
  });

  return { checks, bodyTextLength: bodyText.length };
}

module.exports = { analyzeSemanticHtml };
