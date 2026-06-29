export interface NewsItem {
  title: string;
  description: string;
  link: string;
  source: string;
  category: string;
  published: string;
}

const RSS_FEEDS: { url: string; source: string; category: string }[] = [
  // Google News (live, always up to date)
  { url: "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en", source: "Google News", category: "world" },
  // Fox News
  { url: "https://moxie.foxnews.com/feedburner/latest.xml", source: "Fox News", category: "world" },
  { url: "https://moxie.foxnews.com/feedburner/politics.xml", source: "Fox News", category: "politics" },
  { url: "https://moxie.foxnews.com/feedburner/world.xml", source: "Fox News", category: "world" },
  { url: "https://moxie.foxnews.com/feedburner/tech.xml", source: "Fox News", category: "tech" },
  { url: "https://moxie.foxnews.com/feedburner/business.xml", source: "Fox News", category: "business" },
  // NBC News
  { url: "https://feeds.nbcnews.com/nbcnews/public/news", source: "NBC News", category: "world" },
  { url: "https://feeds.nbcnews.com/nbcnews/public/politics", source: "NBC News", category: "politics" },
  { url: "https://feeds.nbcnews.com/nbcnews/public/tech", source: "NBC News", category: "tech" },
  { url: "https://feeds.nbcnews.com/nbcnews/public/world", source: "NBC News", category: "world" },
  { url: "https://feeds.nbcnews.com/nbcnews/public/business", source: "NBC News", category: "business" },
  // Washington Post
  { url: "https://feeds.washingtonpost.com/rss/world", source: "Washington Post", category: "world" },
  { url: "https://feeds.washingtonpost.com/rss/politics", source: "Washington Post", category: "politics" },
  { url: "https://feeds.washingtonpost.com/rss/business", source: "Washington Post", category: "business" },
  { url: "https://feeds.washingtonpost.com/rss/business/technology", source: "Washington Post", category: "tech" },
  // CNBC
  { url: "https://www.cnbc.com/id/100003114/device/rss/rss.html", source: "CNBC", category: "business" },
  // BBC
  { url: "https://feeds.bbci.co.uk/news/rss.xml", source: "BBC", category: "world" },
  { url: "https://feeds.bbci.co.uk/news/technology/rss.xml", source: "BBC", category: "tech" },
  { url: "https://feeds.bbci.co.uk/news/politics/rss.xml", source: "BBC", category: "politics" },
  { url: "https://feeds.bbci.co.uk/news/business/rss.xml", source: "BBC", category: "business" },
  // NYT
  { url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", source: "NYT", category: "world" },
  { url: "https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml", source: "NYT", category: "politics" },
  { url: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml", source: "NYT", category: "tech" },
  { url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml", source: "NYT", category: "business" },
];

export async function fetchAllNews(): Promise<NewsItem[]> {
  const results = await Promise.allSettled(
    RSS_FEEDS.map((feed) => fetchFeed(feed))
  );

  const items: NewsItem[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") {
      items.push(...result.value);
    }
  }

  items.sort((a, b) => new Date(b.published).getTime() - new Date(a.published).getTime());
  return items.slice(0, 60);
}

async function fetchFeed(feed: { url: string; source: string; category: string }): Promise<NewsItem[]> {
  try {
    const res = await fetch(feed.url, {
      headers: { "User-Agent": "ReconNews/1.0" },
    });
    const xml = await res.text();
    return parseRSS(xml, feed.source, feed.category);
  } catch {
    return [];
  }
}

function parseRSS(xml: string, source: string, defaultCategory: string): NewsItem[] {
  const items: NewsItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match;

  while ((match = itemRegex.exec(xml)) !== null) {
    try {
      const itemXml = match[1];
      const title = extractTag(itemXml, "title") || "";
      const description = stripHtml(extractTag(itemXml, "description") || "");
      const link = extractTag(itemXml, "link") || "";
      const pubDate = extractTag(itemXml, "pubDate") || new Date().toISOString();
      const category = extractTag(itemXml, "category") || defaultCategory;

      if (title && link) {
        items.push({
          title: title.trim(),
          description: description.slice(0, 300).trim(),
          link: link.trim(),
          source,
          category: category.toLowerCase().trim(),
          published: new Date(pubDate).toISOString(),
        });
      }
    } catch {
      continue;
    }
  }

  return items;
}

function extractTag(xml: string, tag: string): string {
  const regex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = regex.exec(xml);
  return match ? match[1].trim() : "";
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/&[^;]+;/g, " ").replace(/\s+/g, " ").trim();
}

const CATEGORY_MAP: Record<string, string> = {
  "internal-storyline-no": "world",
  "polls and public opinion": "politics",
};

export function categorize(title: string, desc: string, feedCategory: string): string {
  const clean = feedCategory.toLowerCase().trim();
  if (CATEGORY_MAP[clean]) return CATEGORY_MAP[clean];

  const validCats = ["world", "politics", "tech", "business", "sport", "health", "science", "entertainment"];
  if (validCats.includes(clean)) return clean;

  const text = `${title} ${desc}`.toLowerCase();
  if (/\b(tech|apple|google|microsoft|ai|robot|software|digital|cyber|internet|phone)\b/.test(text)) return "tech";
  if (/\b(politic|government|president|minister|senate|congress|election|vote|democrat|republican|parliament)\b/.test(text)) return "politics";
  if (/\b(business|market|stock|economy|trade|bank|finance|company|startup)\b/.test(text)) return "business";
  if (/\bsport\b|\bfootball\b|\bbasketball\b|\btennis\b|\boleague\b/.test(text)) return "sport";
  if (/\b(health|doctor|hospital|disease|covid|medical|drug|vaccine)\b/.test(text)) return "health";
  if (/\b(climate|weather|environment|earth|green|energy|solar)\b/.test(text)) return "science";
  if (/\b(entertain|movie|film|music|celebrity|hollywood|artist)\b/.test(text)) return "entertainment";

  return "world";
}
