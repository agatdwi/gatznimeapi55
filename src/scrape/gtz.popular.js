const { SITE } = require('../config');
const { fetchArchive } = require('./gtz.archive');
const { slugifyGenre } = require('./gtz.genre');

// /anime/?order=popular[&genre[]=<slug>] — 30 kartu seri per halaman
// (theme animestream). Parameter genre boleh nama ("Action", "Slice of Life")
// atau slug ("action", "slice-of-life").
async function scrapePopular(page = 1, { force = false, genre = null } = {}) {
  const slug = genre ? slugifyGenre(genre) : null;
  const res = await fetchArchive({
    page,
    order: 'popular',
    genres: slug ? [slug] : [],
    force,
    cacheKey: `popular:${slug || 'all'}`,
  });

  return {
    ...res,
    genre: slug
      ? { slug, name: genre, url: `${SITE.baseUrl}/genres/${slug}/` }
      : null,
    note: 'Diambil dari /anime/?order=popular (theme animestream); tanpa hitungan per genre.',
  };
}

module.exports = { scrapePopular };
