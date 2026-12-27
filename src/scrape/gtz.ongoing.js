const { fetchArchive } = require('./gtz.archive');

// /anime/?status=ongoing — 30 kartu seri per halaman (theme animestream).
async function scrapeOngoing(page = 1, opts = {}) {
  return fetchArchive({ page, status: 'ongoing', force: opts.force, cacheKey: 'ongoing' });
}

module.exports = { scrapeOngoing };
