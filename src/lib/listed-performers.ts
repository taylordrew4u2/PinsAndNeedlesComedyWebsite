import { nyInstant, nyToday } from "./shows.ts";
import { LISTED_NAMES_MAX, LISTED_SETS_MAX, MAX_PERFORMERS, cleanPerformerName, emptySlots, type Lineup, type ListedLink, type Performer } from "./segment.ts";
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
const NO_SET_ROLE = /host|emcee|\bm\.?\s?c\b|produc|tattoo|pierc(?:er|ing)|artist|vendor|merch|\bdj\b|music|\bband\b|singer|sound|photo|video|bartend|sponsor|staff|crew/i;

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

/** A set started more than this before the listed start is the screen being tried out, not the show. */
const EARLIEST_SET_MS = 10 * 60_000;
/** A set stopped sooner than this (or than half its own length, on a spot shorter than twice this) was the screen being tried out, not a set. */
const SHORTEST_SET_MS = 2 * 60_000;
/** This long after the listed start, the show is on or over even if no set was timed (questions put up by hand). */
const SHOW_OVER_AFTER_MS = 90 * 60_000;

/** When a card's last set started, if it has run long enough by `now` to be a set rather than a try-out. */
function setStart(performer: Performer, lineup: Lineup, now: number): number | null {
  const at = performer.startedAt ? Date.parse(performer.startedAt) : NaN;
  if (!Number.isFinite(at)) return null;
  const full = (performer.ranWith ?? performer.timing ?? lineup.timing).setMs;
  const stopped = performer.stoppedAt ? Date.parse(performer.stoppedAt) : NaN;
  const end = Math.min(Number.isFinite(stopped) ? stopped : at + full, now);
  return end - at >= Math.min(SHORTEST_SET_MS, full / 2) ? at : null;
}

/**
 * Whether tonight's show is on or over, for "Start a fresh show": then the
 * record of the website's bill stays, so the lineup does not fill straight
 * back up with the performers who just went on. Until then (last week's cards
 * left over, a late start, a set tried out on the screen) it goes, and
 * tonight's performers come back in. Before the listed start the show is
 * not on, whatever was tried on the screen. After it, a set run tonight says
 * it is: one on a card, or one remembered in the record after its card went
 * (see rememberSets). Only a set from shortly before the listed start on
 * counts, and only one that ran long enough to be a set. Failing that, the
 * clock does, well after the listed start.
 */
export function showUnderway(lineup: Lineup, start: Date | null, date: string, now: number): boolean {
  if (start && now < start.getTime()) return false;
  const from = start ? start.getTime() - EARLIEST_SET_MS : -Infinity;
  const counts = (at: number | null) => at !== null && Number.isFinite(at) && at >= from && showNight(new Date(at)) === date;
  if (lineup.performers.some((performer) => counts(setStart(performer, lineup, now)))) return true;
  if (lineup.listed?.date === date && (lineup.listed.sets ?? []).some((at) => counts(Date.parse(at)))) return true;
  return Boolean(start && now >= start.getTime() + SHOW_OVER_AFTER_MS);
}

/**
 * `after` with the sets that ran tonight on cards it no longer has written
 * into tonight's record, so a show cleared card by card ("Clear finished
 * cards", a card removed, a fresh show pressed a second time) still counts
 * as on at the next fresh show. Unchanged when no such card went.
 */
export function rememberSets(before: Lineup, after: Lineup, date: string, now: number): Lineup {
  const record = after.listed;
  if (!record || record.date !== date) return after;
  const still = new Set(after.performers.map((performer) => performer.id));
  const sets = before.performers.flatMap((performer) => {
    const at = still.has(performer.id) ? null : setStart(performer, before, now);
    return at !== null && performer.startedAt && showNight(new Date(at)) === date ? [performer.startedAt] : [];
  });
  if (!sets.length) return after;
  return { ...after, listed: { ...record, sets: [...(record.sets ?? []), ...sets].slice(-LISTED_SETS_MAX) } };
}

/** Whether a card is one of tonight's: not run yet, or run tonight. A card whose set ran on an earlier night is left over. */
function tonights(performer: Performer, date: string): boolean {
  const at = performer.startedAt ? Date.parse(performer.startedAt) : NaN;
  return !Number.isFinite(at) || showNight(new Date(at)) >= date;
}

