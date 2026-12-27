const { SITE } = require('../config');
const { getChunk } = require('./gtz.home');
const { paginate } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// Situs tidak punya halaman/filter "complete" khusus. Penanda tamat ada di
// kartu home terbaru: teks .types.episodes seperti "12 - Tamat".
// Jadi endpoint ini menyaring item tamat dari stream home (LoadMore),
// sampai terkumpul cukup untuk halaman yang diminta (dibatasi SCAN_CHUNKS).
const SCAN_CHUNKS = Number(process.env.COMPLETE_SCAN_CHUNKS || 25);

async function collectCompleted({ force = false } = {}) {
  const key = 'complete:all';
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return hit.value;
  }

  const all = [];
  const seen = new Set();
  for (let page = 1; page <= SCAN_CHUNKS; page++) {
    let chunk;
    try {
      chunk = await getChunk(page, { force });
    } catch {
      break;
    }
    if (!chunk.items.length) break;
    for (const item of chunk.items) {
      if (item.completed && !seen.has(item.slug)) {
        seen.add(item.slug);
        all.push(item);
      }
    }
  }

  cacheSet(key, all, SITE.cacheTtlMs, SITE.cacheMax);
  return all;
}

async function scrapeComplete(page = 1, { force = false, perPage = 20 } = {}) {
  const all = await collectCompleted({ force });
  const sliced = paginate(all, page, perPage);
  return {
    source: `${SITE.baseUrl}/`,
    scrapedAt: new Date().toISOString(),
    note: 'Disaring dari stream episode terbaru home (label "Tamat" pada kartu).',
    scannedChunks: SCAN_CHUNKS,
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

module.exports = { scrapeComplete, collectCompleted };
