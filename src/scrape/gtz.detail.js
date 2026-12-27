const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { cleanText, findJsonLd, normalizeCards, parseInfoBox, pickImage, taxonomyLinks } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

// Detail seri di theme animestream (v10.hidoristream.online):
//   URL: /anime/<slug>-subtitle-indonesia/
//   - .infox              : judul, rating, studio, status, genre, info
//   - .entry-content[itemprop=description] : sinopsis
//   - .eplister ul li a  : daftar SEMUA episode (episode descending di HTML)
//     .epl-num, .epl-title, .epl-date
//   - .lastend .inepcx   : link Episode Awal / Episode Baru (bisa #)
//   - .bookmark[data-id] : series id
//   - bixbox "Rekomendasi Series" .listupd : rekomendasi

function toIsoDate(text) {
  const t = cleanText(text);
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? t : d.toISOString();
}

function parseEpisodes($) {
  const byKey = new Map();
  $('.eplister ul li a').each((_, a) => {
    const href = absoluteUrl($(a).attr('href'));
    if (!href) return;
    const numText = cleanText($(a).find('.epl-num').first().text());
    const title = cleanText($(a).find('.epl-title').first().text()) || cleanText($(a).attr('title')) || null;
    const dateText = cleanText($(a).find('.epl-date').first().text());
    let episode = Number(numText) || null;
    if (!episode && title) {
      const m = title.match(/Episode\s+([\d.]+)/i);
      if (m) episode = Number(m[1]);
    }
    if (!episode) {
      const m = href.match(/-episode-([\d.]+)/i);
      if (m) episode = Number(m[1]);
    }
    const item = {
      episode,
      episodeEnd: null,
      title,
      date: toIsoDate(dateText),
      dateText: dateText || null,
      url: href,
    };
    byKey.set(href, item);
  });
  const list = [...byKey.values()].sort((a, b) => {
    if (a.episode == null && b.episode == null) return 0;
    if (a.episode == null) return 1;
    if (b.episode == null) return -1;
    return a.episode - b.episode;
  });
  return list;
}

