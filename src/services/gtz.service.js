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
const { scrapeUpcoming } = require('../scrape/gtz.upcoming');
const { scrapeAzLists } = require('../scrape/gtz.azlist');
const { scrapeBlog, scrapeBlogDetail } = require('../scrape/gtz.blog');
const { scrapeTaxonomy, scrapeSeason } = require('../scrape/gtz.taxonomy');

function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

class GtzService {
  // Terima URL penuh, path, atau slug polos. Balikan target ternormalisasi.
  resolve(input, expectedKind) {
    const t = normalizeTarget(input, expectedKind === 'episode' ? 'episode' : null);
    if (!t) throw badRequest('Slug/URL tidak valid');
    if (expectedKind && t.kind !== expectedKind) {
      throw badRequest(
        expectedKind === 'detail'
          ? 'URL detail tidak valid (harus /anime/<slug>/ atau slug anime)'
          : 'URL episode tidak valid (harus <slug>-episode-<n>-subtitle-indonesia, slug root seri, atau URL episode)'
      );
    }
    // Slug WP: huruf/angka (termasuk unicode untuk judul Jepang), dash, titik
    // (episode spesial). Tidak ada path traversal, spasi, atau karakter kontrol.
    if (
      !/^[\p{L}\p{N}][\p{L}\p{N}._~-]*$/u.test(t.slug) ||
      t.slug.includes('..') ||
      t.slug.endsWith('.') ||
      t.slug.length > 300
    ) {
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

  upcoming(page = 1, opts = {}) {
    return scrapeUpcoming(page, opts);
  }

  azlists(opts = {}) {
    return scrapeAzLists(opts);
  }

  blog(opts = {}) {
    return scrapeBlog(opts);
  }

  blogDetail(input, opts = {}) {
    if (!input) throw badRequest('Slug atau URL blog wajib diisi');
    return scrapeBlogDetail(input, opts);
  }

  studio(input, page = undefined, opts = {}) {
    if (!input) throw badRequest('Slug studio wajib diisi');
    return scrapeTaxonomy('studio', input, page, opts);
  }

  cast(input, page = undefined, opts = {}) {
    if (!input) throw badRequest('Slug cast wajib diisi');
    return scrapeTaxonomy('cast', input, page, opts);
  }

  director(input, page = undefined, opts = {}) {
    if (!input) throw badRequest('Slug director wajib diisi');
    return scrapeTaxonomy('director', input, page, opts);
  }

  season(input, opts = {}) {
    if (!input) throw badRequest('Slug season wajib diisi');
    return scrapeSeason(input, opts);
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
