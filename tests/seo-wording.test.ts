import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSeo, cleanSeoWording } from "../src/lib/seo-wording.ts";
import type { Content, Seo } from "../src/lib/types.ts";

const seo = (over: Partial<Seo>): Seo => ({
  title: "",
  description: "",
  keywords: [],
  ogImage: "",
  canonical: "",
  aiSummary: "",
  faq: [],
  noindex: false,
  ...over,
});

const fallback = seo({ title: "Pins & Needles Comedy | Original NYC Stand-Up Shows", description: "Original stand-up shows." });

test("a tattoo-show title or description is replaced with the default", () => {
  const out = cleanSeo(
    seo({
      title: "Pins & Needles Comedy | NYC Tattoo Comedy Show &…",
      description: "Pins & Needles Comedy is an NYC stand-up show where tattoo culture meets underground comedy — hosted by stand-up comedian Taylor Drew.",
    }),
    fallback
  );
  assert.equal(out.title, fallback.title);
  assert.equal(out.description, fallback.description);
});

test("tattoo-comedy keywords become stand-up keywords without duplicates", () => {
  const out = cleanSeo(seo({ keywords: ["pins and needles comedy", "tattoo comedy", "nyc stand-up comedy", "tattoo comedy lineup"] }));
  assert.deepEqual(out.keywords, ["pins and needles comedy", "nyc stand-up comedy", "nyc stand-up lineup"]);
});

test("post summaries and FAQs drop the tattoo-show phrasing, other copy survives", () => {
  const out = cleanSeo(
    seo({
      title: "A custom title",
      aiSummary: "A recap. From Pins & Needles Comedy, the NYC tattoo-culture stand-up show run by Taylor Drew.",
      faq: [{ q: 'What is "Pins & Needles Comedy Recap: Tattoo Comedy Night at Secret Pour" about?', a: "Flash tattoos." }],
    })
  );
  assert.equal(out.title, "A custom title");
  assert.equal(out.aiSummary, "A recap. From Pins & Needles Comedy, the NYC comedy brand creating original stand-up shows run by Taylor Drew.");
  assert.equal(out.faq[0].q, 'What is "Pins & Needles Comedy Recap: Stand-Up Comedy Night at Secret Pour" about?');
  assert.equal(out.faq[0].a, "Flash tattoos.");
});

test("the Hall of Fame keeps its tattoo-show copy", () => {
  const hall = { seo: seo({ keywords: ["tattoo comedy show nyc"], description: "tattooed comedians strip down" }) };
  const content = { posts: [], hallOfFame: hall, site: { seo: seo({}) } } as unknown as Content;
  const out = cleanSeoWording(content, { site: { seo: fallback } } as unknown as Content);
  assert.equal(out.hallOfFame, hall);
});