function firstEpisodeLink($) {
  let first = null;
  let last = null;
  $('.lastend .inepcx').each((i, el) => {
    const href = absoluteUrl($(el).find('a').first().attr('href'));
    const text = cleanText($(el).text()).toLowerCase();
    if (!href || href === SITE.baseUrl + '/' || /#/.test(href)) return;
    if (/awal|first|episode\s*1\b/.test(text) && !first) first = href;
    else if (!last) last = href;
  });
  return { first, last };
}

function recommendations($) {
  let out = [];
  $('.bixbox').each((_, box) => {
    if (out.length) return;
    const heading = cleanText($(box).find('h2, h3').first().text()).toLowerCase();
    if (!/rekomendasi|recommend|related/.test(heading)) return;
    const $grid = $(box).find('.listupd').length ? $(box).find('.listupd') : $(box);
    out = normalizeCards($, $grid);
  });
  return out;
}

function detailQueryFromSlug(slug) {
  return String(slug || '')
    .replace(/-subtitle-indonesia$/i, '')
    .split('-')
    .filter(Boolean)
    .slice(0, 5)
    .join(' ');
}

// Cadangan bila halaman detail ditolak Cloudflare setelah retry: cari seri
// yang sama lewat pencarian situs, lalu kembalikan metadata kartunya.
async function fallbackDetail(url, slug, cause) {
  const q = detailQueryFromSlug(slug);
  if (q) {
    try {
      const { html, url: source } = await fetchHtml(`/?s=${encodeURIComponent(q)}`);
      const $ = cheerio.load(html);
      const cards = normalizeCards($, '.listupd');
      const card = cards.find((c) => c.slug === slug) || cards.find((c) => c.url && slug.includes(c.slug));
      if (card) {
        return {
          source: url,
          scrapedAt: new Date().toISOString(),
          fallback: true,
          fallbackReason: cause.message,
          seriesId: card.seriesId || null,
          title: card.title,
          titleEn: card.titleEn || null,
          titleJp: card.titleJp || null,
          alternateTitles: [],
          url: card.url || url,
          cover: card.image || null,
          poster: card.image || null,
          rating: card.rating || null,
          type: card.type || null,
          synopsis: null,
          trailer: null,
          genres: card.genres || [],
          studio: null,
          details: {},
          quickInfo: null,
          status: card.status || null,
          season: null,
          aired: null,
          ended: null,
          duration: null,
          director: null,
          casts: [],
          firstEpisodeUrl: null,
          lastEpisodeUrl: null,
          totalEpisodes: null,
          episodes: [],
          batch: null,
          recommended: [],
          taxonomy: null,
          fallbackSearch: { query: q, source, matches: cards.length },
        };
      }
    } catch { /* jatuh ke error asli */ }
  }
  throw cause;
}

async function scrapeDetail(url, { force = false } = {}) {
  const key = `detail:${url}`;
  if (!force) {
    const hit = cacheGet(key);
    // Hasil fallback tidak boleh menahan hasil asli; pakai hanya bila segar.
    if (hit && !hit.value.fallback) return { ...hit.value, cached: hit.fresh };
    if (hit?.value.fallback && hit.fresh) return { ...hit.value, cached: true };
  }

  let html;
  let source;
  try {
    ({ html, source } = await fetchHtml(url));
  } catch (err) {
    const slug = (String(url).match(/\/anime\/([^/?#]+)/) || [])[1];
    if (slug && [502, 503, 504].includes(err.status)) {
      const fb = await fallbackDetail(url, slug, err);
      return { ...fb, cached: false };
    }
    throw err;
  }

  const $ = cheerio.load(html);
  const ld = findJsonLd($, 'TVSeries') || findJsonLd($, 'Article') || {};
  const info = parseInfoBox($);

  const title =
    cleanText($('.infox h1.entry-title').first().text()) ||
    cleanText($('h1.entry-title').first().text()) ||
    cleanText($('h1').first().text()) ||
    ld.name ||
    null;

  const $thumb = $('.thumbook .thumb').length ? $('.thumbook .thumb') : $('.thumb').first();
  const poster = absoluteUrl(pickImage($, $thumb, $thumb)) || ld.image?.url || null;

  const synopsis =
    cleanText($('.entry-content[itemprop="description"]').first().text()) ||
    cleanText($('.entry-content').first().text()) ||
    ld.description ||
    null;

  let episodes = parseEpisodes($);
  // Cadangan bila markup .eplister berubah: link "-episode-" di halaman detail.
  if (!episodes.length) {
    const byUrl = new Map();
    $('article a[href], .bixbox a[href]').each((_, a) => {
      const href = absoluteUrl($(a).attr('href'));
      if (!href || /\/anime\//.test(href) || !/-episode-[\d.]/i.test(href)) return;
      const m = href.match(/-episode-([\d.]+)/i);
      const titleText = cleanText($(a).text()) || null;
      byUrl.set(href, {
        episode: m ? Number(m[1]) : null,
        episodeEnd: null,
        title: titleText,
        date: null,
        dateText: null,
        url: href,
      });
    });
    episodes = [...byUrl.values()].sort((a, b) => (a.episode || 0) - (b.episode || 0));
  }

  const navEnds = firstEpisodeLink($);
  const seriesId = Number($('.bookmark').first().attr('data-id')) || null;
  const mindesc = cleanText($('.mindesc').first().text()) || null;

  const value = {
    source: url,
    url: ld.url || source,
    scrapedAt: new Date().toISOString(),
    seriesId,
    title,
    titleEn: info.titleEn || null,
    titleJp: info.titleJp || null,
    alternateTitles: info.altTitles,
    cover: poster,
    poster,
    rating: info.rating,
    type: info.players.type || null,
    synopsis,
    trailer: null,
    genres: info.genres,
    studio: info.players.studio || null,
    details: {
      ...info.fields,
      status: info.players.status,
      studio: info.players.studio,
      aired: info.players.aired,
      duration: info.players.duration,
      season: info.players.season,
      type: info.players.type,
      episodes: info.players.episodes,
      director: info.players.director,
      casts: info.players.casts.join(', ') || null,
    },
    quickInfo: mindesc,
    status: info.players.status || null,
    season: info.players.season || null,
    aired: info.players.aired || null,
    ended: null,
    duration: info.players.duration || null,
    director: info.players.director || null,
    casts: info.players.casts,
    firstEpisodeUrl: navEnds.first || episodes[0]?.url || null,
    lastEpisodeUrl: navEnds.last || episodes[episodes.length - 1]?.url || null,
    totalEpisodes: info.players.episodes || episodes.length || null,
    episodes,
    batch: null,
    recommended: recommendations($),
    taxonomy: taxonomyLinks($),
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeDetail, fallbackDetail, parseEpisodes };
