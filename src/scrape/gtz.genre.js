const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { cleanText, normalizeCards, parsePagination } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

function slugifyGenre(input) {
  if (!input) return null;
  let s = String(input).trim();
  const urlMatch = s.match(/\/genres\/([^/?#]+)\/?/i);
  if (urlMatch) return urlMatch[1].toLowerCase();
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Daftar semua genre dari /genres/
// Kartu: a.genre-grid-card -> h2.genre-name, "Total N Series", "N Sedang Tayang"
async function scrapeGenres({ force = false, sort = null } = {}) {
  const key = `genres:list:${sort || 'default'}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const path = sort ? `/genres/?sort=${encodeURIComponent(sort)}&mode=sort` : '/genres/';
  const { html, url } = await fetchHtml(path);
  const $ = cheerio.load(html);

  const list = [];
  $('a.genre-grid-card').each((_, el) => {
    const $el = $(el);
    const href = $el.attr('href');
    const slug = (String(href || '').match(/\/genres\/([^/?#]+)\/?$/) || [])[1];
    if (!slug) return;
    const name = cleanText($el.find('.genre-name').first().text()) || slug;
    const countText = cleanText($el.find('.detail-item.count').first().text());
    const ongoingText = cleanText($el.find('.detail-item.ongoing').first().text());
    const totalSeries = Number((countText.match(/[\d.,]+/) || [])[0]?.replace(/[.,]/g, '')) || null;
    const ongoingCount = Number((ongoingText.match(/\d+/) || [])[0]) || null;
    let image = $el.find('img').first().attr('src') || null;
    if (!image) {
      const m = ($el.attr('style') || '').match(/--card-bg-image:\s*url\(['"]?([^'")]+)['"]?\)/);
      if (m) image = m[1];
    }
    list.push({
      slug,
      name,
      url: absoluteUrl(href),
      image: absoluteUrl(image),
      totalSeries,
      ongoingCount,
      hasOngoing: $el.hasClass('has-ongoing') || ongoingCount !== null,
    });
  });

  if (!list.length) {
    // Cadangan bila class kartu genre berubah: anchor /genres/<slug>/ berisi judul/count.
    $('a[href*="/genres/"]').each((_, el) => {
      const $el = $(el);
      const href = $el.attr('href') || '';
      const slug = (href.match(/\/genres\/([^/?#]+)\/?$/) || [])[1];
      if (!slug || $el.closest('nav, header, footer').length) return;
      const name = cleanText($el.find('h2, h3').first().text()) || cleanText($el.text());
      if (!name || name.length < 2) return;
      const text = cleanText($el.text());
      list.push({
        slug,
        name,
        url: absoluteUrl(href),
        image: absoluteUrl($el.find('img').first().attr('src')),
        totalSeries: Number(((text.match(/Total\s*([\d.,]+)/i) || [])[1] || '').replace(/[.,]/g, '')) || null,
        ongoingCount: Number((text.match(/(\d+)\s*Sedang Tayang/i) || [])[1]) || null,
        hasOngoing: /Sedang Tayang/i.test(text),
      });
    });
  }

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    sort: sort || null,
    total: list.length,
    list,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

// Anime per genre: /genres/<slug>/ (halaman 1) dan /genres/<slug>/page/<n>/
// slug boleh nama genre ("Slice of Life") atau slug-nya ("slice-of-life").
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
  const pg = parsePagination($);

  const h1 = cleanText($('h1').first().text());
  const nameMatch = h1.match(/Genre\s+(.+?)\s+Sub Indo/i);
  const name = nameMatch ? nameMatch[1].trim() : null;

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    genre: { slug, name, url: `${SITE.baseUrl}/genres/${slug}/` },
    page: p,
    perPage: 20,
    list: normalizeCards($, '.as-anime-grid'),
    totalPages: pg.totalPages,
    currentPage: pg.currentPage,
    hasNextPage: pg.hasNextPage,
    nextPage: pg.nextPage,
    prevPage: pg.prevPage,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeGenres, scrapeGenre, slugifyGenre };
