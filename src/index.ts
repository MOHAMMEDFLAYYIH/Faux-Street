import { Hono } from "hono";
import { cors } from "hono/cors";
import { generateSatire } from "./generate";
import { fetchAllNews, categorize } from "./rss";
import type { Env, Article } from "./types";

const app = new Hono<{ Bindings: Env }>();
app.use("/api/*", cors());

const PAGE_SIZE = 10;

app.get("/api/info", (c) => c.json({
  name: c.env.SITE_NAME,
  tagline: c.env.SITE_TAGLINE,
  version: "1.0.0",
}));

// ─── Live market data from Yahoo Finance ───
const SYMBOLS = [
  { name: "DJIA", yahoo: "^DJI", fmt: (v: number) => v.toFixed(2) },
  { name: "S&P 500", yahoo: "^GSPC", fmt: (v: number) => v.toFixed(2) },
  { name: "Nasdaq", yahoo: "^IXIC", fmt: (v: number) => v.toFixed(2) },
  { name: "U.S. 10 Yr", yahoo: "^TNX", fmt: (v: number) => v.toFixed(3) + "%" },
  { name: "Bitcoin", yahoo: "BTC-USD", fmt: (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 }) },
  { name: "Crude Oil", yahoo: "CL=F", fmt: (v: number) => "$" + v.toFixed(2) },
];

interface MarketData {
  name: string;
  value: string;
  change: string;
  pctChange: string;
  direction: "up" | "down" | "neutral";
}

