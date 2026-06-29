import { Article } from "./types";

interface EnvWithKeys {
  AI: Ai;
  GROQ_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  PEXELS_API_KEY?: string;
}

const SYSTEM_PROMPT = `You are a senior satirical journalist writing for a premium financial and global news platform that blends the visual gravity of The Wall Street Journal with the sharp, absurd comedy of The Onion.

Write a comprehensive, highly detailed, and deep satirical news article based on the provided topic. The article must feel like a long-read investigation or feature story.

STRUCTURE:
1. reconTitle: A formal, authoritative WSJ-style headline contrasting with absurd content.
2. reconSummary: A sharp, witty 1-sentence hook.
3. reconText: 6-8 substantial paragraphs (600-800 words) with deadpan serious tone. Include:
   - Strong opening with specific location and immediate absurd escalation.
   - Technical/financial breakdown of the "ridiculous economics".
   - At least 3 fictional quotes from fake experts, officials, or CEOs.
   - Multiple hilarious fake statistics and data points.
   - Cynical concluding paragraph on the "future outlook".
4. imagePrompt: A detailed, cinematic Flux AI prompt for an editorial-style photograph or illustration (one sentence, 20-40 words).

TONE: Absolute deadpan seriousness. Never break character. No lazy phrases like "In a shocking turn".

Return ONLY valid JSON with keys: "reconTitle", "reconSummary", "reconText", "imagePrompt".`;

const USER_TEMPLATE = (title: string, text: string) => `News: ${title}

${text.slice(0, 2000)}

Return JSON: {"reconTitle":"...","reconSummary":"...","reconText":"...","imagePrompt":"..."}`;

export async function generateSatire(
  ai: Ai,
  originalTitle: string,
  originalText: string,
  originalUrl: string,
  category: string,
  published: string,
  siteName: string,
  groqKey?: string,
  googleKey?: string,
  pexelsKey?: string,
): Promise<Article> {
  const id = await hashUrl(originalUrl);

  // Try providers in order until one works
  const raw = await tryProviders({ AI: ai, GROQ_API_KEY: groqKey, GOOGLE_API_KEY: googleKey, PEXELS_API_KEY: pexelsKey }, SYSTEM_PROMPT, originalTitle, originalText);

  if (raw) {
    const parsed = robustParse(raw, originalTitle);
    const bodyText = parsed.reconText || fallbackText(originalText, originalTitle);
    const readingTime = Math.max(1, Math.ceil((bodyText.split(/\s+/).length) / 200));
    const imagePrompt = parsed.imagePrompt || `A satirical editorial illustration about ${category}: ${parsed.reconTitle || originalTitle}`;

    // Image: try Pexels -> Flux -> gradient fallback
    let imageBase64: string | undefined;
    if (pexelsKey) {
      imageBase64 = await fetchPexelsImage(pexelsKey, parsed.reconTitle || originalTitle, category);
    }
    if (!imageBase64) {
      try {
        const imgResult = await ai.run("@cf/black-forest-labs/flux-1-schnell", {
          prompt: imagePrompt.slice(0, 400),
        } as any) as any;
        if (imgResult?.image) imageBase64 = imgResult.image;
      } catch {}
    }

    return {
      id, originalTitle, originalText, originalUrl,
      reconTitle: parsed.reconTitle || fallbackTitle(originalTitle),
      reconText: bodyText,
      reconSummary: parsed.reconSummary || originalTitle,
      category, published,
      createdAt: new Date().toISOString(),
      readingTime, imagePrompt, imageBase64,
    };
  }

  // All providers failed — use fallback
  let imageBase64: string | undefined;
  if (pexelsKey) {
    imageBase64 = await fetchPexelsImage(pexelsKey, originalTitle, category);
  }

  return {
    id, originalTitle, originalText, originalUrl,
    reconTitle: fallbackTitle(originalTitle),
    reconText: fallbackText(originalText, originalTitle),
    reconSummary: originalTitle,
    category, published,
    createdAt: new Date().toISOString(),
    readingTime: 1,
    imagePrompt: `A cartoon illustration about ${category}: ${originalTitle}`,
    imageBase64,
  };
}

// ─── Pexels image search (free, 200 req/hr) ───
async function fetchPexelsImage(apiKey: string, title: string, category: string): Promise<string | undefined> {
  const searchTerms = [category, ...title.split(/\s+/).filter(w => w.length > 4).slice(0, 3)].join(" ");
  try {
    const res = await fetch(
      `https://api.pexels.com/v1/search?query=${encodeURIComponent(searchTerms)}&per_page=1&orientation=landscape`,
      { headers: { "Authorization": apiKey } },
    );
    if (!res.ok) return undefined;
    const data: any = await res.json();
    const photo = data?.photos?.[0];
    if (!photo?.src?.landscape) return undefined;

    // Fetch the image and convert to base64
    const imgRes = await fetch(photo.src.landscape);
    if (!imgRes.ok) return undefined;
    const blob = await imgRes.arrayBuffer();
    const base64 = arrayBufferToBase64(blob);
    return base64;
  } catch {
    return undefined;
  }
}

