const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, postForm, absoluteUrl } = require('../lib/http');
const { cleanText, findJsonLd, decodeInlineScripts, normalizeCards } = require('../lib/normalize');
const { resolveEmbedCdn } = require('../lib/embed');
const { cacheGet, cacheSet } = require('../lib/cache');

function kotakAjaxConfig(html) {
  for (const decoded of decodeInlineScripts(html, 'kotakajax')) {
    const m = decoded.match(/var\s+kotakajax\s*=\s*(\{[\s\S]*?\});/);
    if (m) {
      try {
        return JSON.parse(m[1]);
      } catch { /* coba regex nonce di bawah */ }
    }
  }
  const nonce = (html.match(/"nonce"\s*:\s*"([0-9a-f]{6,12})"/) || [])[1];
  return nonce ? { url: '/wp-admin/admin-ajax.php', nonce } : {};
}

function parseSkipData($) {
  try {
    const raw = $('#ka-episode-skip-data').first().text();
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function parseIframes(fragmentHtml) {
  const $f = cheerio.load(String(fragmentHtml || ''), null, false);
  const notice = $f('.notice-iklan').length > 0;
  const iframes = [];
  $f('iframe[src]').each((_, f) => {
    iframes.push({
      title: cleanText($f(f).attr('title')) || null,
      src: $f(f).attr('src') || null,
      loading: $f(f).attr('loading') || null,
    });
  });
  return { iframes, notice };
}

async function fetchServerEmbed({ ajaxUrl, nonce, postId, nume, serverName, referer }) {
  const { text } = await postForm(ajaxUrl, {
    action: 'player_ajax',
    post: postId,
    nume,
    serverName,
    nonce: nonce || '',
  }, { referer });
  return parseIframes(text);
}

async function scrapeEpisode(url, { force = false, server = null, resolve = false } = {}) {
  const key = `episode:${url}:${server || 'all'}:${resolve ? 'resolve' : 'plain'}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const { html, url: source } = await fetchHtml(url);
  const $ = cheerio.load(html);
  const ld = findJsonLd($, 'TVEpisode') || {};
  const cfg = kotakAjaxConfig(html);
  const ajaxUrl = cfg.url || '/wp-admin/admin-ajax.php';

  const watchMeta = $('#ka-ep-watch-meta').first();
  const postId =
    Number(watchMeta.attr('data-episode-id')) ||
    $('.ka-server-box li.kotak_player_option').first().attr('data-post') && Number($('.ka-server-box li.kotak_player_option').first().attr('data-post')) ||
    Number((($('article').first().attr('id') || '').match(/post-(\d+)/) || [])[1]) ||
    null;
  const seriesId = Number(watchMeta.attr('data-series-id')) || null;

  let history = null;
  try {
    history = JSON.parse($('#ka-episode-history-data').first().attr('data-history') || 'null');
  } catch { /* abaikan */ }

  // Tab server dari DOM: .ka-server-box li.kotak_player_option
  const tabs = [];
  $('.ka-server-box ul.tabs1.player li.kotak_player_option').each((_, el) => {
    const $el = $(el);
    tabs.push({
      nume: Number($el.attr('data-nume')) || null,
      serverName: $el.attr('data-type') || null,
      label: cleanText($el.text()) || null,
      fast: $el.attr('data-ka-fast') === '1',
      active: $el.hasClass('on'),
      embed: null,
      vid: null,
      host: null,
      hasPopupAd: false,
      cdn: null,
    });
  });

  // Cadangan bila markup tab berubah: bangun daftar server dari konfigurasi
  // kotakajax (serverNames) yang biasanya masih ada di halaman.
  if (!tabs.length && Array.isArray(cfg.serverNames) && cfg.serverNames.length) {
    cfg.serverNames.forEach((name, i) => {
      tabs.push({
        nume: i + 1,
        serverName: name,
        label: `S-${name}`,
        fast: !/streamku|ok-uhd/i.test(name),
        active: i === 0,
        embed: null,
        vid: null,
        host: null,
        hasPopupAd: false,
        cdn: null,
      });
    });
  }

  // Ambil iframe tiap server lewat AJAX, sama seperti klik tab di situs.
  // opts.server membatasi ke satu server (nama persis data-type, tak peduli huruf).
  const wanted = server ? String(server).toLowerCase() : null;
  for (const tab of tabs) {
    if (!tab.serverName) continue;
    if (wanted && tab.serverName.toLowerCase() !== wanted) continue;
    try {
      const { iframes, notice } = await fetchServerEmbed({
        ajaxUrl,
        nonce: cfg.nonce,
        postId,
        nume: tab.nume,
        serverName: tab.serverName,
        referer: source,
      });
      const frame = iframes[0];
      if (frame) {
        tab.embed = frame.src;
        tab.hasPopupAd = notice || /Server Cepat/i.test(frame.title || '');
        try {
          const u = new URL(frame.src);
          tab.host = u.host;
          tab.vid = u.searchParams.get('vid');
        } catch { /* abaikan */ }
      }
    } catch { /* server ini gagal, lanjut ke berikutnya */ }
  }

  // Resolve CDN langsung (.m3u8) dari halaman embed bila diminta.
  // resolve=true/'active' -> hanya server aktif; 'all' -> semua server yang dapat embed.
  if (resolve) {
    for (const tab of tabs) {
      if (!tab.embed) continue;
      if (resolve !== 'all' && !tab.active) continue;
      tab.cdn = await resolveEmbedCdn(tab.embed).catch(() => null);
    }
  }

  const downloads = [];
  $('.ksb-dl-links a').each((_, a) => {
    const href = absoluteUrl($(a).attr('href'));
    if (!href) return;
    const u = new URL(href);
    downloads.push({
      service: cleanText($(a).text()) || null,
      url: href,
      expires: u.searchParams.get('exp') ? Number(u.searchParams.get('exp')) : null,
    });
  });

  const specs = {};
  $('.ksb-ep-spec-item').each((_, el) => {
    const label = cleanText($(el).find('.ksb-ep-spec-label').first().text()).toLowerCase().replace(/[^\w]+/g, '_');
    const valEl = $(el).find('.ksb-ep-spec-val').first();
    const a = valEl.find('a').first();
    if (label) specs[label] = a.length ? cleanText(a.text()) : cleanText(valEl.text());
  });

  const navLinks = { prev: null, next: null, allEpisodes: null };
  $('#navigation-episode .nvs a').each((_, a) => {
    const href = absoluteUrl($(a).attr('href'));
    const text = cleanText($(a).text()).toLowerCase();
    if (text.includes('prev') || text.includes('sebelum')) navLinks.prev = href;
    else if (text.includes('next') || text.includes('berikut')) navLinks.next = href;
    else if (text.includes('all')) navLinks.allEpisodes = href;
  });
  // Cadangan bila markup #navigation-episode berubah: link teks Prev/Next
  // (pendek, khas navigasi) di mana pun pada halaman episode.
  if (!navLinks.prev || !navLinks.next || !navLinks.allEpisodes) {
    $('a[href]').each((_, a) => {
      const href = absoluteUrl($(a).attr('href'));
      if (!href || !/-episode-\d/.test(href) && !/\/anime\//.test(href)) return;
      const text = cleanText($(a).text()).toLowerCase();
      if (text.length > 30) return;
      if (!navLinks.prev && /^(prev|previous|sebelumnya)/.test(text)) navLinks.prev = href;
      else if (!navLinks.next && /^(next|berikutnya)/.test(text)) navLinks.next = href;
      else if (!navLinks.allEpisodes && /all episode|daftar episode|semua episode/.test(text)) navLinks.allEpisodes = href;
    });
  }
  const epRef = (u) => {
    if (!u) return { slug: null, episodeNumber: null };
    const slug = (String(u).match(/\/([^/?#]+)\/?$/) || [])[1] || null;
    const num = slug ? (slug.match(/-episode-(\d+)$/) || [])[1] : null;
    return { slug, episodeNumber: num ? Number(num) : null };
  };
  const prevRef = epRef(navLinks.prev);
  const nextRef = epRef(navLinks.next);

  const skip = parseSkipData($);

  const value = {
    source,
    scrapedAt: new Date().toISOString(),
    title: ld.name || cleanText($('.entry-title').first().text()) || null,
    episodeNumber: ld.episodeNumber ? Number(ld.episodeNumber) : history?.episodeNumber ? Number(history.episodeNumber) : null,
    url: ld.url || source,
    publishedAt: ld.datePublished || null,
    description: ld.description || null,
    genres: ld.genre || history?.genres || [],
    poster: ld.image?.url || history?.poster || $('meta[property="og:image"]').attr('content') || null,
    thumb: $('meta[property="og:image"]').attr('content') || null,
    series: {
      id: seriesId || (history?.seriesId ? Number(history.seriesId) : null),
      title: history?.seriesTitle || ld.partOfSeries?.name || null,
      url: history?.seriesUrl || ld.partOfSeries?.url || null,
    },
    specs,
    status: cleanText($('.ksb-ep-info-status').first().text()) || null,
    navigation: {
      ...navLinks,
      prevSlug: prevRef.slug,
      prevEpisode: prevRef.episodeNumber,
      nextSlug: nextRef.slug,
      nextEpisode: nextRef.episodeNumber,
    },
    player: {
      ajax: { endpoint: absoluteUrl(ajaxUrl, source), nonce: cfg.nonce || null, autoload: cfg.autoload || null },
      postId,
      loadingText: cfg.loading || 'Menyiapkan server',
      emptyText: cfg.emptyText || 'Server tidak tersedia',
      servers: tabs,
    },
    // Timer skip OP/ED/recap untuk player di web kamu (sumber: #ka-episode-skip-data)
    skip: skip
      ? {
          episodeId: skip.episodeId,
          malId: skip.malId,
          ep: skip.ep,
          source: skip.source,
          segments: skip.segments || {},
          needsFetch: skip.needsFetch,
          restBase: skip.restBase,
        }
      : null,
    downloads,
    recommended: normalizeCards($, '#recommended-series'),
  };

  cacheSet(key, value, SITE.episodeCacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeEpisode, parseIframes };
