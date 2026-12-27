const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml } = require('../lib/http');
const { normalizeCard, cleanText } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

const KEY = 'schedule';

// /jadwal-rilis/ — per hari: div.as-tab-content[data-day][data-date-text]
// berisi a.as-anime-card.count-me dengan info .jr-ep-text & .jr-time-val.
async function scrapeSchedule({ force = false } = {}) {
  if (!force) {
    const hit = cacheGet(KEY);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const { html, url } = await fetchHtml('/jadwal-rilis/');
  const $ = cheerio.load(html);

  const days = [];
  $('div.as-tab-content[data-day]').each((_, el) => {
    const items = [];
    $(el).find('a.as-anime-card').each((__, a) => {
      const card = normalizeCard($, a);
      if (!card) return;
      items.push({
        ...card,
        episodeInfo: cleanText($(a).find('.jr-ep-text').first().text()) || null,
        time: cleanText($(a).find('.jr-time-val').first().text()) || null,
        members: cleanText($(a).find('.members-text').first().text()) || null,
      });
    });
    if (items.length) {
      days.push({
        day: $(el).attr('data-day') || null,
        dateText: $(el).attr('data-date-text') || null,
        id: $(el).attr('id') || null,
        items,
      });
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
