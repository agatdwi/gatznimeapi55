const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { normalizeCard, cleanText, pickImage } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

const KEY = 'schedule';

// /schedule/ (theme animestream) — per hari:
//   <div class="bixbox schedulepage sch_sunday"> <h3>Minggu</h3>
//     <div class="listupd"> <div class="bs"> <div class="bsx"> <a href="/anime/...">
//       .tt               judul seri
//       img[data-src]    poster
//       .bt .epx.cndwn   "Jam 09:01", data-cndwn (detik), data-rlsdt (epoch)
//       .bt .sb          label Sub/Dub/versi
async function scrapeSchedule({ force = false } = {}) {
  if (!force) {
    const hit = cacheGet(KEY);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const { html, url } = await fetchHtml('/schedule/');
  const $ = cheerio.load(html);

  const days = [];
  $('.bixbox.schedulepage').each((_, el) => {
    const $box = $(el);
    const day = cleanText($box.find('h3').first().text()) || null;
    const cls = $box.attr('class') || '';
    const id = (cls.match(/sch_([a-z]+)/) || [])[1] || null;
    const items = [];

    $box.find('.listupd .bs, .listupd .bsx').each((__, node) => {
      // Kalau node adalah .bs, ambil anchor di dalamnya; kalau .bsx, cari anchor.
      const $node = $(node);
      if ($node.hasClass('bs') && $node.find('.bsx').length) return; // dihandle .bsx
      const $a = $node.is('a') ? $node : $node.find('a[href]').first();
      if (!$a.length) return;
      const href = absoluteUrl($a.attr('href'));
      if (!href) return;
      const card = normalizeCard($, $node.hasClass('bsx') ? $node : $a);
      const timeText = cleanText($a.find('.epx').first().text()) || null;
      const countdownRaw = $a.find('.epx').first().attr('data-cndwn');
      const releaseRaw = $a.find('.epx').first().attr('data-rlsdt');
      const $sb = $a.find('.sb').first();
      const item = {
        ...(card || {
          slug: (href.match(/\/anime\/([^/?#]+)/) || [])[1] || null,
          kind: 'series',
          title: cleanText($a.attr('title')) || cleanText($a.find('.tt').first().text()) || null,
          url: href,
          image: absoluteUrl(pickImage($, $a, $a)),
        }),
        episodeInfo: timeText,
        time: timeText,
        countdownSeconds: countdownRaw != null && countdownRaw !== '' ? Number(countdownRaw) : null,
        releaseAt: releaseRaw && Number(releaseRaw) > 0 ? new Date(Number(releaseRaw) * 1000).toISOString() : null,
        version: cleanText($sb.text()) || null,
        subClass: $sb.attr('class') || null,
      };
      if (!item.title) return;
      items.push(item);
    });

    if (items.length) {
      days.push({ day, id, dateText: null, items });
    }
  });

  const value = {
    source: url,
    scrapedAt: new Date().toISOString(),
    list: days,
  };

  cacheSet(KEY, value, SITE.cacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeSchedule };
