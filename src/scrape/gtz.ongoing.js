const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, paginate } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// /ongoing-list/ — satu halaman berisi semua anime ongoing (kartu .gacha-card),
// tidak ada pagination di sumbernya. Pagination dilakukan di sisi kita.
async function scrapeOngoing(page = 1, { force = false, perPage = 20 } = {}) {
  const key = 'ongoing:all';
  let all = null;
  let source = null;

  if (!force) {
    const hit = cacheGet(key);
    if (hit) {
      all = hit.value.list;
      source = hit.value.source;
    }
  }

  if (!all) {
    const { html, url } = await fetchHtml('/ongoing-list/');
    const $ = cheerio.load(html);
    all = normalizeCards($, '.gacha-grid');
    if (!all.length) all = normalizeCards($, 'body');
    source = url;
    cacheSet(key, { list: all, source }, SITE.cacheTtlMs, SITE.cacheMax);
  }

  const sliced = paginate(all, page, perPage);
  return {
    source,
    scrapedAt: new Date().toISOString(),
    page: sliced.page,
    perPage: sliced.perPage,
    totalItems: sliced.totalItems,
    totalPages: sliced.totalPages,
    list: sliced.list,
    hasNextPage: sliced.hasNextPage,
    nextPage: sliced.nextPage,
    prevPage: sliced.prevPage,
  };
}

module.exports = { scrapeOngoing };
