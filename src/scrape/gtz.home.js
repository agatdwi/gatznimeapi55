const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, slugFromHref } = require('../lib/http');
const { normalizeCards, parsePagination, cleanText, parseRating } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');
const { parseBlogCards } = require('./gtz.blog');

const PER_PAGE = SITE.homePerPage || 20;

// Widget "Anime Populer" di sidebar: .wpop-weekly / .wpop-monthly / .wpop-alltime
// Struktur <li>: .ctr (peringkat), .imgseries a.series (href + poster),
// .leftseries h4 a (judul), span a[rel=tag] (genre), .numscore (rating).
function parsePopularWidget($, selector) {
  const out = [];
  $(selector)
    .first()
    .find('ul li')
    .each((_, li) => {
      const $li = $(li);
      const $a = $li.find('.leftseries a.series, .imgseries a.series').first();
      const href = $a.attr('href') || $li.find('.imgseries a').first().attr('href') || null;
      const slug = slugFromHref(href);
      if (!slug) return;
      const $img = $li.find('.imgseries img').first();
      const image =
        $img.attr('data-src') || $img.attr('data-lazy-src') || $img.attr('data-original') || $img.attr('src') || null;
      const title =
        cleanText($li.find('.leftseries h4 a').first().text()) ||
        cleanText($a.attr('title')) ||
        cleanText($img.attr('alt')) ||
        slug;
      out.push({
        slug,
        kind: 'series',
        rank: Number($li.find('.ctr').first().text().trim()) || out.length + 1,
        title,
        titleEn: null,
        titleJp: null,
        url: href,
        image: image && !/^data:image\/svg/i.test(image) ? image : null,
        rating: parseRating($li.find('.numscore').first().text() || ''),
        type: null,
        season: null,
        status: null,
        episodesText: null,
        episodeCount: null,
        totalEpisodes: null,
        completed: null,
        genres: $li.find('.leftseries span a[rel="tag"]').map((__, e) => cleanText($(e).text())).get().filter(Boolean),
        synopsis: null,
        seriesId: Number($li.find('.leftseries a.series').first().attr('rel')) || null,
        rarity: null,
        seriesTitle: title,
        episodeLabel: null,
        episodeNumber: null,
        sub: null,
      });
    });
  return out;
}

// "Anime Ongoing (Airing)" di homepage: .ongoingseries ul li a
// <span class="l">Judul Seri</span> <span class="r">Episode 12</span>
function parseOngoingWidget($) {
  const out = [];
  $('.ongoingseries ul li a').each((_, a) => {
    const $a = $(a);
    const href = $a.attr('href');
    if (!href) return;
    const label = cleanText($a.find('.l').text()) || cleanText($a.attr('title'));
    const epText = cleanText($a.find('.r').text());
    const epNum = (epText.match(/([\d.]+)/) || [])[1];
    out.push({
      title: label || cleanText($a.attr('title')) || null,
      episodeLabel: epText || null,
      episode: epNum ? Number(epNum) : null,
      url: href,
    });
  });
  return out;
}

async function scrapeHome(page = 1, { force = false, perPage } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const key = `home:${p}`;
  let cached = null;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) cached = hit.value;
  }

  if (!cached) {
    const path = p <= 1 ? '/' : `/page/${p}/`;
    const { html, url } = await fetchHtml(path);
    const $ = cheerio.load(html);
    const pg = parsePagination($, p);

    const $listupd = $('.listupd');
    const latestScope = $listupd.eq(0).length ? $listupd.eq(0) : $('body');
    const completeScope = $listupd.eq(1).length ? $listupd.eq(1) : null;

    const list = normalizeCards($, latestScope);
    const completeLatest = completeScope ? normalizeCards($, completeScope) : [];

    const popularWeekly = parsePopularWidget($, '.wpop-weekly');
    const popularMonthly = parsePopularWidget($, '.wpop-monthly');
    const popularAlltime = parsePopularWidget($, '.wpop-alltime');
    const ongoing = parseOngoingWidget($);

    cached = {
      source: url,
      page: p,
      perPage: SITE.homePerPage,
      list,
      totalPages: null,
      currentPage: p,
      hasNextPage: pg.hasNextPage,
      nextPage: pg.hasNextPage ? pg.nextPage || p + 1 : null,
      prevPage: p > 1 ? p - 1 : null,
      sections: {
        latest: list,
        topRating: popularAlltime,
        popularFall: popularAlltime,
        popularWeekly,
        popularMonthly,
        popularAlltime,
        ongoing,
        completeLatest,
        blog: parseBlogCards($),
        latestEpisodes: list.map((c) => ({
          title: c.title,
          episode: c.episodeNumber,
          episodeLabel: c.episodeLabel,
          url: c.url,
        })),
      },
    };
  }

  let list = cached.list;
  if (perPage) list = list.slice(0, Math.max(1, Number(perPage) || PER_PAGE));

  return {
    source: cached.source,
    scrapedAt: new Date().toISOString(),
    page: cached.page,
    perPage: list.length,
    list,
    sections: cached.sections,
    totalPages: cached.totalPages,
    currentPage: cached.currentPage,
    hasNextPage: cached.hasNextPage,
    nextPage: cached.hasNextPage ? cached.nextPage || cached.page + 1 : null,
    prevPage: cached.prevPage,
  };
}

module.exports = { scrapeHome, parsePopularWidget, parseOngoingWidget, PER_PAGE };