app.get("/api/markets", async (c) => {
  const results = await Promise.allSettled(
    SYMBOLS.map(async (s) => {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.yahoo)}?interval=1d&range=1d`;
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ReconNews/1.0)" },
      });
      if (!res.ok) throw new Error(`Yahoo returned ${res.status}`);
      const data: any = await res.json();
      const meta = data.chart?.result?.[0]?.meta;
      if (!meta) throw new Error("Invalid response");
      const current = meta.regularMarketPrice as number;
      const prev = meta.chartPreviousClose as number;
      const change = current - prev;
      const pct = (change / prev) * 100;
      return {
        name: s.name,
        value: s.fmt(current),
        change: (change >= 0 ? "+" : "") + change.toFixed(2),
        pctChange: (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%",
        direction: change > 0 ? "up" : change < 0 ? "down" : "neutral",
      } as MarketData;
    })
  );

  const markets: MarketData[] = [];
  for (const r of results) {
    if (r.status === "fulfilled") markets.push(r.value);
  }

  return c.json({ success: true, markets });
});

// ─── Refresh: batch process 3 at a time, retry failed items ───
app.post("/api/refresh", async (c) => {
  try {
    const news = await fetchAllNews();
    const topNews = news.slice(0, 21);
    const generated: Article[] = [];
    const failed: typeof topNews = [];

    // Process in batches of 3, retry failed items
    for (let retry = 0; retry < 2; retry++) {
      const toProcess = retry === 0 ? topNews : failed;
      if (toProcess.length === 0) break;
      if (retry > 0) failed.length = 0;

      for (let i = 0; i < toProcess.length; i += 3) {
        const batch = toProcess.slice(i, i + 3);
        const results = await Promise.allSettled(
          batch.map(async (item) => {
            if (!item.title || item.title === "Here's the latest." || item.title.startsWith("<")) return null;
            const cat = categorize(item.title, item.description, item.category);
            const article = await generateSatire(
              c.env.AI, item.title, item.description || item.title,
              item.link, cat, item.published, c.env.SITE_NAME,
              c.env.GROQ_API_KEY, c.env.GOOGLE_API_KEY, c.env.PEXELS_API_KEY,
            );
            const existing = await c.env.ARTICLES_KV.get(article.id);
            if (!existing) {
              await c.env.ARTICLES_KV.put(article.id, JSON.stringify(article));
              return article;
            }
            return null;
          })
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value) {
            generated.push(r.value);
          } else if (retry === 0 && r.status === "rejected") {
            failed.push(batch[results.indexOf(r)]);
          }
        }
      }
    }

    await c.env.QUEUE_KV.put("last_refresh", new Date().toISOString());
    return c.json({ success: true, count: generated.length, retried: failed.length });
  } catch (err) {
    return c.json({ success: false, error: err instanceof Error ? err.message : "Error" }, 500);
  }
});

// ─── Paginated articles list ───
app.get("/api/articles", async (c) => {
  const page = Math.max(1, parseInt(c.req.query("page") || "1"));
  const list = await c.env.ARTICLES_KV.list();
  const articles: Article[] = [];

  for (const key of list.keys) {
    if (key.name === "last_refresh" || key.name === "raw_news" || key.name.startsWith("contact_")) continue;
    const val = await c.env.ARTICLES_KV.get(key.name);
    if (val) {
      try { articles.push(JSON.parse(val)); } catch {}
    }
  }

  articles.sort((a, b) => new Date(b.published).getTime() - new Date(a.published).getTime());
  const total = articles.length;
  const start = (page - 1) * PAGE_SIZE;
  const paged = articles.slice(start, start + PAGE_SIZE);

  return c.json({
    success: true,
    articles: paged,
    count: paged.length,
    total,
    page,
    totalPages: Math.ceil(total / PAGE_SIZE),
  });
});

// ─── Single article ───
app.get("/api/articles/:id", async (c) => {
  const val = await c.env.ARTICLES_KV.get(c.req.param("id"));
  if (!val) return c.json({ success: false, error: "Not found" }, 404);
  return c.json({ success: true, article: JSON.parse(val) });
});

// ─── Category with pagination ───
app.get("/api/category/:cat", async (c) => {
  const cat = c.req.param("cat").toLowerCase();
  const page = Math.max(1, parseInt(c.req.query("page") || "1"));
  const list = await c.env.ARTICLES_KV.list();
  const articles: Article[] = [];

  for (const key of list.keys) {
    if (key.name === "last_refresh" || key.name === "raw_news" || key.name.startsWith("contact_")) continue;
    const val = await c.env.ARTICLES_KV.get(key.name);
    if (val) {
      try {
        const a: Article = JSON.parse(val);
        if (a.category === cat) articles.push(a);
      } catch {}
    }
  }

  articles.sort((a, b) => new Date(b.published).getTime() - new Date(a.published).getTime());
  const total = articles.length;
  const start = (page - 1) * PAGE_SIZE;
  const paged = articles.slice(start, start + PAGE_SIZE);

  return c.json({ success: true, articles: paged, count: paged.length, total, page, totalPages: Math.ceil(total / PAGE_SIZE) });
});

// ─── Search ───
app.get("/api/search", async (c) => {
  const q = c.req.query("q")?.toLowerCase() || "";
  if (!q) return c.json({ success: true, articles: [], count: 0 });

  const list = await c.env.ARTICLES_KV.list();
  const articles: Article[] = [];

  for (const key of list.keys) {
    if (key.name === "last_refresh" || key.name === "raw_news" || key.name.startsWith("contact_")) continue;
    const val = await c.env.ARTICLES_KV.get(key.name);
    if (val) {
      try {
        const a: Article = JSON.parse(val);
        if (
          a.reconTitle?.toLowerCase().includes(q) ||
          a.reconText?.toLowerCase().includes(q) ||
          a.reconSummary?.toLowerCase().includes(q) ||
          a.category?.toLowerCase().includes(q)
        ) {
          articles.push(a);
        }
      } catch {}
    }
  }

  articles.sort((a, b) => new Date(b.published).getTime() - new Date(a.published).getTime());
  return c.json({ success: true, articles, count: articles.length });
});

// ─── Clear all articles ───
app.post("/api/clear", async (c) => {
  const list = await c.env.ARTICLES_KV.list();
  let count = 0;
  for (const key of list.keys) {
    if (key.name === "last_refresh" || key.name === "raw_news" || key.name.startsWith("contact_")) continue;
    await c.env.ARTICLES_KV.delete(key.name);
    count++;
  }
  return c.json({ success: true, deleted: count });
});

// ─── Contact ───
app.post("/api/contact", async (c) => {
  try {
    const body = await c.req.json<{ name: string; email: string; subject: string; message: string }>();
    const contactId = `contact_${Date.now()}`;
    await c.env.ARTICLES_KV.put(contactId, JSON.stringify({ ...body, type: "contact", createdAt: new Date().toISOString() }));
    return c.json({ success: true });
  } catch {
    return c.json({ success: false, error: "Invalid request" }, 400);
  }
});

// ─── RSS ───
app.get("/rss.xml", async (c) => {
  const list = await c.env.ARTICLES_KV.list();
  const articles: Article[] = [];
  for (const key of list.keys) {
    if (key.name === "last_refresh" || key.name === "raw_news" || key.name.startsWith("contact_")) continue;
    const val = await c.env.ARTICLES_KV.get(key.name);
    if (val) { try { articles.push(JSON.parse(val)); } catch {} }
  }
  articles.sort((a, b) => new Date(b.published).getTime() - new Date(a.published).getTime());
  const top = articles.slice(0, 20);

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${c.env.SITE_NAME}</title>
    <link>https://recon-news.com</link>
    <description>${c.env.SITE_TAGLINE}</description>
    <language>en</language>
    <atom:link href="https://recon-news.com/rss.xml" rel="self" type="application/rss+xml"/>
    ${top.map(a => `
    <item>
      <title>${escapeXml(a.reconTitle)}</title>
      <link>https://recon-news.com/article/${a.id}</link>
      <description>${escapeXml(a.reconSummary)}</description>
      <category>${a.category}</category>
      <pubDate>${new Date(a.published).toUTCString()}</pubDate>
      <guid>https://recon-news.com/article/${a.id}</guid>
    </item>`).join('')}
  </channel>
</rss>`;

  return c.newResponse(rss, 200, { "Content-Type": "application/rss+xml; charset=utf-8" });
});

// ─── Sitemap ───
app.get("/sitemap.xml", async (c) => {
  const list = await c.env.ARTICLES_KV.list();
  const articles: Article[] = [];
  for (const key of list.keys) {
    if (key.name === "last_refresh" || key.name === "raw_news" || key.name.startsWith("contact_")) continue;
    const val = await c.env.ARTICLES_KV.get(key.name);
    if (val) { try { articles.push(JSON.parse(val)); } catch {} }
  }

  const urls = [
    { loc: "https://recon-news.com/", priority: "1.0" },
    { loc: "https://recon-news.com/about", priority: "0.5" },
    { loc: "https://recon-news.com/contact", priority: "0.3" },
    { loc: "https://recon-news.com/privacy", priority: "0.3" },
    { loc: "https://recon-news.com/terms", priority: "0.3" },
    ...articles.map(a => ({ loc: `https://recon-news.com/article/${a.id}`, priority: "0.6" })),
  ];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  ${urls.map(u => `
  <url>
    <loc>${u.loc}</loc>
    <changefreq>daily</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('')}
</urlset>`;

  return c.newResponse(sitemap, 200, { "Content-Type": "application/xml; charset=utf-8" });
});

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// ─── Scheduled (cron) handler — must be before catch-all ───
async function runScheduled(env: Env): Promise<{ success: boolean; generated?: number; error?: string }> {
  try {
    const news = await fetchAllNews();
    const now = Date.now();
    const oneHour = 60 * 60 * 1000;
    const threeHours = 3 * oneHour;

    let aged = news.filter(item => {
      const pub = new Date(item.published).getTime();
      const age = now - pub;
      return age >= oneHour && age <= threeHours;
    });
    if (aged.length < 2) {
      aged = news.filter(item => {
        const pub = new Date(item.published).getTime();
        const age = now - pub;
        return age >= 30 * 60 * 1000 && age <= 4 * oneHour;
      });
    }

    const pick: typeof news = [];
    const used = new Set<string>();
    for (const item of aged) {
      if (item.title && !item.title.startsWith("<") && !used.has(item.title)) {
        pick.push(item);
        used.add(item.title);
        if (pick.length >= 2) break;
      }
    }
    if (pick.length === 0) {
      for (const item of news) {
        if (item.title && !item.title.startsWith("<") && !used.has(item.title)) {
          pick.push(item);
          used.add(item.title);
          if (pick.length >= 2) break;
        }
      }
    }

    let generated = 0;
    for (const item of pick) {
      if (!item.title || item.title === "Here's the latest." || item.title.startsWith("<")) continue;
      try {
        const cat = categorize(item.title, item.description, item.category);
        const article = await generateSatire(
          env.AI, item.title, item.description || item.title,
          item.link, cat, item.published, env.SITE_NAME,
          env.GROQ_API_KEY, env.GOOGLE_API_KEY, env.PEXELS_API_KEY,
        );
        const existing = await env.ARTICLES_KV.get(article.id);
        if (!existing) {
          await env.ARTICLES_KV.put(article.id, JSON.stringify(article));
          generated++;
        }
      } catch {}
    }

    await env.QUEUE_KV.put("last_refresh", new Date().toISOString());
    return { success: true, generated };
  } catch (err) {
    return { success: false, error: String(err) };
  }
}

app.get("/__scheduled", async (c) => {
  const result = await runScheduled(c.env);
  return c.json(result);
});

app.all("*", async (c) => {
  const url = new URL(c.req.url);
  const path = url.pathname;
  if (path.startsWith("/api/")) return c.notFound();
  if (/\.\w+$/.test(path)) return c.notFound();

  try {
    const indexRes = await c.env.ASSETS.fetch(new URL("/index.html", c.req.url));
    const html = await indexRes.text();
    return c.html(html);
  } catch {
    return c.html("<h1>Faux Street</h1><p>Failed to load. Please try again.</p>", 200);
  }
});

export default {
  fetch: app.fetch,
  scheduled: async (_controller: any, env: Env, _ctx: any) => {
    await runScheduled(env);
  },
};
