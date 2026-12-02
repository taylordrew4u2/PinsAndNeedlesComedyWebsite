import type { Content, Seo } from "./types";

/**
 * Pins & Needles is sold as a stand-up brand. Saved SEO copy from the
 * tattoo-show era (often hand-edited since, so the exact-match upgrades in
 * brand-copy-legacy.json miss it) still pitched a tattoo show. This pass
 * rewrites only that copy in SEO fields. Page bodies, post bodies and the
 * Hall of Fame, which is about the tattoo show, are left alone.
 */

const KEYWORDS: Record<string, string> = {
  "tattoo comedy": "nyc stand-up comedy",
  "tattoo comedy lineup": "nyc stand-up lineup",
  "tattoo comedy merch": "stand-up comedy merch",
  "tattoo comedy show": "nyc stand-up comedy show",
  "nyc tattoo comedy show": "nyc stand-up comedy show",
  "tattoo comedy t-shirt": "stand-up comedy t-shirt",
};

const PHRASES: [string, string][] = [
  ["the NYC tattoo-culture stand-up show", "the NYC comedy brand creating original stand-up shows"],
  ["Tattoo Comedy Show Recap", "Stand-Up Comedy Show Recap"],
  ["Tattoo Comedy Night", "Stand-Up Comedy Night"],
];

/** A title or description that pitches the tattoo show is replaced whole. */
const STALE = [
  /tattoo comedy show/i,
  /tattoo culture meets/i,
  /tattooed comedians strip down/i,
  /tattoo-culture stand-up show/i,
];

const PAGES = ["site", "home", "news", "showsPage", "shop", "about", "contact", "weekly"] as const;

function phrases(text: string): string {
  return PHRASES.reduce((out, [from, to]) => out.split(from).join(to), text);
}

function whole(text: string, fallback: string | undefined): string {
  const next = phrases(text);
  return fallback !== undefined && STALE.some((re) => re.test(next)) ? fallback : next;
}

function keywords(list: string[]): string[] {
  const out: string[] = [];
  for (const word of list) {
    const next = KEYWORDS[word.trim().toLowerCase()] ?? word;
    if (!out.includes(next)) out.push(next);
  }
  return out;
}

export function cleanSeo(seo: Seo, fallback?: Seo): Seo {
  if (!seo) return seo;
  return {
    ...seo,
    title: whole(seo.title ?? "", fallback?.title),
    description: whole(seo.description ?? "", fallback?.description),
    aiSummary: whole(seo.aiSummary ?? "", fallback?.aiSummary),
    keywords: keywords(seo.keywords ?? []),
    faq: (seo.faq ?? []).map((item) => ({ q: phrases(item.q), a: phrases(item.a) })),
  };
}

export function cleanSeoWording(content: Content, defaults: Content): Content {
  const result = { ...content } as Record<string, unknown>;
  for (const key of PAGES) {
    const page = content[key] as { seo?: Seo } | undefined;
    if (!page?.seo) continue;
    const fallback = (defaults[key] as { seo?: Seo } | undefined)?.seo;
    result[key] = { ...page, seo: cleanSeo(page.seo, fallback) };
  }
  result.posts = content.posts.map((post) => ({
    ...post,
    coverAlt: phrases(post.coverAlt ?? ""),
    seo: cleanSeo(post.seo),
  }));
  return result as unknown as Content;
}
