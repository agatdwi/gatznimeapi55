const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, parsePagination, cleanText } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');
const { badRequest } = require('./gtz.archive');

// AZ Lists: /az-lists/?show=A dan /az-lists/page/<n>/?show=A
// 10 kartu seri per halaman, .pagination punya nomor halaman sampai terakhir.
async function scrapeAzLists({ show = null, page = 1, force = false } = {}) {
  const p = Math.max(1, Number(page) || 1);
  let showRaw = show == null ? '' : String(show).trim().toUpperCase();
  if (showRaw && !['.', '0-9'].includes(showRaw) && !/^[A-Z]$/.test(showRaw)) {
    throw badRequest('show harus salah satu dari: ., 0-9, A-Z');
  }
  const key = `azlists:${showRaw || 'all'}:${p}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const qs = showRaw ? `?show=${encodeURIComponent(showRaw)}` : '';
  const path = p <= 1 ? `/az-lists/${qs}` : `/az-lists/page/${p}/${qs}`;
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($, p);
  const list = normalizeCards($, '.listupd');

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    show: showRaw || 'ALL',
    available: ['0-9', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '.'],
    page: p,
    perPage: list.length || 10,
    list,
    totalPages: pg.totalPages,
    currentPage: pg.currentPage || p,
    hasNextPage: pg.hasNextPage,
    nextPage: pg.nextPage,
    prevPage: p > 1 ? pg.prevPage || p - 1 : null,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeAzLists };
