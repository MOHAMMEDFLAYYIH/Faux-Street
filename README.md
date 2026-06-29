# Faux Street

> A fully automated financial satire news platform — deadpan WSJ-style satire generated every hour, powered by Cloudflare Workers.

---

## Project Specifications

| Property | Value |
|---|---|
| **Platform** | Cloudflare Workers (Hono) |
| **Schedule** | `0 * * * *` (every hour) |
| **Output** | 2 articles per run · 48 articles/day |
| **Article Length** | 270–360 words (enforced via prompt + max_tokens) |
| **Frontend** | React 18 + Tailwind CDN + Playfair Display |
| **Layout** | WSJ 3-column: What's News · Main Article · Opinion |
| **Storage** | Cloudflare KV (ARTICLES\_KV + QUEUE\_KV) |
| **Deployment** | `npx wrangler deploy` |

---

## Architecture

### LLM Provider Fallback Chain

Calls are tried **in order** until one returns valid JSON. If all three fail, the article falls back to hardcoded placeholder text.

```
┌─ 1. Workers AI (llama-3.3-70b-instruct-fp8-fast)
│     Free tier: 10,000 neurons/day
│     Status: ❌ Quota exhausted
│
├─ 2. Groq API (llama-3.3-70b-versatile → qwen3-32b → llama-4-scout → llama-3.1-8b)
│     Free tier: 30 req/min · 500 req/day (varies by model)
│     Status: ✅ Active provider
│     Endpoint: https://api.groq.com/openai/v1/chat/completions
│
└─ 3. Google Gemini (gemini-2.5-flash → gemini-2.0-flash-lite)
      Free tier: 60 req/min · 1,500 req/day
      Status: ❌ Quota exhausted
```

### Image Generation Pipeline

```
┌─ 1. Pexels API (search by category + title keywords)
│     Free tier: 200 req/hr · API key: PEXELS_API_KEY
│     Status: ⚡ Requires key
│
├─ 2. Cloudflare Flux AI (flux-1-schnell)
│     Free tier: 10,000 neurons/day (shared with Worker AI)
│     Status: ❌ Quota exhausted
│
└─ 3. Gradient Fallback (genGradientCSS)
      Deterministic per article ID hash + category palette
      Status: ✅ Always available
```

### KV Data Flow

```
┌─────────────┐     ┌──────────────────┐     ┌──────────────────┐
│  RSS Feeds   │────>│  generateSatire  │────>│  ARTICLES_KV     │
│  (9 sources) │     │  (multi-provider)│     │  (JSON blobs)    │
└─────────────┘     └──────────────────┘     └──────────────────┘
                                                    │
              ┌──────────────────────────┐          │
              │  Frontend (React SPA)    │<─────────┘
              │  /api/articles?page=N    │
              │  /api/category/:cat      │
              │  /api/articles/:id       │
              └──────────────────────────┘
```

### File Structure

```
src/
├── index.ts          # Hono app — all API routes, cron handler, static fallthrough
├── generate.ts       # Article generation — multi-provider LLM, Pexels, robust JSON parse
├── rss.ts            # RSS feed fetcher, HTML-to-text, categorization
└── types.ts          # Article, NewsItem, Env interfaces

public/
├── index.html        # React SPA (CDN) — WSJ 3-column layout
├── style.css         # Ticker + skeleton + toast animations (Tailwind handles layout)
├── app.js            # Legacy placeholder
└── ticker-demo.html  # Standalone React ticker demo

wrangler.jsonc        # Worker config — cron, AI binding, KV namespaces, vars
```

---

## Local Environment Setup

### Prerequisites

- Node.js ≥ 18
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) (`npm install -g wrangler` or bundled)

### 1. Install dependencies

```bash
npm install
```

### 2. Create local secrets file

Create `.dev.vars` in the project root (already gitignored):

```
GROQ_API_KEY=gsk_your_groq_key_here
GOOGLE_API_KEY=your_google_key_here
PEXELS_API_KEY=your_pexels_key_here
```

### 3. Start dev server

```bash
npx wrangler dev --port 8787
```

The site is now live at **http://localhost:8787**

### 4. Trigger a cron cycle manually

```bash
curl http://localhost:8787/__scheduled
```

