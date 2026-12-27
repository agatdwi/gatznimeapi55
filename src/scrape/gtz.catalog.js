const { fetchArchive } = require('./gtz.archive');

// Katalog lengkap /anime/ — 30 kartu seri per halaman.
// Halaman 1: /anime/   Halaman n: /anime/?page=n   (theme animestream)
async function scrapeCatalog(page = 1, { force = false } = {}) {
  return fetchArchive({ page, force, cacheKey: 'catalog' });
}

module.exports = { scrapeCatalog };
