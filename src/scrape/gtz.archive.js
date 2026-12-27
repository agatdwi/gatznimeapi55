const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, parsePagination } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// Archive seri di theme animestream:
//   /anime/                          katalog penuh
//   /anime/?page=2                  halaman berikutnya (BUKAN /anime/page/2/)
//   /anime/?status=ongoing|completed|upcoming|hiatus
//   /anime/?order=popular            urut populer (bisa dikombinasi genre[])
//   /anime/?genre%5B%5D=action      filter genre
//   /anime/?type=tv|movie|... &sub=sub|dub|raw
// 30 kartu seri per halaman, navigasi lewat .hpage a.r / a.l.
function buildArchivePath({ page = 1, status = null, order = null, genres = [], type = null, sub = null } = {}) {
  const params = new URLSearchParams();
  for (const g of genres) if (g) params.append('genre[]', g);
  if (status) params.set('status', status);
  if (type) params.set('type', type);
  if (sub) params.set('sub', sub);
  if (order) params.set('order', order);
  const p = Math.max(1, Number(page) || 1);
  if (p > 1) params.set('page', p);
  const qs = params.toString();
  return qs ? `/anime/?${qs}` : '/anime/';
}

async function fetchArchive({ page = 1, status = null, order = null, genres = [], type = null, sub = null, force = false, cacheKey = null } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const key = `archive:${cacheKey || 'all'}:${p}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = buildArchivePath({ page: p, status, order, genres, type, sub });
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($, p);

  const list = normalizeCards($, '.listupd');
  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    page: p,
    perPage: list.length || SITE.catalogPerPage,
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

module.exports = { fetchArchive, buildArchivePath };
