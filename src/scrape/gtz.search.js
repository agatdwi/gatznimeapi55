const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, parsePagination } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// Search di theme animestream:
//   /?s=<kata>               halaman server 1
//   /page/<n>/?s=<kata>     halaman server n
// Situs menampilkan 10 hasil per halaman server dengan .pagination.
// API ini tetap menyediakan page & per_page (default 20) di sisi kita: potongan
// yang diminta diambil dari halaman server yang diperlukan lalu disusun ulang.
async function fetchSearchPage(query, n, force = false) {
  const key = `search:page:${query.toLowerCase()}:${n}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return hit.value;
  }
  const path = n <= 1 ? `/?s=${encodeURIComponent(query)}` : `/page/${n}/?s=${encodeURIComponent(query)}`;
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($, n);
  const value = {
    source: url,
    items: normalizeCards($, '.listupd'),
    totalPages: pg.totalPages || null,
    hasNextPage: pg.hasNextPage,
  };
  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return value;
}

async function scrapeSearch(query, page = 1, { force = false, perPage = 20 } = {}) {
  const q = String(query || '').trim();
  const p = Math.max(1, Math.floor(Number(page)) || 1);
  const pp = Math.min(100, Math.max(1, Math.floor(Number(perPage)) || 20));

  const first = await fetchSearchPage(q, 1, force);
  const serverPerPage = first.items.length || SITE.searchPerPage;
  const serverTotalPages = first.totalPages || 1;

  // Hitung total hasil: halaman terakhir diambil sekali untuk tahu jumlah
  // item terakhir (10 per halaman sebelumnya).
  let totalItems = first.items.length;
  if (serverTotalPages > 1) {
    const last = await fetchSearchPage(q, serverTotalPages, false);
    totalItems = (serverTotalPages - 1) * serverPerPage + last.items.length;
  }

  const start = (p - 1) * pp;
  const end = start + pp;
  const items = [];
  if (start < totalItems) {
    const fromServer = Math.floor(start / serverPerPage) + 1;
    const toServer = Math.min(serverTotalPages, Math.ceil(end / serverPerPage));
    for (let n = fromServer; n <= toServer; n++) {
      const pageData = n === 1 ? first : await fetchSearchPage(q, n, false);
      items.push(...pageData.items);
    }
  }
  const offset = fromServerOffset(start, serverPerPage);
  const list = items.slice(offset, offset + pp);
  const totalPages = Math.max(1, Math.ceil(totalItems / pp));

  return {
    source: first.source,
    scrapedAt: new Date().toISOString(),
    query: q,
    page: p,
    perPage: pp,
    totalItems,
    totalPages,
    list,
    hasNextPage: end < totalItems,
    nextPage: end < totalItems ? p + 1 : null,
    prevPage: p > 1 ? p - 1 : null,
    serverPagination: {
      perPage: serverPerPage,
      totalPages: serverTotalPages,
    },
  };
}

function fromServerOffset(start, serverPerPage) {
  return start % serverPerPage;
}

module.exports = { scrapeSearch, fetchSearchPage };