/**
 * A card the website check makes: its id is the same for one name on one
 * night, whichever device's check makes it, so two checks at once (two
 * devices opening the Control Center together) make the same cards rather
 * than one set each. `attempt` steps past an id already taken.
 */
export function listedCardId(date: string, key: string, attempt = 0): string {
  let hash = 0x811c9dc5;
  for (const char of `${date}|${key}`) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `web-${date.replace(/-/g, "")}-${hash.toString(36)}${attempt ? `-${attempt}` : ""}`;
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
 * since. Cards go by name, though, since their questions are for that person:
 * when another of tonight's cards has the new name already, that card is
 * theirs from then on (two rows swapped), and when the old name is still on
 * the bill in another row, this row is someone else now and comes in as new.
 * A name a card was renamed away from no longer counts as dealt with: put
 * back on the bill later, in a row of its own, it gets a card again.
 * A website id under two names tonight (a show copied with its ids, a row
 * typed over) names no one person: those names come in by name alone.
 * `changed` says whether there is anything to save.
 */
export function addListed(
  lineup: Lineup,
  listed: (string | ListedName)[],
  date: string,
  makeId: (attempt: number, key: string) => string = (attempt, key) => listedCardId(date, key, attempt)
): { lineup: Lineup; added: string[]; renamed: [string, string][]; changed: boolean } {
  const given = listed
    .map((entry) => (typeof entry === "string" ? { name: entry, key: nameKey(entry), ref: "" } : entry))
    .filter((entry) => entry.key);
  if (!given.length) return { lineup, added: [], renamed: [], changed: false };
  const keysOf = new Map<string, Set<string>>();
  for (const { key, ref } of given) if (ref) keysOf.set(ref, (keysOf.get(ref) ?? new Set<string>()).add(key));
  const entries = given.map((entry) => (entry.ref && (keysOf.get(entry.ref)?.size ?? 0) > 1 ? { ...entry, ref: "" } : entry));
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
  const listedKeys = new Set(entries.map((entry) => entry.key));
  for (const { name, key, ref } of entries) {
    let link = ref ? links.get(ref) : undefined;
    if (link && link.key !== key) {
      // The website has another name under this id than the one that came in.
      const was = link;
      const named = onCards.get(key);
      linksChanged = true;
      if (!named && listedKeys.has(was.key)) {
        // The old name is still on tonight's bill in another row: this row is someone else now, and comes in as new.
        links.delete(ref);
        link = undefined;
      } else {
        // Its card: the one it came in as or, that gone, tonight's card with the old name.
        const cardId = performers.some((performer) => performer.id === was.card) ? was.card : onCards.get(was.key);
        const card = cardId ? performers.find((performer) => performer.id === cardId) : undefined;
        if (named) {
          // Another of tonight's cards has the new name already: that card is theirs from now on.
          was.card = named;
        } else if (card && nameKey(card.name) === was.key) {
          // Corrected on the website: its card follows, unless the host renamed or removed it since.
          performers = performers.map((performer) => (performer.id === card.id ? { ...performer, name } : performer));
          renamed.push([card.name, name]);
          if (onCards.get(was.key) === card.id) onCards.delete(was.key);
          onCards.set(key, card.id);
          was.card = card.id;
          // The old name has no card now, and the host did not take one away: back on the bill later
          // (in a row of its own), it comes in as new rather than counting as dealt with.
          if (!performers.some((performer) => nameKey(performer.name) === was.key && tonights(performer, date))) {
            handled.delete(was.key);
            const at = recorded.indexOf(was.key);
            if (at >= 0) recorded.splice(at, 1);
          }
        }
        was.key = key;
        if (!handled.has(key)) {
          handled.add(key);
          recorded.push(key);
        }
        continue;
      }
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
      let attempt = 0;
      let id = makeId(attempt, key);
      while (ids.has(id)) id = makeId(++attempt, key);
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
      listed: {
        date,
        names: recorded.slice(-LISTED_NAMES_MAX),
        ...(kept.length ? { links: kept } : {}),
        ...(before?.sets?.length ? { sets: before.sets } : {}),
      },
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
