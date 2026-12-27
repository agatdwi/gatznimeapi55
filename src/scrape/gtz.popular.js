const { SITE } = require('../config');
const { fetchArchive, badRequest } = require('./gtz.archive');
const { slugifyGenre } = require('./gtz.genre');
const { scrapeHome } = require('./gtz.home');
const { paginate } = require('../lib/normalize');

const POPULAR_PERIODS = ['weekly', 'monthly', 'alltime'];

// Dua mode:
//  1. Tanpa period: /anime/?order=popular[&genre[]=<slug>] — 30 seri/halaman.
//  2. Dengan period=weekly|monthly|alltime: widget "Anime Populer" di beranda
//     (5 judul per periode, dari .wpop-weekly/.wpop-monthly/.wpop-alltime),
//     pagination di sisi kita.
async function scrapePopular(page = 1, { force = false, genre = null, period = null } = {}) {
  if (period) {
    const per = String(period).trim().toLowerCase();
    if (!POPULAR_PERIODS.includes(per)) {
      throw badRequest(`period harus salah satu dari: ${POPULAR_PERIODS.join(', ')}`);
    }
    const home = await scrapeHome(1, { force });
    let list =
      per === 'weekly'
        ? home.sections.popularWeekly
        : per === 'monthly'
          ? home.sections.popularMonthly
          : home.sections.popularAlltime;
    list = list || [];
    if (genre) {
      const wanted = slugifyGenre(genre);
      list = list.filter((c) =>
        (c.genres || []).some((g) => slugifyGenre(g) === wanted)
      );
    }
    const sliced = paginate(list, page, 20);
    return {
      source: home.source,
      scrapedAt: new Date().toISOString(),
      period: per,
      genre: genre ? { slug: slugifyGenre(genre), name: genre } : null,
      page: sliced.page,
      perPage: sliced.perPage,
      totalItems: sliced.totalItems,
      totalPages: sliced.totalPages,
      list: sliced.list,
      hasNextPage: sliced.hasNextPage,
      nextPage: sliced.nextPage,
      prevPage: sliced.prevPage,
      note: 'Diambil dari widget "Anime Populer" beranda (.wpop-weekly/.wpop-monthly/.wpop-alltime, 5 judul per periode).',
    };
  }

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
    note: 'Diambil dari /anime/?order=popular (30 per halaman). Tambahkan period=weekly|monthly|alltime untuk 5 terpopuler dari beranda.',
  };
}

module.exports = { scrapePopular, POPULAR_PERIODS };