// ─── Multi-provider AI call ───
async function tryProviders(
  env: EnvWithKeys,
  system: string,
  title: string,
  text: string,
): Promise<string> {
  const errors: string[] = [];
  const userMsg = USER_TEMPLATE(title, text);

  // 1. Workers AI
  try {
    const result = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
      messages: [
        { role: "system", content: system },
        { role: "user", content: userMsg },
      ],
    });
    const raw = extractString(result);
    if (raw && raw.length > 50) return raw;
    errors.push("Workers AI: empty response");
  } catch (e) {
    errors.push("Workers AI: " + String(e));
  }

  // 2. Groq
  if (env.GROQ_API_KEY) {
    const groqModels = ["llama-3.3-70b-versatile", "qwen/qwen3-32b", "meta-llama/llama-4-scout-17b-16e-instruct", "llama-3.1-8b-instant"];
    for (const model of groqModels) {
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + env.GROQ_API_KEY,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: userMsg },
            ],
            temperature: 0.8,
            max_tokens: 2048,
          }),
        });
        if (!res.ok) {
          errors.push(`Groq ${model}: HTTP ${res.status}`);
          continue;
        }
        const data: any = await res.json();
        const raw = data?.choices?.[0]?.message?.content?.trim();
        if (raw && raw.length > 50) return raw;
        errors.push(`Groq ${model}: empty response`);
      } catch (e) {
        errors.push(`Groq ${model}: ${String(e)}`);
      }
    }
  }

  // 3. Google Gemini
  if (env.GOOGLE_API_KEY) {
    const geminiModels = ["gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.0-flash-lite"];
    for (const model of geminiModels) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GOOGLE_API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{
                parts: [{ text: `${system}\n\n${userMsg}` }],
              }],
              generationConfig: { temperature: 0.8, maxOutputTokens: 2048 },
            }),
          },
        );
        if (!res.ok) {
          const body = await res.text();
          errors.push(`Gemini ${model}: HTTP ${res.status} ${body.slice(0, 100)}`);
          continue;
        }
        const data: any = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (raw && raw.length > 50) return raw;
        errors.push(`Gemini ${model}: empty response`);
      } catch (e) {
        errors.push(`Gemini ${model}: ${String(e)}`);
      }
    }
  }

  console.error("All providers failed:", errors.join(" | "));
  return "";
}

// ─── Response extraction ───
function extractString(result: unknown): string {
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    const obj = result as Record<string, unknown>;
    if (typeof obj.response === "string") return obj.response;
    return JSON.stringify(obj);
  }
  return String(result || "");
}

// ─── Fallback content ───
function fallbackTitle(originalTitle: string): string {
  return `Breaking: ${originalTitle} \u2014 Experts Weigh In`;
}

function fallbackText(text: string, title: string): string {
  const snippet = (text || title).slice(0, 500);
  return `In a shocking turn of events that absolutely nobody saw coming, ${snippet}. Critics say this is either the best or worst thing to happen this week, and honestly, they\u2019re not wrong. Time will tell if this changes anything, but early indications suggest it probably won\u2019t.`;
}

// ─── JSON parser with regex fallback ───
function robustParse(raw: string, fallbackTitle: string) {
  const cleaned = raw
    .replace(/```json\s*/gi, "")
    .replace(/```\s*$/g, "")
    .replace(/```/g, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === "object") {
      return {
        reconTitle: String(parsed.reconTitle || fallbackTitle),
        reconSummary: String(parsed.reconSummary || raw.slice(0, 150).replace(/["{}]/g, "").trim()),
        reconText: String(parsed.reconText || raw.slice(0, 1000).replace(/["{}]/g, "").trim()),
        imagePrompt: parsed.imagePrompt ? String(parsed.imagePrompt) : "",
      };
    }
  } catch {}

  const extractField = (label: string): string => {
    const patterns = [
      new RegExp(`"${label}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`),
      new RegExp(`"${label}"\\s*:\\s*"((?:[^"]*))"`),
      new RegExp(`${label}:\\s*"([^"]+)"`),
      new RegExp(`${label}:\\s*([^,\\n\\}]+)`),
    ];
    for (const p of patterns) {
      const m = raw.match(p);
      if (m) return m[1].trim().replace(/["{}]/g, "");
    }
    return "";
  };

  return {
    reconTitle: extractField("reconTitle") || fallbackTitle,
    reconSummary: extractField("reconSummary") || raw.slice(0, 150).replace(/["{}]/g, "").trim(),
    reconText: extractField("reconText") || raw.slice(0, 1000).replace(/["{}]/g, "").trim(),
    imagePrompt: extractField("imagePrompt") || "",
  };
}

async function hashUrl(url: string): Promise<string> {
  const data = new TextEncoder().encode(url);
  const hash = await crypto.subtle.digest("SHA-256", data);
  const arr = Array.from(new Uint8Array(hash));
  return arr.map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function extractPlainText(html: string): string {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[^;]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}
