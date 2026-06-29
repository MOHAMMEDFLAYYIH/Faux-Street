export interface Article {
  id: string;
  originalTitle: string;
  originalText: string;
  originalUrl: string;
  reconTitle: string;
  reconText: string;
  reconSummary: string;
  category: string;
  published: string;
  createdAt: string;
  readingTime?: number;
  imagePrompt?: string;
  imageBase64?: string;
}

export interface NewsItem {
  title: string;
  description: string;
  link: string;
  source: string;
  category: string;
  published: string;
}

export interface Env {
  AI: Ai;
  ASSETS: { fetch: (req: Request) => Promise<Response> };
  ARTICLES_KV: KVNamespace;
  QUEUE_KV: KVNamespace;
  SITE_NAME: string;
  SITE_TAGLINE: string;
  GROQ_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  PEXELS_API_KEY?: string;
}
