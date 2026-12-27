const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { cleanText, normalizeCards, parsePagination } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

function slugifyGenre(input) {
  if (!input) return null;
  let s = String(input).trim();
  const urlMatch = s.match(/\/genres\/([^/?#]+)\/?/i);
  if (urlMatch) return decodeURIComponent(urlMatch[1]).toLowerCase();
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function titleCase(slug) {
  return String(slug || '')
    .split('-')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ');
}

const GENRES_KEY = 'genres:list';

// Daftar genre: situs tidak punya halaman /genres/ (404), tapi form filter di
// /anime/ memuat semua checkbox genre[] (value = slug, label = nama).
async function scrapeGenres({ force = false, sort = null } = {}) {
  const key = `${GENRES_KEY}:${sort || 'default'}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const { html, url } = await fetchHtml('/anime/');
  const $ = cheerio.load(html);

  const list = [];
  const seen = new Set();
  $('form.filters input[name="genre[]"]').each((_, el) => {
    const slug = String($(el).attr('value') || '').trim();
    if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug) || seen.has(slug)) return;
    seen.add(slug);
    const label = cleanText($(`label[for="${$(el).attr('id')}"]`).text()) || titleCase(slug);
    list.push({
      slug,
      name: label,
      url: `${SITE.baseUrl}/genres/${slug}/`,
      image: null,
      totalSeries: null,
      ongoingCount: null,
    });
  });

  if (sort === 'az') list.sort((a, b) => a.name.localeCompare(b.name));

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    sort: sort || null,
    note: 'Daftar genre diambil dari form filter /anime/ (situs tidak punya halaman /genres/). Jumlah series per genre tidak tersedia di daftar.',
    total: list.length,
    list,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

// Anime per genre: /genres/<slug>/ (halaman 1) dan /genres/<slug>/page/<n>/
// 10 kartu per halaman, pagination .pagination (totalPages diketahui).
async function scrapeGenre(slugInput, page = 1, { force = false } = {}) {
  const slug = slugifyGenre(slugInput);
  if (!slug) {
    const e = new Error('Slug genre tidak valid');
    e.status = 400;
    throw e;
  }
  const p = Math.max(1, Number(page) || 1);
  const key = `genre:${slug}:${p}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = p <= 1 ? `/genres/${slug}/` : `/genres/${slug}/page/${p}/`;
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);
  const pg = parsePagination($, p);

  const h1 = cleanText($('h1').first().text());
  const list = normalizeCards($, '.listupd');

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    genre: { slug, name: h1 || titleCase(slug), url: `${SITE.baseUrl}/genres/${slug}/` },
    page: p,
    perPage: list.length || SITE.genrePerPage,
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

module.exports = { scrapeGenres, scrapeGenre, slugifyGenre };