This simulates one cron run: fetches RSS feeds → picks 2 items published 1–3 hours ago → generates satire → stores in KV.

### 5. Clear KV and force-regenerate

```bash
curl -X POST http://localhost:8787/api/clear
curl -X POST http://localhost:8787/api/refresh
```

---

## Production Deployment

### 1. Set secrets (required)

```bash
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put GOOGLE_API_KEY
npx wrangler secret put PEXELS_API_KEY
```

Each command opens an interactive prompt. Paste the value and press Enter.

### 2. Deploy

```bash
npx wrangler deploy
```

### 3. Verify

```bash
curl https://faux-street.your-subdomain.workers.dev/__scheduled
curl https://faux-street.your-subdomain.workers.dev/api/articles
```

The cron trigger (`0 * * * *`) activates automatically after deploy. No additional configuration needed.

---

## API Reference

| Endpoint | Method | Description |
|---|---|---|
| `/api/articles?page=N` | GET | Paginated articles (10/page, sorted by recency) |
| `/api/articles/:id` | GET | Single article by hash ID |
| `/api/category/:cat?page=N` | GET | Paginated articles filtered by category |
| `/api/search?q=...` | GET | Full-text search across title, body, summary |
| `/api/markets` | GET | Live market ticker (DJIA, S&P 500, Nasdaq, US 10Y, Bitcoin, Crude Oil) |
| `/api/refresh` | POST | Force-fetch RSS → generate up to 21 articles (batch 3, retry failed) |
| `/api/clear` | POST | Delete all stored articles |
| `/api/contact` | POST | Submit contact form (stored in KV) |
| `/api/info` | GET | Site name + version |
| `/__scheduled` | GET | Manual cron trigger (local dev only) |
| `/rss.xml` | GET | RSS feed of latest 20 articles |
| `/sitemap.xml` | GET | XML sitemap |

### Static pages (React SPA handles routing)

`/` · `/article/:id` · `/category/:cat` · `/about` · `/contact` · `/privacy` · `/terms`

---

## Cron Schedule

| Setting | Value |
|---|---|
| **Trigger** | `0 * * * *` |
| **Articles per run** | 2 |
| **Daily total** | 48 |
| **Content age window** | 1–3 hours (falls back to 30min–4hr, then newest available) |
| **Duplicate prevention** | SHA-256 hash of original URL as article ID |
| **KV key** | `last_refresh` updated every run |

---

## Environment Variables

| Variable | Required | Source | Purpose |
|---|---|---|---|
| `SITE_NAME` | ✅ (wrangler.jsonc) | Hardcoded | "Faux Street" |
| `SITE_TAGLINE` | ✅ (wrangler.jsonc) | Hardcoded | Tagline for RSS |
| `GROQ_API_KEY` | ⚡ Recommended | `wrangler secret` | Groq LLM access |
| `GOOGLE_API_KEY` | ⬜ Optional | `wrangler secret` | Gemini backup |
| `PEXELS_API_KEY` | ⬜ Optional | `wrangler secret` | Image search |

---

## Maintenance Checklist

### Daily
- [ ] Check `npx wrangler tail` for provider errors
- [ ] Monitor KV article count (`/api/articles` count field)

### Weekly
- [ ] Re-deploy after every `src/` change
- [ ] Check Workers AI neuron quota (dashboard.cloudflare.com)

### Monthly
- [ ] Update Groq/Google API keys if rotated
- [ ] Review RSS source list in `src/rss.ts` for dead feeds

---

## Notes

- **Commit safely**: `.dev.vars` and `.wrangler/` are gitignored. Production secrets live in Cloudflare, never in the repo.
- **No build step**: The frontend uses CDN-loaded React 18 + Babel standalone + Tailwind CDN. The `public/` directory is served directly by Workers static assets.
- **Word count**: The 270–360 range is enforced by prompt instructions + `max_tokens: 2048`. The prompt asks for 600–800 but Groq's free-tier models typically land in this range. Adjust `max_tokens` in `generate.ts:tryProviders` to tune.
- **Provider model list** is in `src/generate.ts:tryProviders` — easy to add/remove fallback models.
# Faux-Street
# Faux-Street
# Faux-Street
