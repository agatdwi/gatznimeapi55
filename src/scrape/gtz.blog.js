const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { cleanText, parsePagination, findJsonLd } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');
const { badRequest } = require('./gtz.archive');

// Blog/berita di theme animestream:
//   /blog/            daftar artikel (article.blogbox, h2.entry-title a, .entry-content)
//   /blog/<slug>/    isi artikel (.entry-title, .entry-content, og:image)
function slugFromBlogInput(input) {
  if (!input) return null;
  let s = String(input).trim();
  if (/^https?:\/\//i.test(s)) {
    try {
      const path = new URL(s).pathname;
      const m = path.match(/\/blog\/([^/?#]+)/);
      if (m) s = m[1];
    } catch { /* biarkan */ }
  }
  s = s.replace(/^\/+|\/+$/g, '').replace(/^blog\//i, '');
  try {
    s = decodeURIComponent(s);
  } catch { /* biarkan */ }
  if (!s || !/^[\p{L}\p{N}][\p{L}\p{N}._~-]*$/u.test(s) || s.includes('..') || s.length > 300) {
    throw badRequest('Slug blog tidak valid');
  }
  return s;
}

function parseBlogCards($) {
  const out = [];
  const seen = new Set();
  $('article.blogbox, .blogbox').each((_, el) => {
    if (out.length && $(el).hasClass('blogbox') && !$(el).is('article')) return;
    const $el = $(el);
    const $a = $el.find('h2.entry-title a, .entry-title a, h2 a').first();
    const href = absoluteUrl($a.attr('href'));
    if (!href) return;
    const slug = (() => {
      try {
        return decodeURIComponent((new URL(href).pathname.match(/\/blog\/([^/?#]+)/) || [])[1] || '');
      } catch {
        return '';
      }
    })();
    if (!slug || seen.has(slug)) return;
    seen.add(slug);
    const $img = $el.find('.thumb img').first();
    const image =
      $img.attr('data-src') || $img.attr('data-lazy-src') || $img.attr('data-original') || $img.attr('src') || null;
    out.push({
      slug,
      title: cleanText($a.text()) || cleanText($el.find('h2.entry-title').first().text()) || slug,
      url: href,
      image: image && !/^data:image\/svg/i.test(image) ? absoluteUrl(image) : null,
      excerpt: cleanText($el.find('.entry-content').first().text()) || null,
      date: $el.find('time[datetime]').first().attr('datetime') || null,
    });
  });
  return out;
}

async function scrapeBlog({ force = false } = {}) {
  const key = 'blog:list';
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }
  const { html, url } = await fetchHtml('/blog/');
  const $ = cheerio.load(html);
  const list = parseBlogCards($);
  const pg = parsePagination($, 1);

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    page: 1,
    perPage: list.length,
    totalItems: list.length,
    totalPages: pg.totalPages || 1,
    list,
    hasNextPage: false,
    nextPage: null,
    prevPage: null,
  };
  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

async function scrapeBlogDetail(input, { force = false } = {}) {
  const slug = slugFromBlogInput(input);
  const key = `blog:detail:${slug}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const { html, url } = await fetchHtml(`/blog/${encodeURIComponent(slug)}/`);
  const $ = cheerio.load(html);
  const ld = findJsonLd($, 'Article') || {};
  const $content = $('.entry-content').first();

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    slug,
    title:
      cleanText($('.entry-title').first().text()) ||
      cleanText($('h1').first().text()) ||
      ld.headline ||
      null,
    url: ld.url || url,
    image: $('meta[property="og:image"]').attr('content') || ld.image?.url || null,
    author: ld.author?.name || cleanText($('.author').first().text()) || null,
    publishedAt: ld.datePublished || null,
    modifiedAt:
      ld.dateModified ||
      $('meta[property="article:modified_time"]').attr('content') ||
      null,
    content: cleanText($content.text()) || null,
    contentHtml: $content.html() || null,
  };

  cacheSet(key, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeBlog, scrapeBlogDetail, slugFromBlogInput, parseBlogCards };
