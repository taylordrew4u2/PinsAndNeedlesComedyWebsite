import type { Show, Submission, WeeklyPage } from "./types";
import type { Space } from "./space.ts";
import { formatTime, isUpcoming, nyInstant, nyToday } from "./shows.ts";
import { emptySeo, slugify } from "./seo.ts";

/**
 * Hard caps on what the public form accepts. Room to tell the story — people
 * want to explain themselves, and the explanation is usually the funny part —
 * while still being something a host can read aloud without losing the room.
 */
export const DECISION_MAX = 600;
export const NAME_MAX = 60;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/**
 * Clean up one submission from the form. Returns null when there is nothing
 * usable, which the route turns into a 400.
 *
 * The decision keeps its line breaks — people write a short paragraph, or a
 * list of the reasons they shouldn't — but everything else is tidied: control
 * characters go, runs of spaces collapse, and a wall of blank lines becomes
 * one. The name is a single line, and is dropped entirely unless the sender
 * asked to be named: the form sends `anonymous: true` by default, so a name
 * typed and then un-ticked should not survive.
 */
export function sanitizeSubmission(input: unknown): { decision: string; name: string } | null {
  if (typeof input !== "object" || input === null) return null;
  const raw = input as { decision?: unknown; name?: unknown; anonymous?: unknown };

  const decision = cleanBody(raw.decision, DECISION_MAX);
  if (!decision) return null;

  const named = raw.anonymous === false;
  const name = named ? cleanLine(raw.name, NAME_MAX) : "";
  return { decision, name };
}

/** How many questions the host can preload in one go. */
export const PRELOAD_MAX = 50;

/**
 * Questions the host types into the control center ahead of time: one per
 * line, blank lines skipped, repeats dropped. The optional name goes on every
 * one, the same as a sender who ticked "Put my name on it".
 */
export function parsePreload(input: unknown): { decisions: string[]; name: string } | null {
  if (typeof input !== "object" || input === null) return null;
  const raw = input as { text?: unknown; name?: unknown };
  if (typeof raw.text !== "string") return null;
  const seen = new Set<string>();
  const decisions: string[] = [];
  for (const line of raw.text.split(/\r\n?|\n/)) {
    const decision = cleanLine(line, DECISION_MAX);
    const key = decision.toLowerCase();
    if (!decision || seen.has(key)) continue;
    seen.add(key);
    decisions.push(decision);
  }
  if (!decisions.length) return null;
  return { decisions: decisions.slice(0, PRELOAD_MAX), name: cleanLine(raw.name, NAME_MAX) };
}

/**
 * One line: every kind of whitespace becomes a single space. Control
 * characters become spaces rather than vanishing, so a name pasted across
 * two lines reads as "Sam Drew" and not "SamDrew".
 */
function cleanLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

/** Several lines: paragraph breaks survive, everything else is tidied away. */
function cleanBody(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    // Control characters, except the newline we just normalised.
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/ +/g, " ")
    .replace(/ *\n */g, "\n")
    // At most one blank line between paragraphs.
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * The time half of a submission id: YYYYMMDDHHMMSSmmm in UTC, fixed width so
 * ids sort by age as plain strings. Shared with the counter below, so the two
 * can never disagree about the format.
 */
export const ID_STAMP_LENGTH = 17;

export function idStamp(now: Date): string {
  return now.toISOString().replace(/[-:.TZ]/g, "").slice(0, ID_STAMP_LENGTH);
}

/** A sortable id: the timestamp first so a directory listing comes back in order. */
export function submissionId(now: Date = new Date()): string {
  return `${idStamp(now)}-${Math.random().toString(36).slice(2, 8)}`;
}

const ID_SHAPE = new RegExp(`^\\d{${ID_STAMP_LENGTH}}-[a-z0-9]+$`);

/**
 * How many submissions came in since `since`, read from the ids alone.
 *
 * This is what the public count on the page is built from, and why it is a
 * single directory listing rather than a read of every file: forty phones in
 * the room polling a number must not turn into forty times five hundred reads
 * a minute. Opening the files would only tell us which have been drawn, and
 * the page says "decisions in so far" — a number that shouldn't tick backwards
 * when the host pulls one out anyway.
 */
export function countIdsSince(ids: string[], since: Date | null): number {
  const floor = since ? idStamp(since) : "";
  return ids.filter(
    (id) => ID_SHAPE.test(id) && (!floor || id.slice(0, ID_STAMP_LENGTH) >= floor)
  ).length;
}

