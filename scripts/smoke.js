// Smoke test live: npm run smoke
// Boleh diatur: SMOKE_SLUG=<slug-anime> UNTUK_DETAIL
process.env.THROTTLE_MS = process.env.THROTTLE_MS || '80';

const { scrapeHome } = require('../src/scrape/gtz.home');
const { scrapeCatalog } = require('../src/scrape/gtz.catalog');
const { scrapeDetail } = require('../src/scrape/gtz.detail');
const { scrapeEpisode } = require('../src/scrape/gtz.episode');

const SLUG = process.env.SMOKE_SLUG || 'kyouran-reijou-nia-liston-byoujaku-reijou-ni-tensei-shita-kamigoroshi-no-bujin-no-karei-naru-musouroku';

function assert(cond, msg) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) process.exitCode = 1;
}

(async () => {
  const h1 = await scrapeHome(1, { force: true });
  assert(h1.list.length === 20, `home p1 = 20 item (dapat ${h1.list.length})`);
  assert(h1.sections.topRating.length > 0, `home topRating terisi (${h1.sections.topRating.length})`);

  const h2 = await scrapeHome(2, { force: true });
  assert(h2.list.length === 20, `home p2 = 20 item (dapat ${h2.list.length})`);
  assert(h2.list[0]?.slug !== h1.list[0]?.slug, 'home p2 BEDA dari p1 (LoadMore AJAX bekerja)');

  const c1 = await scrapeCatalog(1, { force: true });
  assert(c1.list.length === 20 && c1.totalPages > 1, `catalog p1 20 item, totalPages=${c1.totalPages}`);

  const det = await scrapeDetail(`https://s13.nontonanimeid.boats/anime/${SLUG}/`, { force: true });
  assert(!!det.title && det.episodes.length > 0, `detail "${det.title}" episode=${det.episodes.length}`);

  const bc = await scrapeDetail('https://s13.nontonanimeid.boats/anime/black-clover-2nd-season/', { force: true });
  assert(bc.episodes.length === 13 && bc.rating === 8.9, `detail Black Clover: eps=${bc.episodes.length} rating=${bc.rating} (kasus 502 dulu)`);

  const fr = await scrapeDetail('https://s13.nontonanimeid.boats/anime/sousou-no-frieren/', { force: true });
  assert(fr.episodes.length === 28 && fr.episodes[0].episode === 1, `detail Frieren seri panjang: eps=${fr.episodes.length} (LoadMore episode bekerja)`);

  const { scrapeGenres, scrapeGenre } = require('../src/scrape/gtz.genre');
  const gl = await scrapeGenres({ force: true });
  assert(gl.list.length >= 70 && gl.list.find((g) => g.slug === 'action')?.totalSeries > 1000, `genres list=${gl.list.length} (action totalSeries=${gl.list.find((g) => g.slug === 'action')?.totalSeries})`);
  const ga1 = await scrapeGenre('action', 1, { force: true });
  const ga2 = await scrapeGenre('Action', 2, { force: true });
  assert(ga1.list.length === 20 && ga1.totalPages > 1 && ga1.list[0].slug !== ga2.list[0].slug, `genre action p1/p2 beda, totalPages=${ga1.totalPages}`);

  const { scrapeSearch } = require('../src/scrape/gtz.search');
  const s1 = await scrapeSearch('Naruto', 1, { force: true, perPage: 5 });
  const s2 = await scrapeSearch('Naruto', 2, { perPage: 5 });
  assert(
    s1.list.length === 5 && s2.list.length === 5 && s1.totalItems > 5 && s1.list[0].slug !== s2.list[0].slug,
    `search Naruto per_page=5: total=${s1.totalItems} halaman=${s1.totalPages}, p1/p2 beda`
  );

  // SSRF guard: URL liar dari HTML sumber tidak boleh di-fetch.
  const { assertAllowedUrl } = require('../src/lib/http');
  const blocked = (u) => { try { assertAllowedUrl(u); return false; } catch { return true; } };
  assert(
    blocked('http://169.254.169.254/latest/meta-data/')
      && blocked('https://evil.example/phish')
      && !blocked('https://s1.kotakanimeid.link/video-embed/?vid=x'),
    'SSRF guard: metadata/evil ditolak, host embed resmi tetap boleh'
  );

  const ep = await scrapeEpisode(`https://s13.nontonanimeid.boats/${SLUG}-episode-1/`, { force: true });
  const servers = ep.player.servers;
  assert(servers.length >= 1 && servers.every((s) => s.embed), `episode servers=${servers.length}, semua ada embed`);
  assert(
    ep.navigation.prev === null && /-episode-2\/$/.test(ep.navigation.next || '') && ep.navigation.nextEpisode === 2,
    `navigasi episode 1: prev=null, next=${ep.navigation.nextSlug || ep.navigation.next}`
  );

  const epr = await scrapeEpisode(`https://s13.nontonanimeid.boats/${SLUG}-episode-1/`, { force: true, resolve: 'active' });
  const active = epr.player.servers.find((s) => s.active);
  assert(!!active?.cdn?.master, `resolve CDN aktif: ${active?.cdn?.master || '-'}`);
  console.log(`      varian: ${(active?.cdn?.variants || []).map((v) => v.quality).join(', ')}`);

  console.log(process.exitCode ? '\nADA YANG GAGAL' : '\nSEMUA LULUS');
})().catch((e) => {
  console.error('SMOKE ERROR', e.stack || e);
  process.exit(1);
});
