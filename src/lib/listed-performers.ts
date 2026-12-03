import { nyInstant, nyToday } from "./shows.ts";
import { LISTED_NAMES_MAX, MAX_PERFORMERS, cleanPerformerName, emptySlots, type Lineup, type ListedLink, type Performer } from "./segment.ts";
import type { Show, WeeklyPage } from "./types.ts";

/**
 * Tonight's performers, straight off the website.
 *
 * When the public shows page already lists who is on tonight, the Control
 * Center adds them as performer cards by itself, so the host never types the
 * bill in twice. Each name comes in once a night: a card the host deletes
 * stays deleted, and a name already on one of tonight's cards is not added
 * again. A name put on the bill later in the day comes in on the next check,
 * and a name corrected on the website is corrected on its card.
 */

/** A show runs late: until 5am, "tonight" is still the night the show started. */
const NIGHT_ENDS_HOUR = 5;

/** The show night `now` belongs to, as a New York yyyy-mm-dd. */
export function showNight(now: Date): string {
  return nyToday(new Date(now.getTime() - NIGHT_ENDS_HOUR * 3_600_000));
}

/** How names are compared: case, accents, spacing and punctuation aside. As long as a stored one can be (see ListedRecord). */
export function nameKey(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 120).trim();
}

/** A comic's set, whatever else the role says ("Comedian & host" is still a comic). */
const COMIC_ROLE = /comed|comic|stand\s*-?\s*up|headlin|opener|opening act|closer|roast|improv|storytell/i;
/** Roles on a bill that are not a set: the host runs the show, and artists, vendors and music are not doing one. */
const NO_SET_ROLE = /host|emcee|\bm\.?\s?c\b|produc|tattoo|artist|vendor|merch|\bdj\b|music|\bband\b|singer|sound|photo|video|bartend|sponsor|staff|crew/i;

/**
 * Whether someone on the bill gets a set. A comic's role always does. Any
 * other role that names a job off the stage's sets does not, whatever it adds
 * ("Guest host", "Musical guest", "Featured artist"), and anything else
 * ("Special guest", "Feature", "Magician") does. A bill with no roles (the
 * show's own lineup feed) is all performers.
 */
export function getsASet(role: string): boolean {
  const value = (role || "").trim();
  if (!value) return true;
  if (COMIC_ROLE.test(value)) return true;
  return !NO_SET_ROLE.test(value);
}

type Weekly = Pick<WeeklyPage, "slug" | "enabled" | "showOnShowsPage">;

/**
 * Tonight's shows as the public shows page lists them, going ahead. The weekly
 * night wins when there is one. While the weekly is on the shows page, that
 * page shows one saved record per night (the first), so only that one counts:
 * an old copy saved for the same date is not on the page, and its names are
 * not tonight's.
 */
function tonightsShows(shows: Show[], weekly: Weekly, date: string): Show[] {
  const dated = shows.filter((show) => show.published && show.date === date);
  const goingAhead = (show: Show) => show.status !== "cancelled" && show.status !== "postponed";
  const weeklyNights = weekly.slug ? dated.filter((show) => show.series === weekly.slug) : [];
  const onPage = weekly.enabled && weekly.showOnShowsPage ? weeklyNights.slice(0, 1) : weeklyNights;
  const nights = onPage.filter(goingAhead);
  if (nights.length) return nights;
  return dated.filter((show) => !(weekly.slug && show.series === weekly.slug) && goingAhead(show));
}

/** One name on tonight's bill: as written, as compared, and the website's id for that person when it lasts. */
export type ListedName = { name: string; key: string; ref: string };

/**
 * A website performer id that stays with the person across edits: the
 * producer's own entries keep theirs, and the lineup feed's person ids do.
 * The feed's fallback ids are places in the list, which change when the bill
 * is reordered, so they name no one.
 */
function stableRef(id: unknown): string {
  if (typeof id !== "string" || !id || id.length > 120 || /[\u0000-\u001f\u007f]/.test(id)) return "";
  return /^showrunner-.*-index-\d+$/.test(id) ? "" : id;
}

