const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, parsePagination } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// Katalog lengkap /anime/ — 20 kartu per halaman, 195 halaman (per 2026-12).
// Halaman 1: /anime/   Halaman n: /anime/page/n/
async function scrapeCatalog(page = 1, { force = false } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const key = `catalog:${p}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = p <= 1 ? '/anime/' : `/anime/page/${p}/`;
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($);

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    page: p,
    perPage: 20,
    list: normalizeCards($, '.as-anime-grid'),
    totalPages: pg.totalPages,
    currentPage: pg.currentPage,
    hasNextPage: pg.hasNextPage,
    nextPage: pg.nextPage,
    prevPage: pg.prevPage,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeCatalog };
