import type { Post } from "./types";

/**
 * Seed posts retitled after publication. A post's slug is derived from its
 * title, so each rename also moves its URL: `from` keeps redirecting to `to`
 * (see next.config.ts), and saved copies of the untouched post are upgraded.
 */
export const POST_RENAMES = [
  {
    from: "may-28th-pins-and-needles-comedy-at-secret-pour-new-york-city-tattoo-comedy",
    to: "may-28th-pins-and-needles-comedy-at-secret-pour-new-york-city-stand-up-comedy",
    oldTitle: "May 28th Pins & Needles Comedy at Secret Pour | New York City Tattoo Comedy Show Recap",
    newTitle: "May 28th Pins & Needles Comedy at Secret Pour | New York City Stand-Up Comedy Show Recap",
  },
  {
    from: "pins-and-needles-comedy-recap-tattoo-comedy-night-at-secret-pour-jan-30-2026",
    to: "pins-and-needles-comedy-recap-stand-up-comedy-night-at-secret-pour-jan-30-2026",
    oldTitle: "Pins & Needles Comedy Recap: Tattoo Comedy Night at Secret Pour (Jan 30, 2026)",
    newTitle: "Pins & Needles Comedy Recap: Stand-Up Comedy Night at Secret Pour (Jan 30, 2026)",
  },
] as const;

/**
 * Retitle a saved post that still carries an old default title and slug.
 * A post whose title or slug was edited by hand is left alone.
 */
export function upgradePostTitles(posts: Post[]): Post[] {
  return posts.map((post) => {
    const rename = POST_RENAMES.find((r) => r.from === post.slug && r.oldTitle === post.title);
    if (!rename) return post;
    const swap = (value: string) =>
      value.split(rename.oldTitle).join(rename.newTitle).split(rename.from).join(rename.to);
    const swapTattoo = (value: string) => swap(value).replace("Tattoo Comedy", "Stand-Up Comedy");
    return {
      ...post,
      id: swap(post.id),
      slug: rename.to,
      title: rename.newTitle,
      coverAlt: swapTattoo(post.coverAlt),
      seo: { ...post.seo, title: swapTattoo(post.seo.title), canonical: swap(post.seo.canonical) },
    };
  });
}
