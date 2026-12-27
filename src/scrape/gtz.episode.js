const cheerio = require('cheerio');
const { SITE } = require('../config');
const { fetchHtml, absoluteUrl } = require('../lib/http');
const { cleanText, findJsonLd, normalizeCards, parseInfoBox, pickImage, taxonomyLinks } = require('../lib/normalize');
const { resolveEmbedCdn } = require('../lib/embed');
const { cacheGet, cacheSet } = require('../lib/cache');

// Halaman episode theme animestream (v10.hidoristream.online):
//   URL: /<slug>-episode-<n>-subtitle-indonesia/  (film/spesial bisa root post)
//   - #embed_holder iframe          : embed default (server pertama)
//   - select.mirror option[value]   : base64(HTML) per server —
//       bisa <iframe src=...> atau <video><source src=...mp4></video>
//   - .naveps .nvs a / .nolink      : Prev / Semua Episode / Next
//   - .mctnx .soraurlx              : grup download per resolusi (strong) + a
//   - bixbox "Episode Lainnya"      : daftar episode lain
//   - bixbox "Rekomendasi Series"   : rekomendasi
//   - .infox                         : info seri (sama seperti halaman detail)

function decodeMirror(value) {
  try {
    return Buffer.from(String(value), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function parseMirrorHtml(html) {
  const $f = cheerio.load(String(html || ''), null, false);
  const iframe = $f('iframe').first();
  if (iframe.length) {
    return {
      type: 'iframe',
      embed: iframe.attr('src') || null,
      directUrl: null,
      width: iframe.attr('width') || null,
      height: iframe.attr('height') || null,
    };
  }
  const video = $f('video').first();
  const source = video.find('source').first();
  const src = source.attr('src') || video.attr('src') || null;
  if (src) {
    return {
      type: 'video',
      embed: null,
      directUrl: src,
      width: video.attr('width') || null,
      height: video.attr('height') || null,
      mime: source.attr('type') || null,
    };
  }
  return { type: 'unknown', embed: null, directUrl: null };
}

function parseServers($) {
  const servers = [];
  const mainEmbed = absoluteUrl($('#embed_holder iframe').first().attr('src'));
  let firstValid = -1;

  $('select.mirror option').each((_, opt) => {
    const $opt = $(opt);
    const raw = $opt.attr('value');
    if (!raw || !String(raw).trim()) return;
    const decoded = decodeMirror(raw);
    if (!decoded.trim()) return;
    const parsed = parseMirrorHtml(decoded);
    if (!parsed.embed && !parsed.directUrl) return;
    const label = cleanText($opt.text()) || `Server ${servers.length + 1}`;
    if (firstValid < 0) firstValid = servers.length;
    servers.push({
      serverName: label,
      label,
      name: label,
      type: parsed.type,
      embed: parsed.embed,
      directUrl: parsed.directUrl,
      width: parsed.width,
      height: parsed.height,
      mime: parsed.mime || null,
      host: (() => {
        try {
          return new URL(parsed.embed || parsed.directUrl).host;
        } catch {
          return null;
        }
      })(),
      vid: null,
      fast: null,
      active: false,
      hasPopupAd: false,
      cdn: null,
    });
  });

  // Tandai server aktif: yang embed-nya sama dengan #embed_holder, atau server
  // valid pertama bila embed default tidak ada.
  if (servers.length) {
    const match = mainEmbed ? servers.find((s) => s.embed === mainEmbed) : null;
    if (match) match.active = true;
    else if (firstValid >= 0) servers[firstValid].active = true;
  } else if (mainEmbed) {
    // Cadangan bila select.mirror hilang: minimal iframe default tetap ada.
    servers.push({
      serverName: 'default',
      label: 'default',
      name: 'default',
      type: 'iframe',
      embed: mainEmbed,
      directUrl: null,
      width: null,
      height: null,
      mime: null,
      host: (() => {
        try {
          return new URL(mainEmbed).host;
        } catch {
          return null;
        }
      })(),
      vid: null,
      fast: null,
      active: true,
      hasPopupAd: false,
      cdn: null,
    });
  }
  return servers;
}

function parseDownloads($) {
  const flat = [];
  const grouped = [];
  $('.mctnx .soraurlx, .soraurlx').each((_, group) => {
    const $g = $(group);
    const quality = cleanText($g.find('strong').first().text()) || null;
    const links = [];
    $g.find('a[href]').each((__, a) => {
      const href = absoluteUrl($(a).attr('href'));
      if (!href) return;
      const service = cleanText($(a).text()) || null;
      const item = { quality, service, url: href, expires: null };
      links.push(item);
      flat.push(item);
    });
    if (links.length) grouped.push({ quality, links });
  });
  return { flat, grouped };
}

function navMeta(u) {
  if (!u) return { slug: null, episodeNumber: null };
  const slug = (String(u).match(/\/([^/?#]+)\/?$/) || [])[1] || null;
  const num = slug ? (slug.match(/-episode-([\d.]+)/i) || [])[1] : null;
  return { slug, episodeNumber: num ? Number(num) : null };
}

function parseNavigation($) {
  const nav = { prev: null, next: null, allEpisodes: null };
  $('.naveps .nvs a[href]').each((_, a) => {
    const href = absoluteUrl($(a).attr('href'));
    if (!href) return;
    const text = cleanText($(a).text()).toLowerCase();
    if (text.includes('prev') || text.includes('sebelum')) nav.prev = href;
    else if (text.includes('next') || text.includes('berikut')) nav.next = href;
    else if (text.includes('episode') || text.includes('all')) nav.allEpisodes = href;
  });
  // Cadangan bila markup .naveps berubah.
  if (!nav.prev || !nav.next) {
    $('a[href]').each((_, a) => {
      const text = cleanText($(a).text()).toLowerCase();
      if (text.length > 25) return;
      const href = absoluteUrl($(a).attr('href'));
      if (!href) return;
      if (!nav.prev && /^(prev|previous|sebelumnya)/.test(text)) nav.prev = href;
      else if (!nav.next && /^(next|berikutnya)/.test(text)) nav.next = href;
    });
  }
  const prevRef = navMeta(nav.prev);
  const nextRef = navMeta(nav.next);
  return {
    ...nav,
    prevSlug: prevRef.slug,
    prevEpisode: prevRef.episodeNumber,
    nextSlug: nextRef.slug,
    nextEpisode: nextRef.episodeNumber,
  };
}

function boxesByHeading($, re) {
  let out = [];
  $('.bixbox').each((_, box) => {
    if (out.length) return;
    const heading = cleanText($(box).find('h2, h3').first().text());
    if (!re.test(heading)) return;
    const $grid = $(box).find('.listupd').length ? $(box).find('.listupd') : $(box);
    out = normalizeCards($, $grid);
  });
  return out;
}

async function scrapeEpisode(url, { force = false, server = null, resolve = false } = {}) {
  const key = `episode:${url}:${server ? String(server).toLowerCase() : 'all'}:${resolve ? 'resolve' : 'plain'}`;
  if (!force) {
    const hit = cacheGet(key);
    if (hit) return { ...hit.value, cached: hit.fresh };
  }

  const { html, url: source } = await fetchHtml(url);
  const $ = cheerio.load(html);
  const ld = findJsonLd($, 'Article') || findJsonLd($, 'TVEpisode') || {};
  const info = parseInfoBox($);

  const title =
    cleanText($('.entry-title').first().text()) ||
    cleanText($('h1').first().text()) ||
    ld.headline ||
    null;

  const episodeNumber = (() => {
    const fromTitle = title && title.match(/Episode\s+([\d.]+)/i);
    if (fromTitle) return Number(fromTitle[1]);
    const fromUrl = String(source).match(/-episode-([\d.]+)/i);
    return fromUrl ? Number(fromUrl[1]) : null;
  })();

  const $thumb = $('.thumb').first();
  const poster =
    absoluteUrl(pickImage($, $thumb, $thumb)) ||
    $('meta[property="og:image"]').attr('content') ||
    null;

  const seriesUrl = absoluteUrl($('.naveps .nvsc a').first().attr('href'));
  const seriesTitle =
    cleanText($('.infox h2[itemprop="partOfSeries"]').first().text()) ||
    cleanText($('.infox h2').first().text()) ||
    ld.partOfSeries?.name ||
    null;

  const description =
    cleanText($('.entry-content[itemprop="description"]').first().text()) ||
    cleanText($('.entry-content').first().text()) ||
    ld.description ||
    null;

  // Server video
  let servers = parseServers($);
  const wanted = server ? String(server).toLowerCase() : null;
  if (wanted) servers = servers.filter((s) => String(s.serverName || '').toLowerCase() === wanted);

  // Resolve direct URL dari halaman embed bila diminta (best-effort; theme
  // hidoristream mengobfuskasi player sehingga bisa saja null — iframe/directUrl
  // tetap bisa dipakai).
  if (resolve) {
    for (const s of servers) {
      if (s.directUrl) {
        s.cdn = {
          videoId: null,
          title: null,
          sources: [{ label: 'DIRECT', type: s.mime || 'video/mp4', file: s.directUrl }],
          master: s.directUrl,
          variants: [],
          cdn: { host: s.host, token: null, expiryEpoch: null, streamId: null },
        };
        continue;
      }
      if (!s.embed) continue;
      if (resolve !== 'all' && !s.active) continue;
      s.cdn = await resolveEmbedCdn(s.embed).catch(() => null);
    }
  }

  const downloads = parseDownloads($);
  const navigation = parseNavigation($);
  const relatedEpisodes = boxesByHeading($, /episode lainnya/i);
  const recommended = boxesByHeading($, /rekomendasi|recommend|related/i);

  const value = {
    source,
    url: ld.url || source,
    scrapedAt: new Date().toISOString(),
    title,
    episodeNumber,
    publishedAt: ld.datePublished || null,
    description,
    genres: info.genres,
    poster,
    thumb: $('meta[property="og:image"]').attr('content') || poster,
    rating: info.rating,
    series: {
      id: null,
      title: seriesTitle,
      url: seriesUrl,
    },
    specs: {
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
    status: info.players.status || null,
    season: info.players.season || null,
    type: info.players.type || null,
    studio: info.players.studio || null,
    navigation,
    player: {
      ajax: null,
      postId: null,
      loadingText: null,
      emptyText: null,
      note: 'Theme hidoristream: daftar server ada di select.mirror (base64) pada halaman episode.',
      servers,
    },
    skip: null,
    downloads: downloads.flat,
    downloadGroups: downloads.grouped,
    relatedEpisodes,
    recommended,
    taxonomy: taxonomyLinks($),
  };

  cacheSet(key, value, SITE.episodeCacheTtlMs, SITE.cacheMax);
  return { ...value, cached: false };
}

module.exports = { scrapeEpisode, parseMirrorHtml, parseServers, parseDownloads, parseNavigation };