/** The people on tonight's bill who get a set, in the order the website lists them, once each. */
export function listedNames(shows: Show[], weekly: Weekly, date: string): ListedName[] {
  const names: ListedName[] = [];
  const seen = new Set<string>();
  for (const show of tonightsShows(shows, weekly, date)) {
    // A lineup that could not be read is not an empty one: nothing comes from it until it can be.
    if (show.lineupUnavailable) continue;
    for (const person of show.lineup ?? []) {
      if (!person || !getsASet(person.role ?? "")) continue;
      const name = cleanPerformerName(person.name);
      const key = nameKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push({ name, key, ref: stableRef(person.id) });
    }
  }
  return names;
}

/**
 * When tonight's show starts, or null when no time is known for it. A show is dated by its night, so a
 * time before 5am is that night's small hours: the next calendar day.
 */
export function showStart(shows: Show[], weekly: Weekly & Pick<WeeklyPage, "startTime" | "doorsTime">, date: string): Date | null {
  const show = tonightsShows(shows, weekly, date)[0];
  const time = (show?.startTime || show?.doorsTime || weekly.startTime || weekly.doorsTime || "").trim();
  const hour = /^(\d{1,2}):/.exec(time);
  if (!hour || Number(hour[1]) >= NIGHT_ENDS_HOUR) return nyInstant(date, time);
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return Number.isNaN(next.getTime()) ? null : nyInstant(next.toISOString().slice(0, 10), time);
}

/** A set started this long before the listed start is the screen being tried out, not the show. */
const EARLIEST_SET_MS = 30 * 60_000;
/** This long after the listed start, the show is over even if no set was timed. */
const SHOW_OVER_AFTER_MS = 2 * 60 * 60_000;

/**
 * Whether tonight's show is on or over, for "Start a fresh show": then the
 * record of the website's bill stays, so the lineup does not fill straight
 * back up with the performers who just went on. Until then (last week's cards
 * left over, a late start, a set tried out early on the screen) it goes, and
 * tonight's performers come back in. A set timed tonight says the show is on;
 * failing that, the clock does, long after the listed start.
 */
export function showUnderway(lineup: Lineup, start: Date | null, date: string, now: number): boolean {
  const from = start ? start.getTime() - EARLIEST_SET_MS : -Infinity;
  const timed = lineup.performers.some((performer) => {
    const at = performer.startedAt ? Date.parse(performer.startedAt) : NaN;
    return Number.isFinite(at) && at >= from && showNight(new Date(at)) === date;
  });
  return timed || Boolean(start && now >= start.getTime() + SHOW_OVER_AFTER_MS);
}

/** Whether a card is one of tonight's: not run yet, or run tonight. A card whose set ran on an earlier night is left over. */
function tonights(performer: Performer, date: string): boolean {
  const at = performer.startedAt ? Date.parse(performer.startedAt) : NaN;
  return !Number.isFinite(at) || showNight(new Date(at)) >= date;
}

/**
 * Tonight's listed names added to the lineup as new cards at the end, each
 * empty and on the lineup's timing. Skipped: a name already dealt with
 * tonight (see ListedRecord), and a name already on one of tonight's cards,
 * which then counts as dealt with. A card left over from an earlier night
 * does not count: tonight's performer gets a card of their own. A name with
 * no room left (MAX_PERFORMERS) is not recorded, so it comes in once a card
 * is free.
 *
 * A person the website renames after they came in (a typo fixed on the bill)
 * has their card renamed to match, unless the host has renamed or removed it
 * since. `changed` says whether there is anything to save.
 */
