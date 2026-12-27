const { fetchArchive } = require('./gtz.archive');

// /anime/?status=upcoming — "Segera tayang" (30 kartu seri per halaman).
async function scrapeUpcoming(page = 1, opts = {}) {
  return fetchArchive({ page, status: 'upcoming', force: opts.force, cacheKey: 'upcoming' });
}

module.exports = { scrapeUpcoming };
