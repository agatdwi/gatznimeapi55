const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCards, paginate, cleanText } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// /popular-series/ — kartu per genre dalam tab:
//   ul.tabs li.tab-link[data-tab="tab-1".."tab-6"] (Action, Comedy, ...)
//   div.tab-content#tab-N  berisi article.animeseries
// ?genre=Action memilih tab; tanpa genre dipakai tab pertama (yang aktif).
async function scrapePopular(page = 1, { force = false, perPage = 20, genre = null } = {}) {
  const key = 'popular:all';
  let cache = null;

  if (!force) {
    const hit = cacheGet(key);
    if (hit) cache = hit.value;
  }

  if (!cache) {
    const { html, url } = await fetchHtml('/popular-series/');
    const $ = cheerio.load(html);

    const tabLabels = {};
    $('ul.tabs li.tab-link[data-tab]').each((_, li) => {
      tabLabels[$(li).attr('data-tab')] = cleanText($(li).text());
    });

    const byGenre = {};
    $('div.tab-content[id^="tab-"]').each((_, el) => {
      const id = $(el).attr('id');
      const label = tabLabels[id] || id;
      byGenre[label] = normalizeCards($, el);
    });

    cache = { source: url, byGenre };
    cacheSet(key, cache, SITE.cacheTtlMs, SITE.cacheMax);
  }

  const names = Object.keys(cache.byGenre);
  const chosen =
    (genre && names.find((n) => n.toLowerCase() === String(genre).toLowerCase())) || names[0];

  const sliced = paginate(cache.byGenre[chosen] || [], page, perPage);
  return {
    source: cache.source,
    scrapedAt: new Date().toISOString(),
    genre: chosen,
    genres: names.map((n) => ({ genre: n, total: cache.byGenre[n].length })),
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

module.exports = { scrapePopular };
