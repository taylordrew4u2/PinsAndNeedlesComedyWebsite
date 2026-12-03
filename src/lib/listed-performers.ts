import { nyInstant, nyToday } from "./shows.ts";
import { LISTED_NAMES_MAX, MAX_PERFORMERS, cleanPerformerName, emptySlots, type Lineup, type Performer } from "./segment.ts";
import type { Show, WeeklyPage } from "./types.ts";

/**
 * Tonight's performers, straight off the website.
 *
 * When the public shows page already lists who is on tonight, the Control
 * Center adds them as performer cards by itself, so the host never types the
 * bill in twice. Each name comes in once a night: a card the host deletes
 * stays deleted, and a name already on a card is not added again. A name put
 * on the bill later in the day comes in on the next check.
 */

/** A show runs late: until 5am, "tonight" is still the night the show started. */
const NIGHT_ENDS_HOUR = 5;

/** The show night `now` belongs to, as a New York yyyy-mm-dd. */
export function showNight(now: Date): string {
  return nyToday(new Date(now.getTime() - NIGHT_ENDS_HOUR * 3_600_000));
}

/** How names are compared: case, accents, spacing and punctuation aside. */
export function nameKey(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** Roles that mean a set on stage, whatever else the role says ("Comedian & host" is still a comic). */
const SET_ROLE = /comed|comic|stand\s*-?\s*up|headlin|featur|opener|opening|closer|guest|perform|roast|improv|storytell/i;
/** Roles on a bill that do not get a set: the host runs the show, the rest are not on stage. */
const NO_SET_ROLE = /host|emcee|\bm\.?\s?c\b|produc|tattoo|vendor|merch|\bdj\b|music|\bband\b|singer|sound|photo|video|bartend|sponsor|staff|crew/i;

/** Whether someone on the bill gets a set. A bill with no roles (the show's own lineup feed) is all performers. */
export function getsASet(role: string): boolean {
  const value = (role || "").trim();
  if (!value) return true;
  if (SET_ROLE.test(value)) return true;
  return !NO_SET_ROLE.test(value);
}

/** Tonight's shows: published, on the date and going ahead. The weekly show wins when there is more than one. */
function tonightsShows(shows: Show[], weekly: Pick<WeeklyPage, "slug">, date: string): Show[] {
  const on = shows.filter((show) => show.published && show.date === date && show.status !== "cancelled" && show.status !== "postponed");
  const weeklyNights = weekly.slug ? on.filter((show) => show.series === weekly.slug) : [];
  return weeklyNights.length ? weeklyNights : on;
}

/** The names on tonight's bill that get a set, in the order the website lists them. */
export function listedNames(shows: Show[], weekly: Pick<WeeklyPage, "slug">, date: string): string[] {
  const names: string[] = [];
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
      names.push(name);
    }
  }
  return names;
}

/** When tonight's show starts, or null when no time is known for it. */
export function showStart(shows: Show[], weekly: Pick<WeeklyPage, "slug" | "startTime" | "doorsTime">, date: string): Date | null {
  const show = tonightsShows(shows, weekly, date)[0];
  return nyInstant(date, show?.startTime || show?.doorsTime || weekly.startTime || weekly.doorsTime || "");
}

/**
 * Tonight's listed names added to the lineup as new cards at the end, each
 * empty and on the lineup's timing. Skipped: a name already dealt with
 * tonight (see ListedRecord), and a name already on a card, which then counts
 * as dealt with. A name with no room left (MAX_PERFORMERS) is not recorded,
 * so it comes in once a card is free. `changed` says whether there is
 * anything to save.
 */
export function addListed(
  lineup: Lineup,
  names: string[],
  date: string,
  makeId: (n: number) => string
): { lineup: Lineup; added: string[]; changed: boolean } {
  if (!names.length) return { lineup, added: [], changed: false };
  const sameNight = lineup.listed?.date === date;
  const recorded = sameNight ? [...(lineup.listed?.names ?? [])] : [];
  const handled = new Set(recorded);
  const onCards = new Set(lineup.performers.map((performer) => nameKey(performer.name)).filter(Boolean));
  const ids = new Set(lineup.performers.map((performer) => performer.id));
  const room = Math.max(0, MAX_PERFORMERS - lineup.performers.length);
  const cards: Performer[] = [];
  const added: string[] = [];
  let n = 0;
  for (const name of names) {
    const key = nameKey(name);
    if (!key || handled.has(key)) continue;
    if (!onCards.has(key)) {
      if (cards.length >= room) continue;
      let id = makeId(n++);
      while (ids.has(id)) id = makeId(n++);
      ids.add(id);
      cards.push({ id, name, slots: emptySlots(lineup.timing.questions), timing: null, startedAt: null, stoppedAt: null, ranWith: null });
      added.push(name);
    }
    handled.add(key);
    recorded.push(key);
  }
  if (sameNight && recorded.length === (lineup.listed?.names.length ?? 0)) return { lineup, added: [], changed: false };
  return {
    lineup: { ...lineup, performers: [...lineup.performers, ...cards], listed: { date, names: recorded.slice(-LISTED_NAMES_MAX) } },
    added,
    changed: true,
  };
}

/** What the host is told when performers come in from the website. */
export function listedNotice(added: string[]): string {
  if (!added.length) return "";
  const shown = added.slice(0, 6).join(", ");
  const more = added.length > 6 ? ` and ${added.length - 6} more` : "";
  return `Added tonight's performers from the website: ${shown}${more}.`;
}
