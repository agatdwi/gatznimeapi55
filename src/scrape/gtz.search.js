const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, parsePagination, paginate } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

const MAX_SERVER_PAGES = Number(process.env.SEARCH_MAX_SERVER_PAGES || 20);

// Search: pakai page/per_page di sisi API.
// Saat ini situs mengembalikan semua hasil dalam SATU halaman server
// ("Halaman 1 dari 1 · N hasil"), jadi hasilnya dipotong di sini.
// Bila suatu saat situs berpaginasi sungguhan (ada link /page/n/),
// halaman server berikutnya diambil otomatis lalu digabung & dipotong.
async function fetchAllSearchResults(query) {
  const { html, url } = await fetchHtml(`/?s=${encodeURIComponent(query)}`);
  const $ = cheerio.load(html);
  const pg = parsePagination($);
  const all = normalizeCards($, '.as-anime-grid');
  const seen = new Set(all.map((a) => a.slug));
  let source = url;

  const totalPages = pg.totalPages || 1;
  if (totalPages > 1) {
    for (let n = 2; n <= Math.min(totalPages, MAX_SERVER_PAGES); n++) {
      let fresh = [];
      // WordPress biasanya /page/n/?s=q; sebagian tema memakai ?paged=n.
      // Coba keduanya dan pakai yang benar-benar memberi hasil baru —
      // format yang salah bisa saja membalas 200 dengan isi halaman 1.
      for (const candidate of [`/page/${n}/?s=${encodeURIComponent(query)}`, `/?s=${encodeURIComponent(query)}&paged=${n}`]) {
        let html = null;
        try {
          ({ html } = await fetchHtml(candidate));
        } catch { continue; }
        const cards = normalizeCards(cheerio.load(html), '.as-anime-grid');
        const got = cards.filter((c) => !seen.has(c.slug));
        if (got.length) { fresh = got; break; }
      }
      if (!fresh.length) break;
      fresh.forEach((c) => seen.add(c.slug));
      all.push(...fresh);
    }
  }

  return { list: all, source };
}

async function scrapeSearch(query, page = 1, { force = false, perPage = 20 } = {}) {
  const key = `search:${query.toLowerCase()}`;
  let cached = null;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) cached = hit.value;
  }
  if (!cached) {
    cached = await fetchAllSearchResults(query);
    cacheSet(key, cached, SITE.cacheTtlMs, SITE.cacheMax);
  }

  const sliced = paginate(cached.list, page, perPage);
  return {
    source: cached.source,
    scrapedAt: new Date().toISOString(),
    query,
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

module.exports = { scrapeSearch, fetchAllSearchResults };
