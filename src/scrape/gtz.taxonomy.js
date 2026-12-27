const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { normalizeCards, parsePagination, parseRating, cleanText } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');
const { badRequest } = require('./gtz.archive');

const TAXONOMY_TYPES = ['studio', 'cast', 'director'];

function parseTaxInput(type, input) {
  if (!input) return { slug: null, pageFromUrl: null };
  let s = String(input).trim();
  let pageFromUrl = null;
  if (/^https?:\/\//i.test(s)) {
    try {
      const path = new URL(s).pathname;
      const m = path.match(new RegExp(`/${type}/([^/?#]+)`));
      if (m) s = m[1];
      const pm = path.match(/\/page\/(\d+)\//);
      if (pm) pageFromUrl = Number(pm[1]);
    } catch { /* biarkan */ }
  }
  s = s.replace(/^\/+|\/+$/g, '');
  try {
    s = decodeURIComponent(s);
  } catch { /* biarkan */ }
  if (!s || !/^[\p{L}\p{N}][\p{L}\p{N}._~-]*$/u.test(s) || s.includes('..') || s.length > 300) {
    throw badRequest(`Slug ${type} tidak valid`);
  }
  return { slug: s, pageFromUrl };
}

// Halaman taksonomi theme animestream:
//   /studio/<slug>/   /cast/<slug>/   /director/<slug>/
// (versi halaman berikutnya: /<type>/<slug>/page/<n>/)
// Isi: h1 nama + grid seri .listupd (10/halaman bila banyak).
async function scrapeTaxonomy(type, input, page = undefined, { force = false } = {}) {
  const t = String(type || '').toLowerCase();
  if (!TAXONOMY_TYPES.includes(t)) {
    throw badRequest(`type harus salah satu dari: ${TAXONOMY_TYPES.join(', ')}`);
  }
  const parsed = parseTaxInput(t, input);
  const slug = parsed.slug;
  const p = Math.max(1, Number(page) || parsed.pageFromUrl || 1);
  const key = `taxonomy:${t}:${slug}:${p}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = p <= 1 ? `/${t}/${encodeURIComponent(slug)}/` : `/${t}/${encodeURIComponent(slug)}/page/${p}/`;
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($, p);
  const list = normalizeCards($, '.listupd');

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    taxonomy: {
      type: t,
      slug,
      name: cleanText($('h1').first().text()) || cleanText($('title').first().text()).replace(/\s+Archives?.*$/i, '') || slug,
      url: `${SITE.baseUrl}/${t}/${slug}/`,
    },
    page: p,
    perPage: list.length || 10,
    list,
    totalPages: pg.totalPages,
    currentPage: pg.currentPage || p,
    hasNextPage: pg.hasNextPage,
    nextPage: pg.nextPage,
    prevPage: p > 1 ? pg.prevPage || p - 1 : null,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

const hasCjk = (s) => /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/.test(s);

// Halaman musim: /season/<slug>/ (mis. /season/fall-2026/)
// Markup berbeda dari katalog: grid .card
//   .card-box > a[href=/anime/...][title]
//   .card-thumb img (poster)
//   .card-title h2 (judul), .studio (studio)
//   .card-info-top .left: span biasa "12 episodes · TV",
//                           span.status "Completed",
//                           span.alternative "Alt 1, Alt 2, 日本語"
//   .card-info-top .right span : rating ("6.58")
//   .desc : sinopsis
//   .card-info-bottom a[rel=tag] : genre
function parseSeasonCards($) {
  const out = [];
  const seen = new Set();
  $('.card').each((_, el) => {
    const $c = $(el);
    const $a = $c.find('.card-box > a, a[href*="/anime/"]').first();
    const href = absoluteUrl($a.attr('href'));
    if (!href) return;
    const path = (() => {
      try {
        return new URL(href).pathname;
      } catch {
        return href;
      }
    })();
    if (!/\/anime\//.test(path)) return;
    const slug = (path.match(/\/anime\/([^/?#]+)/) || [])[1];
    if (!slug) return;
    let decSlug = slug;
    try {
      decSlug = decodeURIComponent(slug);
    } catch { /* biarkan */ }
    if (seen.has(decSlug)) return;

    const title =
      cleanText($a.attr('title')) ||
      cleanText($c.find('.card-title h2').first().text()) ||
      cleanText($a.find('img').attr('alt')) ||
      decSlug;
    if (!title) return;

    const $img = $c.find('.card-thumb img').first();
    const image =
      $img.attr('data-src') || $img.attr('data-lazy-src') || $img.attr('data-original') || $img.attr('src') || null;

    const leftSpans = $c.find('.card-info-top .stats .left > span');
    let statsText = null;
    leftSpans.each((_, s) => {
      const $s = $(s);
      if (!$s.hasClass('status') && !$s.hasClass('alternative') && !statsText) {
        statsText = cleanText($s.text()) || null;
      }
    });
    const statusText = cleanText($c.find('.card-info-top .stats .status').first().text()) || null;
    const altText = cleanText($c.find('.card-info-top .stats .alternative').first().text());
    const altTitles = altText ? altText.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const rating = parseRating($c.find('.card-info-top .stats .right').first().text());
    const synopsis = cleanText($c.find('.desc').first().text()) || null;
    const genres = $c.find('.card-info-bottom a[rel="tag"], .card-info-bottom a').map((__, e) => cleanText($(e).text())).get().filter(Boolean);

    const epMatch = statsText ? statsText.match(/(\d+)\s*episode/i) : null;
    const typeMatch = statsText ? statsText.split(/·|•/).map((s) => s.trim()).find((s) => s && !/episode/i.test(s)) : null;

    seen.add(decSlug);
    out.push({
      slug: decSlug,
      kind: 'series',
      title,
      titleEn: altTitles.find((s) => !hasCjk(s)) || null,
      titleJp: altTitles.find((s) => hasCjk(s)) || null,
      alternateTitles: altTitles,
      url: href,
      image: absoluteUrl(image),
      rating,
      type: typeMatch || null,
      season: null,
      status: statusText,
      episodesText: statsText,
      episodeCount: epMatch ? Number(epMatch[1]) : null,
      totalEpisodes: null,
      completed: statusText ? /completed|tamat/i.test(statusText) : null,
      genres,
      synopsis,
      seriesId: null,
      rarity: null,
      studio: cleanText($c.find('.card-title .studio').first().text()) || null,
      seriesTitle: title,
      episodeLabel: null,
      episodeNumber: null,
      sub: null,
    });
  });
  return out;
}

async function scrapeSeason(input, { force = false } = {}) {
  const slug = parseTaxInput('season', input).slug;
  const key = `season:${slug}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = `/season/${encodeURIComponent(slug)}/`;
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const list = parseSeasonCards($);

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    season: {
      slug,
      name: cleanText($('h1').first().text()) || slug,
      url: `${SITE.baseUrl}/season/${slug}/`,
    },
    page: 1,
    perPage: list.length || 0,
    list,
    totalPages: 1,
    currentPage: 1,
    hasNextPage: false,
    nextPage: null,
    prevPage: null,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeTaxonomy, scrapeSeason, parseSeasonCards, TAXONOMY_TYPES };
