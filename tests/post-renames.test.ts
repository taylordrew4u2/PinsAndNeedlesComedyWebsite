import { test } from "node:test";
import assert from "node:assert/strict";
import { POST_RENAMES, upgradePostTitles } from "../src/lib/post-renames.ts";
import { slugify } from "../src/lib/seo.ts";
import type { Post } from "../src/lib/types.ts";

function saved(title: string, slug: string): Post {
  return {
    id: slug,
    slug,
    title,
    excerpt: "",
    body: "",
    coverUrl: "",
    coverAlt: title,
    date: "2026-01-01",
    tags: [],
    published: true,
    featured: false,
    seo: { title: `${title} | Pins & Needles Comedy`.slice(0, 59) + "…", canonical: `https://example.com/news/${slug}` } as Post["seo"],
  };
}

test("each rename's slugs are the slugs of its titles", () => {
  for (const r of POST_RENAMES) {
    assert.equal(slugify(r.oldTitle), r.from);
    assert.equal(slugify(r.newTitle), r.to);
  }
});

test("an untouched saved post moves to its new title and slug", () => {
  const r = POST_RENAMES[1];
  const [post] = upgradePostTitles([saved(r.oldTitle, r.from)]);
  assert.equal(post.title, r.newTitle);
  assert.equal(post.slug, r.to);
  assert.equal(post.id, r.to);
  assert.equal(post.coverAlt, r.newTitle);
  assert.equal(post.seo.canonical, `https://example.com/news/${r.to}`);
  assert.doesNotMatch(post.seo.title, /Tattoo/);
});

test("a hand-edited post is left alone", () => {
  const r = POST_RENAMES[0];
  const edited = saved("My own title", r.from);
  assert.deepEqual(upgradePostTitles([edited]), [edited]);
});