export function addListed(
  lineup: Lineup,
  listed: (string | ListedName)[],
  date: string,
  makeId: (n: number) => string
): { lineup: Lineup; added: string[]; renamed: [string, string][]; changed: boolean } {
  const entries = listed
    .map((entry) => (typeof entry === "string" ? { name: entry, key: nameKey(entry), ref: "" } : entry))
    .filter((entry) => entry.key);
  if (!entries.length) return { lineup, added: [], renamed: [], changed: false };
  const sameNight = lineup.listed?.date === date;
  const before = sameNight ? lineup.listed : undefined;
  const recorded = [...(before?.names ?? [])];
  const handled = new Set(recorded);
  const links = new Map((before?.links ?? []).map((link) => [link.ref, { ...link }]));
  let linksChanged = false;
  // Tonight's cards by name: the first card with each name.
  const onCards = new Map<string, string>();
  for (const performer of lineup.performers) {
    const key = nameKey(performer.name);
    if (key && !onCards.has(key) && tonights(performer, date)) onCards.set(key, performer.id);
  }
  let performers = lineup.performers;
  const ids = new Set(performers.map((performer) => performer.id));
  const room = Math.max(0, MAX_PERFORMERS - performers.length);
  const cards: Performer[] = [];
  const added: string[] = [];
  const renamed: [string, string][] = [];
  let n = 0;
  for (const { name, key, ref } of entries) {
    const link = ref ? links.get(ref) : undefined;
    if (link && link.key !== key) {
      // Renamed on the website since it came in. Its card follows, unless the host renamed or removed
      // it since, or another of tonight's cards has the new name already.
      const at = performers.findIndex((performer) => performer.id === link.card);
      const card = at >= 0 ? performers[at] : null;
      if (card && nameKey(card.name) === link.key && !onCards.has(key)) {
        performers = performers.map((performer, i) => (i === at ? { ...performer, name } : performer));
        renamed.push([card.name, name]);
        onCards.set(key, card.id);
      }
      link.key = key;
      linksChanged = true;
      if (!handled.has(key)) {
        handled.add(key);
        recorded.push(key);
      }
      continue;
    }
    if (handled.has(key)) {
      // Dealt with before the website's ids were kept: its card, if it has one, follows from now on.
      const card = onCards.get(key);
      if (ref && !link && card) {
        links.set(ref, { ref, card, key });
        linksChanged = true;
      }
      continue;
    }
    let cardId = onCards.get(key);
    if (!cardId) {
      if (cards.length >= room) continue;
      let id = makeId(n++);
      while (ids.has(id)) id = makeId(n++);
      ids.add(id);
      cards.push({ id, name, slots: emptySlots(lineup.timing.questions), timing: null, startedAt: null, stoppedAt: null, ranWith: null });
      added.push(name);
      cardId = id;
      onCards.set(key, id);
    }
    if (ref && !links.has(ref)) {
      links.set(ref, { ref, card: cardId, key });
      linksChanged = true;
    }
    handled.add(key);
    recorded.push(key);
  }
  if (sameNight && !cards.length && !renamed.length && !linksChanged && recorded.length === (before?.names.length ?? 0)) {
    return { lineup, added: [], renamed: [], changed: false };
  }
  const kept: ListedLink[] = [...links.values()].slice(-LISTED_NAMES_MAX);
  return {
    lineup: {
      ...lineup,
      performers: [...performers, ...cards],
      listed: kept.length ? { date, names: recorded.slice(-LISTED_NAMES_MAX), links: kept } : { date, names: recorded.slice(-LISTED_NAMES_MAX) },
    },
    added,
    renamed,
    changed: true,
  };
}

/** What the host is told when performers come in from the website, or are renamed to match it. */
export function listedNotice(added: string[], renamed: [string, string][] = []): string {
  const parts: string[] = [];
  if (added.length) {
    const more = added.length > 6 ? ` and ${added.length - 6} more` : "";
    parts.push(`Added tonight's performers from the website: ${added.slice(0, 6).join(", ")}${more}.`);
  }
  if (renamed.length) {
    const more = renamed.length > 3 ? ` and ${renamed.length - 3} more` : "";
    parts.push(`Renamed to match the website: ${renamed.slice(0, 3).map(([from, to]) => `${from} → ${to}`).join(", ")}${more}.`);
  }
  return parts.join(" ");
}
