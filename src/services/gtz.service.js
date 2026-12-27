const { normalizeTarget } = require('../lib/slug');
const { scrapeHome } = require('../scrape/gtz.home');
const { scrapeCatalog } = require('../scrape/gtz.catalog');
const { scrapeOngoing } = require('../scrape/gtz.ongoing');
const { scrapePopular } = require('../scrape/gtz.popular');
const { scrapeComplete } = require('../scrape/gtz.complete');
const { scrapeSchedule } = require('../scrape/gtz.schedule');
const { scrapeGenres, scrapeGenre } = require('../scrape/gtz.genre');
const { scrapeSearch } = require('../scrape/gtz.search');
const { scrapeDetail } = require('../scrape/gtz.detail');
const { scrapeEpisode } = require('../scrape/gtz.episode');

function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

class GtzService {
  // Terima URL penuh, path, atau slug polos. Balikan target ternormalisasi.
  resolve(input, expectedKind) {
    const t = normalizeTarget(input);
    if (!t) throw badRequest('Slug/URL tidak valid');
    if (expectedKind && t.kind !== expectedKind) {
      throw badRequest(
        expectedKind === 'detail'
          ? 'URL detail tidak valid (harus /anime/<slug>/ atau slug anime)'
          : 'URL episode tidak valid (harus <slug>-episode-<n> atau URL episode)'
      );
    }
    // Slug WP selalu huruf/angka/dash(/titik untuk episode spesial). Selain itu
    // ditolak: tidak ada path traversal, spasi, atau kontrol yang lolos.
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(t.slug) || t.slug.includes('..') || t.slug.endsWith('.')) {
      throw badRequest('Slug tidak valid');
    }
    return t;
  }

  home(page = 1, opts = {}) {
    return scrapeHome(page, opts);
  }

  catalog(page = 1, opts = {}) {
    return scrapeCatalog(page, opts);
  }

  ongoing(page = 1, opts = {}) {
    return scrapeOngoing(page, opts);
  }

  popular(page = 1, opts = {}) {
    return scrapePopular(page, opts);
  }

  complete(page = 1, opts = {}) {
    return scrapeComplete(page, opts);
  }

  schedule(opts = {}) {
    return scrapeSchedule(opts);
  }

  genres(opts = {}) {
    return scrapeGenres(opts);
  }

  genre(slug, page = 1, opts = {}) {
    if (!slug) throw badRequest('Slug/nama genre wajib diisi');
    return scrapeGenre(slug, page, opts);
  }

  search(query, page = 1, opts = {}) {
    return scrapeSearch(query, page, opts);
  }

  detail(input, opts = {}) {
    const t = this.resolve(input, 'detail');
    return scrapeDetail(t.url, opts);
  }

  episode(input, opts = {}) {
    const t = this.resolve(input, 'episode');
    return scrapeEpisode(t.url, opts);
  }
}

module.exports = new GtzService();