/** The subset a host needs on stage, most recent first. */
export function sortSubmissions(list: Submission[]): Submission[] {
  return [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/**
 * How long a show night lasts past midnight: until 6 AM New York the morning
 * after. A show that runs late is still tonight's at 12:30, and the room has
 * long gone home by six.
 */
const NIGHT_ENDS_HOURS = 6;

/** The show night an instant belongs to, as a New York calendar date. */
function showNight(at: Date): string {
  return nyToday(new Date(at.getTime() - NIGHT_ENDS_HOURS * 3_600_000));
}

/**
 * The date of the most recent show night that is over, or "" if none is.
 * Cancelled and postponed nights don't count: nobody read those questions
 * out.
 *
 * Over means the morning after, not midnight. Cutting at midnight emptied the
 * Control Center in the middle of a late show and took the question on the
 * projector down with it.
 */
export function lastPastShowDate(shows: Show[], now: Date = new Date()): string {
  const tonight = showNight(now);
  let latest = "";
  for (const show of shows) {
    if (show.status === "cancelled" || show.status === "postponed") continue;
    if (show.date && show.date < tonight && show.date > latest) latest = show.date;
  }
  return latest;
}

/**
 * True for a question sent on or before a show that has since passed, so the
 * control center starts fresh the day after every show without anyone
 * pressing archive. A question sent after midnight during a late show belongs
 * to that show, and goes with it.
 */
export function isFromPastShow(submission: Submission, lastPast: string): boolean {
  if (!lastPast) return false;
  const sent = new Date(submission.createdAt);
  return !Number.isNaN(sent.getTime()) && showNight(sent) <= lastPast;
}

/** One random open submission, or null when the pile is empty. */
export function pickRandom<T>(list: T[], random: () => number = Math.random): T | null {
  if (!list.length) return null;
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}

/**
 * The next calendar date (yyyy-mm-dd) on or after `today` that falls on the
 * weekly's weekday. `today` is a New York date from nyToday().
 */
export function nextDateForWeekday(weekday: WeeklyPage["weekday"], today: string): string {
  const target = WEEKDAYS.indexOf(weekday);
  const base = new Date(`${today}T12:00:00Z`);
  const current = base.getUTCDay();
  const ahead = (target - current + 7) % 7;
  base.setUTCDate(base.getUTCDate() + ahead);
  return base.toISOString().slice(0, 10);
}

/** Weeks between nights of the run: 1 unless the weekly says 2 or more. */
export function weeksBetweenNights(weekly: Pick<WeeklyPage, "everyWeeks">): number {
  const weeks = Math.floor(Number(weekly.everyWeeks));
  return weeks >= 2 ? weeks : 1;
}

/** "every Thursday", "every other Thursday", "every 3 weeks on Thursday" */
export function weeklyEvery(weekly: Pick<WeeklyPage, "everyWeeks" | "weekday">): string {
  const weeks = weeksBetweenNights(weekly);
  if (weeks === 1) return `every ${weekly.weekday}`;
  if (weeks === 2) return `every other ${weekly.weekday}`;
  return `every ${weeks} weeks on ${weekly.weekday}`;
}

/**
 * The next night of the run on or after `today` (a New York date).
 *
 * Weekly, that is just the next matching weekday. When the show skips weeks
 * it is the next matching weekday a whole number of runs away from
 * `anchorDate`, so an Oct 22 anchor gives Nov 5, Nov 19, Dec 3. An anchor
 * that is blank or on the wrong weekday is not trusted, and the run falls
 * back to the next matching weekday rather than guessing.
 */
export function nextNightOfRun(
  weekly: Pick<WeeklyPage, "everyWeeks" | "weekday" | "anchorDate">,
  today: string
): string {
  const first = nextDateForWeekday(weekly.weekday, today);
  const weeks = weeksBetweenNights(weekly);
  const anchor = weekly.anchorDate || "";
  if (weeks === 1 || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) return first;
  if (WEEKDAYS[new Date(`${anchor}T12:00:00Z`).getUTCDay()] !== weekly.weekday) return first;
  const apart = Math.round((Date.parse(`${first}T12:00:00Z`) - Date.parse(`${anchor}T12:00:00Z`)) / (7 * 86_400_000));
  const off = ((apart % weeks) + weeks) % weeks;
  return off === 0 ? first : addDays(first, (weeks - off) * 7);
}

/**
 * The published night of this series that is coming up next, if one has been
 * entered. The page falls back to its own standing details when there isn't.
 */
export function nextWeeklyShow(shows: Show[], weekly: WeeklyPage, today: string): Show | null {
  return (
    shows
      .filter((show) => show.published && show.date && show.series === weekly.slug)
      .filter((show) => isUpcoming(show, today))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0] ?? null
  );
}

/**
 * A ready-to-edit Show for the weekly's next night: date, times, venue and
 * price copied from the standing details, so the only thing left to type is
 * the bill. Starts unpublished.
 */
export function newWeeklyShow(weekly: WeeklyPage, today: string, now: Date = new Date()): Show {
  const date = nextNightOfRun(weekly, today);
  const stamp = now.getTime().toString(36);
  return {
    id: `show-${stamp}`,
    slug: slugify(`${weekly.slug} ${date}`),
    title: weekly.title,
    tagline: weekly.tagline,
    date,
    doorsTime: weekly.doorsTime,
    startTime: weekly.startTime,
    endTime: "",
    venueName: weekly.venueName,
    venueUrl: weekly.venueUrl,
    address: weekly.address,
    city: weekly.city,
    region: weekly.region,
    postalCode: weekly.postalCode,
    country: "US",
    mapUrl: weekly.mapUrl,
    roomNote: weekly.roomNote,
    ticketUrl: "",
    ticketLabel: "",
    price: weekly.price,
    currency: "USD",
    ageRestriction: weekly.ageRestriction,
    status: "scheduled",
    posterUrl: weekly.posterUrl,
    posterAlt: weekly.posterAlt,
    description: "",
    lineup: [],
    photos: [],
    recapSlug: "",
    instagramUrl: "",
    series: weekly.slug,
    published: false,
    featured: false,
    seo: emptySeo(),
  };
}

/** "Every other Thursday · Doors 8:00 PM · Show 9:00 PM" */
export function weeklyScheduleLine(weekly: WeeklyPage): string {
  const every = weeklyEvery(weekly);
  const parts = [every.charAt(0).toUpperCase() + every.slice(1)];
  if (weekly.doorsTime) parts.push(`Doors ${formatTime(weekly.doorsTime)}`);
  if (weekly.startTime) parts.push(`Show ${formatTime(weekly.startTime)}`);
  return parts.join(" · ");
}

/** "Pixelated Records — 792 Onderdonk Ave, Ridgewood" */
export function weeklyVenueLine(weekly: WeeklyPage): string {
  const where = [weekly.address, weekly.city].filter(Boolean).join(", ");
  if (weekly.venueName && where) return `${weekly.venueName} — ${where}`;
  return weekly.venueName || where;
}

/** Plain-text brief for llms.txt and AI summaries. */
export function weeklySummary(weekly: WeeklyPage): string {
  return [
    `${weekly.title}: ${weekly.tagline}`,
    `${weeklyScheduleLine(weekly)} at ${weeklyVenueLine(weekly)}.`,
    weekly.price ? `${weekly.price}.` : "",
    weekly.ageRestriction ? `${weekly.ageRestriction}.` : "",
  ]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * When the form is open.
 *
 * The point of the window is that the person sending a decision is in the
 * room. Leave it open all week and you collect a pile from the internet; open
 * it an hour before the show and everything in the pile belongs to someone
 * sitting there when it gets read out. `openMinutesBefore` counts back from
 * the show's start time, `closeMinutesAfter` counts forward from it, and both
 * are editable in the admin because a night that starts late shouldn't need a
 * deploy.
 */
export type SubmissionWindow = {
  open: boolean;
  /** The occurrence this window belongs to, as a New York calendar date. */
  date: string;
  /** ISO instants, or "" when the weekly has no start time set. */
  opensAt: string;
  closesAt: string;
  /** "Thursday at 8:00 PM" — for the closed panel on the page. */
  opensLabel: string;
  /** Shut by the host's "Close questions now", not by the clock. */
  closedByHost?: boolean;
};

/**
 * The window around the next occurrence of the weekly. Prefers a published
 * night of the series (its date and start time win, because that is the one
 * the host actually typed) and falls back to the standing details.
 *
 * Once an occurrence's window has closed, this rolls forward to the next one,
 * so the page never advertises a door that shut two hours ago. A window that
 * runs past midnight stays last night's until it closes: the calendar moving
 * on at 12:00 must not shut the form an hour early and point at next week.
 */
export function submissionWindow(
  weekly: WeeklyPage,
  shows: Show[],
  now: Date = new Date()
): SubmissionWindow {
  const today = nyToday(now);
  const yesterday = addDays(today, -1);
  // The night the window was on yesterday, if that was yesterday's own night.
  // Worked out exactly as yesterday would have, so a night moved to another
  // date is not reopened just because the weekday matches.
  const lastNight = nextOccurrence(weekly, shows, yesterday);
  const stillOn =
    lastNight.date === yesterday && lastNight.closesAt && now.getTime() <= lastNight.closesAt.getTime();

  const first = stillOn ? lastNight : nextOccurrence(weekly, shows, today);
  // Past its close? The night is over — point at the next night of the run.
  const current =
    first.closesAt && now.getTime() > first.closesAt.getTime()
      ? occurrence(weekly, addDays(first.date, 7 * weeksBetweenNights(weekly)), undefined)
      : first;

  // The host closed questions from the Control Center. No countdown either:
  // the door is not opening by itself, so the page must not promise a time.
  if (closedByHost(weekly, now)) {
    return { open: false, date: current.date, opensAt: "", closesAt: "", opensLabel: "", closedByHost: true };
  }

  const openNow = weekly.alwaysOpen
    ? true
    : Boolean(
        current.opensAt &&
          current.closesAt &&
          now.getTime() >= current.opensAt.getTime() &&
          now.getTime() <= current.closesAt.getTime()
      );

  return {
    open: openNow,
    date: current.date,
    opensAt: current.opensAt?.toISOString() ?? "",
    closesAt: current.closesAt?.toISOString() ?? "",
    opensLabel: current.opensAt
      ? labelFor(current.date, current.opensAt, weekly.weekday, today)
      : "",
  };
}

/**
 * True while the host's "Close questions now" holds. A stamp that does not
 * parse holds nothing, so a damaged record can only ever leave the form on
 * its schedule, never shut it for good.
 */
export function closedByHost(weekly: Pick<WeeklyPage, "closedUntil">, now: Date = new Date()): boolean {
  const until = Date.parse(weekly.closedUntil || "");
  return Number.isFinite(until) && now.getTime() < until;
}

/**
 * What "Close questions now" saves over the weekly settings.
 *
 * The manual open goes. The close itself lasts until the end of tonight's
 * scheduled window — the host is stopping tonight's pile, and a close nobody
 * remembered to undo must not quietly shut next week's show as well. On a day
 * with no window left (another day, or after the door has shut) the schedule
 * already keeps the form closed, so there is nothing to hold.
 *
 * The moment of the close is kept too, so texts sent before it still count
 * (see sentBeforeClose).
 */
export function closeQuestions(
  weekly: WeeklyPage,
  shows: Show[],
  now: Date = new Date()
): { alwaysOpen: false; closedUntil: string; closedAt: string } {
  const scheduled = submissionWindow({ ...weekly, alwaysOpen: false, closedUntil: "" }, shows, now);
  const tonight = scheduled.open || scheduled.date === nyToday(now);
  return { alwaysOpen: false, closedUntil: tonight ? scheduled.closesAt : "", closedAt: now.toISOString() };
}

/**
 * How long Google Voice can take to forward a text to the mailbox. A text
 * that lands this soon after the close was most likely sent before it.
 */
export const FORWARDING_GRACE_MS = 2 * 60_000;

/**
 * Whether a forwarded text found while the host has questions closed was sent
 * before the close, and so still belongs in the pile.
 *
 * The mailbox is only read when the Control Center polls, and Voice adds its
 * own delay, so the texts sent in answer to "last call" are usually still
 * unread when the host presses Close questions now. They were sent while
 * questions were open, the same as a form sent a second before, and are
 * kept. Only what reached the mailbox after the close (allowing for the
 * forwarding delay) is dropped. When either time is missing there is no
 * telling, and a question kept by mistake costs the host a glance where one
 * dropped is gone for good.
 */
export function sentBeforeClose(
  weekly: Pick<WeeklyPage, "closedAt">,
  arrivedAt: Date | string | undefined
): boolean {
  const closed = Date.parse(weekly.closedAt || "");
  const arrived = arrivedAt instanceof Date ? arrivedAt.getTime() : Date.parse(arrivedAt || "");
  if (!Number.isFinite(closed) || !Number.isFinite(arrived)) return true;
  return arrived <= closed + FORWARDING_GRACE_MS;
}

/**
 * Whether a forwarded text was sent before tonight's window opened: left
 * unread in the mailbox since an earlier night, or sent between shows. The
 * form would have turned it away then, so it is turned away now too, never
 * added to tonight's pile as a new question. Allowing for the forwarding
 * delay, a text sent just before the doors opened still counts.
 *
 * Not while the host holds questions open by hand: every text is wanted
 * then, and the next scheduled opening may still be days away. When either
 * time is missing there is no telling, and the text counts as in time.
 */
export function sentBeforeOpen(
  weekly: Pick<WeeklyPage, "alwaysOpen">,
  window: Pick<SubmissionWindow, "opensAt">,
  sentAt: Date | string | undefined
): boolean {
  if (weekly.alwaysOpen) return false;
  const opened = Date.parse(window.opensAt || "");
  const sent = sentAt instanceof Date ? sentAt.getTime() : Date.parse(sentAt || "");
  if (!Number.isFinite(opened) || !Number.isFinite(sent)) return false;
  return sent < opened - FORWARDING_GRACE_MS;
}

/**
 * What the mailbox intake does with forwarded texts right now. In the window
 * they are added. While the host has questions closed they are read, and the
 * ones sent after the close dropped (see sentBeforeClose), the same as the
 * form turning someone away, so opening again later never floods the pile
 * with everything sent meanwhile. Otherwise (outside the hours, or the page
 * switched off) the mailbox is left alone, and the texts come in once the
 * window opens.
 */
export function textIntake(
  weekly: Pick<WeeklyPage, "enabled">,
  window: Pick<SubmissionWindow, "open" | "closedByHost">
): "add" | "drop" | "wait" {
  if (!weekly.enabled) return "wait";
  if (window.open) return "add";
  return window.closedByHost ? "drop" : "wait";
}

/** What the form says while the host has questions closed. */
export const HOST_CLOSED_TEXT = "Submissions are closed right now.";

/**
 * The window for a space. The live show keeps its clock; the dress rehearsal
 * is a practice copy with no clock at all — its form is always open, so it can
 * be tried at any hour without touching the real window.
 */
export function windowFor(
  space: Space,
  weekly: WeeklyPage,
  shows: Show[],
  now: Date = new Date()
): SubmissionWindow {
  if (space === "rehearsal") return { open: true, date: "", opensAt: "", closesAt: "", opensLabel: "" };
  return submissionWindow(weekly, shows, now);
}

/**
 * The next occurrence as seen on `day`: a published night of the series on or
 * after it, or else the next night of the run (every week, or every other).
 */
function nextOccurrence(weekly: WeeklyPage, shows: Show[], day: string) {
  const show = nextWeeklyShow(shows, weekly, day);
  return occurrence(weekly, show?.date || nextNightOfRun(weekly, day), show?.startTime);
}

function occurrence(
  weekly: WeeklyPage,
  date: string,
  startTime: string | undefined
): { date: string; opensAt: Date | null; closesAt: Date | null } {
  const start = nyInstant(date, startTime || weekly.startTime);
  if (!start) return { date, opensAt: null, closesAt: null };
  return {
    date,
    opensAt: new Date(start.getTime() - clamp(weekly.openMinutesBefore, 0, 10_080) * 60_000),
    closesAt: new Date(start.getTime() + clamp(weekly.closeMinutesAfter, 0, 10_080) * 60_000),
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function addDays(date: string, days: number): string {
  const base = new Date(`${date}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/**
 * "Thursday at 8:00 PM", or "tonight at 8:00 PM" when that is today.
 *
 * Naming the weekday on the day itself reads as though it means next week,
 * which is exactly wrong for somebody holding a flyer in the afternoon.
 */
function labelFor(
  date: string,
  opensAt: Date,
  fallbackWeekday: WeeklyPage["weekday"],
  today: string
): string {
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  }).format(opensAt);

  if (date === today) return `tonight at ${clock}`;
  if (date === addDays(today, 1)) return `tomorrow at ${clock}`;

  const weekday = WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()] ?? fallbackWeekday;
  return `${weekday} at ${clock}`;
}

/**
 * The closed-panel copy with `{when}` filled in. Falls back to dropping the
 * placeholder cleanly when the weekly has no start time to count back from.
 */
export function closedMessage(weekly: WeeklyPage, window: SubmissionWindow): string {
  // "Opens tonight at 8" would be wrong here: it opens when the host says so.
  if (window.closedByHost) return HOST_CLOSED_TEXT;
  const text = weekly.closedText || "";
  if (!text.includes("{when}")) return text;
  if (!window.opensLabel) {
    return text.replace(/\s*—?\s*\{when\}/g, "").replace(/\s+/g, " ").trim();
  }
  return text.replace(/\{when\}/g, window.opensLabel);
}
