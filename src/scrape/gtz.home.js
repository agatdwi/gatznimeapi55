const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, postForm } = require('../lib/http');
const { normalizeCards, postIdsFrom, cleanText, decodeInlineScripts } = require('../lib/normalize');
const { cacheGet, cacheSet } = require('../lib/cache');

const PER_PAGE = SITE.homePerPage || 20;
let baseCache = null; // { ids, items, nonce, ajaxurl, sections, promise }

function loadmoreParams(html) {
  for (const decoded of decodeInlineScripts(html, 'misha_loadmore_params')) {
    const nonce = (decoded.match(/"nonce"\s*:\s*"([^"]+)"/) || [])[1];
    const ajaxurl = (decoded.match(/"ajaxurl"\s*:\s*"([^"]+)"/) || [])[1];
    if (nonce) return { nonce, ajaxurl: ajaxurl || '/wp-admin/admin-ajax.php' };
  }
  return { nonce: null, ajaxurl: '/wp-admin/admin-ajax.php' };
}

function sidebarList($, headingIncludes) {
  let result = [];
  $('.side').each((_, el) => {
    const heading = cleanText($(el).find('.sidebar-title').first().text()).toLowerCase();
    if (!heading.includes(headingIncludes)) return;
    result = normalizeCards($, el);
    if (!result.length) {
      // ul.latestepisodes versi ringkas: .lefts = judul, .video = "# 28"
      $(el).find('ul.latestepisodes li a').each((__, a) => {
        const href = $(a).attr('href');
        const m = String(href || '').match(/\/anime\/([^/?#]+)\/?$/);
        if (!m) return;
        const title = cleanText($(a).find('.lefts').first().text());
        const epText = cleanText($(a).find('.video').first().text());
        result.push({
          slug: m[1],
          title,
          titleEn: null,
          titleJp: null,
          url: href,
          image: null,
          rating: null,
          type: null,
          season: null,
          status: null,
          episodesText: epText || null,
          episodeCount: epText ? Number((epText.match(/\d+/) || [])[0]) || null : null,
          totalEpisodes: null,
          completed: null,
          genres: [],
          synopsis: null,
          seriesId: null,
          rarity: null,
        });
      });
    }
  });
  return result;
}

async function loadBase(force = false) {
  if (!force && baseCache && !baseCache.promise) return baseCache;
  if (!force && baseCache?.promise) return baseCache.promise;

  const promise = (async () => {
    const { html, url } = await fetchHtml('/');
    const $ = cheerio.load(html);
    const wrap = $('#postbaru .misha_posts_wrap').first();
    const state = {
      source: url,
      items: normalizeCards($, wrap.length ? wrap : 'body'),
      ids: postIdsFrom($, wrap.length ? wrap : 'body'),
      ...loadmoreParams(html),
      sections: {
        topRating: sidebarList($, 'top rating'),
        popularFall: sidebarList($, 'series popular'),
        latestEpisodes: [],
      },
    };
    // Sidebar "Episode Terbaru" isinya link episode (bukan /anime/), ambil manual
    const latest = [];
    $('.side ul.latestepisodes li a[href*="-episode-"]').each((_, a) => {
      const href = $(a).attr('href');
      const num = (String(href).match(/-episode-(\d+)\//) || [])[1];
      latest.push({
        title: cleanText($(a).find('.lefts').first().text()) || null,
        episode: num ? Number(num) : null,
        url: href,
      });
    });
    state.sections.latestEpisodes = latest;
    baseCache = state;
    return state;
  })();

  baseCache = { promise };
  try {
    return await promise;
  } catch (e) {
    baseCache = null;
    throw e;
  }
}

// Satu chunk = PER_PAGE item. Chunk 1 dari HTML home; chunk berikutnya
// dari AJAX action=loadmore (offset + displayed_posts[]), sama seperti
// tombol "Load More" di situsnya. /page/2/ TIDAK dipakai karena isinya
// sama persis dengan halaman 1.
async function getChunk(page, { force = false } = {}) {
  const key = `home:chunk:${page}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return hit.value;
  }

  const base = await loadBase(force);
  let chunk;
  if (page <= 1) {
    chunk = { items: base.items, ids: base.ids, hasNextPage: true };
  } else {
    // Kumpulkan semua id dari chunk-chunk sebelumnya
    const prevIds = [];
    for (let p = 1; p < page; p++) {
      const prev = await getChunk(p, { force });
      prevIds.push(...prev.ids);
    }

    const { text } = await postForm(base.ajaxurl, {
      action: 'loadmore',
      nonce: base.nonce || '',
      offset: prevIds.length,
      'displayed_posts[]': prevIds,
    });

    if (!text || !text.trim() || text.trim() === '0') {
      chunk = { items: [], ids: [], hasNextPage: false };
    } else {
      const $frag = cheerio.load(text, null, false);
      chunk = {
        items: normalizeCards($frag, 'body'),
        ids: postIdsFrom($frag, 'body'),
        hasNextPage: true,
      };
    }
  }

  cacheSet(key, chunk, SITE.cacheTtlMs, SITE.cacheMax);
  return chunk;
}

async function scrapeHome(page = 1, { force = false, perPage } = {}) {
  const p = Math.max(1, Number(page) || 1);
  const base = await loadBase(force);
  const chunk = await getChunk(p, { force });

  let list = chunk.items;
  if (perPage) list = list.slice(0, Math.max(1, Number(perPage) || PER_PAGE));

  // Intip chunk berikutnya untuk hasNextPage yang benar (hasilnya ter-cache
  // sebagai chunk berikutnya, jadi tidak mubazir).
  let hasNextPage = false;
  try {
    const next = await getChunk(p + 1, { force });
    hasNextPage = next.items.length > 0;
  } catch { /* biarkan false bila AJAX gagal */ }

  return {
    source: base.source,
    scrapedAt: new Date().toISOString(),
    page: p,
    perPage: list.length,
    list,
    sections: {
      latest: chunk.items,
      topRating: base.sections.topRating,
      popularFall: base.sections.popularFall,
      latestEpisodes: base.sections.latestEpisodes,
    },
    hasNextPage,
    nextPage: hasNextPage ? p + 1 : null,
    prevPage: p > 1 ? p - 1 : null,
  };
}

module.exports = { scrapeHome, getChunk, loadBase, PER_PAGE };
