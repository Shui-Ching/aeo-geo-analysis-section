'use strict';

const { getTypes, ORGANIZATION_TYPES } = require('./structured-data');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;
const DAY_MS = 24 * 60 * 60 * 1000;

// @id 參照的目標可能寫在任何一層。用陣列當堆疊,巢狀很深也不會 stack overflow
function indexById(nodes) {
  const byId = new Map();
  const stack = [...nodes];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    // 只有 @id 的物件是參照本身,不能蓋掉帶內容的定義
    if (node['@id'] && node['@type']) byId.set(node['@id'], node);
    for (const child of Object.values(node)) stack.push(child);
  }
  return byId;
}

// 作者有寫,而且每一個都確定是組織。字串或查不到類型的不算,寧可不判
function isOrganizationOnly(nodes) {
  const byId = indexById(nodes);
  const authors = nodes.flatMap((n) => [n?.author ?? []].flat());
  return (
    authors.length > 0 &&
    authors.every((author) => {
      const target = byId.get(author?.['@id']) || author;
      const types = target && typeof target === 'object' ? getTypes(target) : [];
      return types.length > 0 && types.every((t) => ORGANIZATION_TYPES.includes(t));
    })
  );
}

// 同一天,或帶時間的寫法因時區不同而差不到一天,都視為同一個日期
function sameDate(a, b) {
  if (a.slice(0, 10) === b.slice(0, 10)) return true;
  return (a.includes('T') || b.includes('T')) && Math.abs(Date.parse(a) - Date.parse(b)) < DAY_MS;
}

function analyzeContentTrust($, { finalUrl, structuredDataNodes }) {
  const checks = [];

  const canonical = $('link[rel="canonical"]').attr('href')?.trim() || '';
  // 本機檔案沒有 finalUrl,兩邊網域都取不到,只能看有沒有寫
  const pageHost = siteHost(finalUrl);
  const canonicalHost = canonical && siteHost(resolveUrl(canonical, finalUrl));
  const crossDomain = Boolean(pageHost && canonicalHost && pageHost !== canonicalHost);
  let canonicalEvidence = canonical || '未找到 <link rel="canonical">';
  if (crossDomain) {
    canonicalEvidence = `${canonical}(與本頁 ${pageHost} 不同網域,引用權重會歸給該網址;轉載文章等刻意設定可忽略)`;
  }
  checks.push({
    id: 'canonical-url',
    label: 'Canonical URL',
    status: canonical && !crossDomain ? 'pass' : 'warn',
    evidence: canonicalEvidence,
    why: '避免同一內容的多個網址版本被視為重複來源,分散被引用的權重。',
  });

  const authorMeta = $('meta[name="author"]').attr('content')?.trim();
  const authorSchema = (structuredDataNodes || []).some((n) => n.author);
  const authorByline = $('[rel="author"], .author, [class*="byline" i]').first().text().trim();
  const hasAuthor = Boolean(authorMeta || authorSchema || authorByline);
  const organizationAuthor = isOrganizationOnly(structuredDataNodes || []);
  let authorStatus = hasAuthor ? 'pass' : 'na';
  let authorEvidence = hasAuthor
    ? `找到: ${authorMeta ? 'meta[name=author]' : ''}${authorSchema ? ' JSON-LD author' : ''}${authorByline ? ' 頁面 byline 文字' : ''}`.trim()
    : '未偵測到作者資訊(meta / JSON-LD / byline 皆無)';
  if (organizationAuthor) {
    authorStatus = 'warn';
    authorEvidence = 'JSON-LD 的 author 是組織,建議改用 Person 標示實際作者';
  }
  checks.push({
    id: 'author-info',
    label: '作者資訊',
    status: authorStatus,
    evidence: authorEvidence,
    why: 'E-E-A-T(專業性/可信度)訊號之一,對評論、新聞、教學類內容較重要;純產品/工具頁通常不適用,故標記為不適用而非扣分。',
  });

  const schemaDates = (structuredDataNodes || [])
    .flatMap((n) => [n?.datePublished, n?.dateModified])
    .filter(Boolean)
    .map(String);
  const timeDates = $('time[datetime]')
    .toArray()
    .map((el) => $(el).attr('datetime').trim());
  const publishedTime =
    $('meta[property="article:published_time"]').attr('content') ||
    $('meta[property="article:modified_time"]').attr('content') ||
    timeDates[0] ||
    schemaDates[0];

  // 頁面常有留言、相關文章等其他 <time>,所以只要任一個對得上就算一致
  const comparableSchema = schemaDates.filter((d) => ISO_DATE.test(d));
  const comparableTimes = timeDates.filter((d) => ISO_DATE.test(d));
  const dateMismatch =
    comparableSchema.length > 0 &&
    comparableTimes.length > 0 &&
    !comparableSchema.some((a) => comparableTimes.some((b) => sameDate(a, b)));

  let dateStatus = publishedTime ? 'pass' : 'na';
  let dateEvidence = publishedTime ? String(publishedTime) : '未偵測到發布或更新日期';
  if (dateMismatch) {
    dateStatus = 'warn';
    dateEvidence = `JSON-LD 的日期(${comparableSchema[0]})與頁面 <time> 的日期(${comparableTimes[0]})不一致`;
  }
  checks.push({
    id: 'publish-date',
    label: '發布/更新日期',
    status: dateStatus,
    evidence: dateEvidence,
    why: '時效性內容(新聞、教學、價格)若標明日期,AI 引擎較敢直接引用;靜態頁面(如關於我們)通常不適用。',
  });

  const images = $('img').toArray();
  const imagesWithAlt = images.filter((el) => {
    const alt = $(el).attr('alt');
    return alt !== undefined && alt.trim() !== '';
  });
  const altRatio = images.length === 0 ? null : imagesWithAlt.length / images.length;
  checks.push({
    id: 'image-alt-coverage',
    label: '圖片 Alt Text 覆蓋率',
    status: images.length === 0 ? 'na' : altRatio >= 0.8 ? 'pass' : altRatio >= 0.4 ? 'warn' : 'fail',
    evidence: images.length === 0 ? '頁面沒有 <img>' : `${imagesWithAlt.length}/${images.length} 張圖片有 alt 文字(${Math.round(altRatio * 100)}%)`,
    why: '圖片的文字描述是 AI 引擎理解非文字內容的主要方式。',
  });

  const bodyLinks = $('body a[href]').toArray();
  const currentHost = safeHostname(finalUrl);
  const externalLinks = bodyLinks.filter((el) => {
    const href = $(el).attr('href');
    const host = safeHostname(resolveUrl(href, finalUrl));
    return host && host !== currentHost;
  });
  checks.push({
    id: 'external-citations',
    label: '外部引用連結',
    status: externalLinks.length > 0 ? 'pass' : 'na',
    evidence: `偵測到 ${externalLinks.length} 個外部連結`,
    why: '引用外部權威來源是內容可信度訊號之一;純著陸頁/產品頁通常不適用,故標記為不適用而非扣分。',
  });

  return { checks };
}

// 有沒有 www 視為同一個網站
function siteHost(url) {
  return safeHostname(url)?.replace(/^www\./, '') || null;
}

function safeHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function resolveUrl(href, base) {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

module.exports = { analyzeContentTrust };
