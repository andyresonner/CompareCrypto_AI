// Runs after `vite build`: writes a real HTML file per public route (content, title, meta,
// canonical) so crawlers see each page without running JavaScript, and generates sitemap.xml.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { App, routeMeta, SITE_URL, allArticleCards, COURSES } from "../src/app.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

function loadEnv() {
  const env = { ...process.env };
  try {
    for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
    }
  } catch {}
  return env;
}

async function fetchArticles(env) {
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(
      `${url}/rest/v1/blog_posts?select=slug,title,deck,sponsor,hero_image,stats,sections,created_at&published=eq.true&order=created_at.desc`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: ctrl.signal }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    console.warn(`[prerender] could not fetch articles (${e.message}); using built-in articles only`);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const esc = (s) => String(s ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const env = loadEnv();
const rows = await fetchArticles(env);
const articles = {};
const articleList = [];
for (const p of rows) {
  articles[p.slug] = { title: p.title, deck: p.deck, sponsor: p.sponsor, heroImage: p.hero_image, stats: p.stats || [], sections: p.sections || [], date: p.created_at };
  articleList.push({ slug: p.slug, title: p.title, deck: p.deck, img: p.hero_image });
}

const baseState = {
  route: "compare", lang: "en", mode: "assets", selected: [], lastQuery: "BTC", lastCompareResult: null,
  compareLoading: false, usage: { used: 0, freeLimit: 3 }, lifetimeCompares: 0, savedViews: [],
  streak: { days: 0, best: 0, lastDayKey: "" }, firstCompareDone: false, user: null, trialUntil: null,
  alertCredits: 0, _authMode: "login", pulseMode: "market", referralCode: "", referralCount: 0,
  referralUnlocked: false, billingPlan: null, watchlist: [], articles, articleList, articlesLoaded: true,
};

const staticRoutes = ["compare", "pricing", "courses", ...COURSES.map((c) => `courses/${c.slug}`), "waitlist", "intel", "about", "privacy", "terms", "disclaimer", "contact", "es-compare", "es-pricing", "es-learn", "es-waitlist"];
const tempState = { ...baseState };
const routes = [...staticRoutes, ...allArticleCards(tempState).map((a) => `intel/${a.slug}`)];

const template = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const today = new Date().toISOString().slice(0, 10);
const sitemap = [];
let ok = 0;

for (const route of routes) {
  const state = { ...baseState, route, lang: route.startsWith("es-") ? "es" : "en" };
  let html;
  try {
    html = App(state);
  } catch (e) {
    console.warn(`[prerender] skipped /${route}: ${e.message}`);
    continue;
  }
  const m = routeMeta(route, state);
  const url = `${SITE_URL}${m.path === "/" ? "" : m.path}`;
  const slug = route.startsWith("intel/") ? route.slice(6) : null;
  const art = slug ? articles[slug] : null;
  const imgUrl = m.image ? (/^https?:/.test(m.image) ? m.image : SITE_URL + m.image) : "";
  const ld = [];
  if (art) {
    const sectionImgs = (art.sections || []).map((x) => x.img).filter((x) => x && !/\.svg/i.test(x));
    ld.push({
      "@context": "https://schema.org", "@type": "Article",
      headline: art.title, description: m.description, mainEntityOfPage: url,
      image: [imgUrl, ...sectionImgs.map((x) => SITE_URL + x)].filter(Boolean),
      ...(art.date ? { datePublished: art.date, dateModified: art.date } : {}),
      author: { "@type": "Organization", name: "CompareCrypto.ai Research", url: SITE_URL },
      publisher: { "@type": "Organization", name: "CompareCrypto.ai", url: SITE_URL },
    });
    ld.push({
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Intel", item: `${SITE_URL}/intel` },
        { "@type": "ListItem", position: 3, name: art.title, item: url },
      ],
    });
  } else if (route.startsWith("courses/")) {
    const c = COURSES.find((x) => `courses/${x.slug}` === route);
    if (c) ld.push({
      "@context": "https://schema.org", "@type": "Course",
      name: c.title, description: c.tagline, url, image: SITE_URL + c.hero,
      educationalLevel: c.levelName,
      provider: { "@type": "Organization", name: "CompareCrypto.ai", sameAs: SITE_URL },
      syllabusSections: c.modules.map((m) => ({ "@type": "Syllabus", name: m.t, description: m.l.join(", ") })),
    });
  } else if (route === "compare") {
    ld.push({ "@context": "https://schema.org", "@type": "WebSite", name: "CompareCrypto.ai", url: SITE_URL });
  }
  const head = [
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="${art ? "article" : "website"}" />`,
    `<meta property="og:site_name" content="CompareCrypto.ai" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    imgUrl ? `<meta property="og:image" content="${esc(imgUrl)}" />` : "",
    art?.date ? `<meta property="article:published_time" content="${esc(art.date)}" />` : "",
    `<meta name="twitter:card" content="${imgUrl ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${esc(m.title)}" />`,
    `<meta name="twitter:description" content="${esc(m.description)}" />`,
    imgUrl ? `<meta name="twitter:image" content="${esc(imgUrl)}" />` : "",
    ...ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replaceAll("<", "\\u003c")}</script>`),
  ].filter(Boolean).join("\n    ");

  let out = template
    .replace(/<title>.*?<\/title>/, `<title>${esc(m.title)}</title>`)
    .replace("</head>", `    ${head}\n  </head>`)
    .replace('<div id="app"></div>', `<div id="app">${html}</div>`);
  if (state.lang === "es") out = out.replace('<html lang="en">', '<html lang="es">');

  const file = route === "compare" ? path.join(dist, "index.html") : path.join(dist, route, "index.html");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out);
  if (route === "compare") {
    fs.mkdirSync(path.join(dist, "compare"), { recursive: true });
    fs.writeFileSync(path.join(dist, "compare", "index.html"), out);
  }
  const imgs = art ? [art.heroImage, ...(art.sections || []).map((x) => x.img)].filter((x) => x && !/\.svg/i.test(x)) : [];
  const imgXml = imgs.map((x) => `<image:image><image:loc>${esc(/^https?:/.test(x) ? x : SITE_URL + x)}</image:loc></image:image>`).join("");
  const lastmod = art?.date ? String(art.date).slice(0, 10) : today;
  sitemap.push(`  <url><loc>${esc(url)}</loc><lastmod>${lastmod}</lastmod>${imgXml}</url>`);
  ok++;
}

// Real 404 page: Vercel serves dist/404.html with a 404 status for unknown addresses.
fs.writeFileSync(
  path.join(dist, "404.html"),
  template
    .replace(/<title>.*?<\/title>/, "<title>Page not found | CompareCrypto.ai</title>")
    .replace("</head>", '    <meta name="robots" content="noindex" />\n  </head>')
    .replace(/\s*<script async src="https:\/\/pagead2[^>]*><\/script>/, "")
    .replace('<div id="app"></div>', `<div id="app">${App({ ...baseState, route: "not-found" })}</div>`)
);

fs.writeFileSync(
  path.join(dist, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${sitemap.join("\n")}\n</urlset>\n`
);
console.log(`[prerender] wrote ${ok}/${routes.length} pages (${articleList.length} articles from Supabase) + sitemap.xml`);
