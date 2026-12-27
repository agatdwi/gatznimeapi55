const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, parsePagination } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// Nilai filter yang benar-benar ada di form filter /anime/ (theme animestream).
const ARCHIVE_FILTERS = {
  status: ['ongoing', 'completed', 'upcoming', 'hiatus'],
  type: ['tv', 'ova', 'movie', 'live action', 'special', 'bd', 'ona', 'music'],
  sub: ['sub', 'dub', 'raw'],
  order: ['title', 'titlereverse', 'update', 'latest', 'popular', 'rating'],
};

function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

function validateFilter(name, value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (!v) return null;
  if (!ARCHIVE_FILTERS[name] || !ARCHIVE_FILTERS[name].includes(v)) {
    throw badRequest(`${name} harus salah satu dari: ${(ARCHIVE_FILTERS[name] || []).join(', ')}`);
  }
  return v;
}

function normalizeGenreList(genre) {
  if (!genre) return [];
  const arr = Array.isArray(genre) ? genre : String(genre).split(',');
  return [...new Set(arr.map((s) => String(s).trim().toLowerCase()).filter(Boolean))].slice(0, 10);
}

// Archive seri di theme animestream:
//   /anime/                          katalog penuh
//   /anime/?page=2                  halaman berikutnya (BUKAN /anime/page/2/)
//   /anime/?status=ongoing|completed|upcoming|hiatus
//   /anime/?type=tv|ova|movie|special|bd|ona|music|live action
//   /anime/?sub=sub|dub|raw
//   /anime/?order=popular|rating|update|latest|title|titlereverse
//   /anime/?genre%5B%5D=action      filter genre (bisa lebih dari satu)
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

async function fetchArchive({
  page = 1,
  status = null,
  order = null,
  genres = [],
  type = null,
  sub = null,
  force = false,
  cacheKey = null,
} = {}) {
  const p = Math.max(1, Number(page) || 1);
  const filters = {
    status: validateFilter('status', status),
    type: validateFilter('type', type),
    sub: validateFilter('sub', sub),
    order: validateFilter('order', order),
    genres: normalizeGenreList(genres),
  };
  const filterTag = [
    filters.status || '',
    filters.type || '',
    filters.sub || '',
    filters.order || '',
    filters.genres.join('+'),
  ].join('|');
  const key = `archive:${cacheKey || 'all'}:${filterTag}:${p}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = buildArchivePath({ page: p, ...filters });
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($, p);

  const list = normalizeCards($, '.listupd');
  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    filters,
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

module.exports = {
  fetchArchive,
  buildArchivePath,
  ARCHIVE_FILTERS,
  validateFilter,
  normalizeGenreList,
  badRequest,
};
