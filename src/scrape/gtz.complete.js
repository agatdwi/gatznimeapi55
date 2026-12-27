const { fetchArchive } = require('./gtz.archive');

// /anime/?status=completed — 30 kartu seri per halaman (theme animestream).
async function scrapeComplete(page = 1, opts = {}) {
  return fetchArchive({ page, status: 'completed', force: opts.force, cacheKey: 'complete' });
}

module.exports = { scrapeComplete };
