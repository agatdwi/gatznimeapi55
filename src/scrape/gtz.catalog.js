const { fetchArchive } = require('./gtz.archive');

// Katalog lengkap /anime/ — 30 kartu seri per halaman.
// Halaman 1: /anime/   Halaman n: /anime/?page=n   (theme animestream)
// Filter (opsional): status, type, sub, order, genre (nama/slug, pisahkan koma).
async function scrapeCatalog(page = 1, opts = {}) {
  const { force = false, status = null, type = null, sub = null, order = null, genre = null } = opts;
  return fetchArchive({
    page,
    status,
    type,
    sub,
    order,
    genres: genre,
    force,
    cacheKey: 'catalog',
  });
}

module.exports = { scrapeCatalog };
