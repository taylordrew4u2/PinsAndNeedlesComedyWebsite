import type { LiveSelection } from "./live-selection.ts";
import { matchesSearch } from "./questions.ts";
import type { Lineup } from "./segment.ts";
import type { Submission } from "./types.ts";

/**
 * The Questions screen: every question the show holds, in one list, each
 * with where it sits now. Pure, so the phone screen and the tests agree.
 */

/** Where a question sits now. */
export type Place =
  | { at: "screen" }
  | { at: "set"; performerId: string; performer: string; slot: number }
  | { at: "waiting" }
  | { at: "shown" }
  | { at: "archived" };

export type BoardRow = { question: Submission; place: Place };

/** The tabs along the top of the screen. */
export const FILTERS = ["all", "waiting", "sets", "shown", "archived"] as const;
export type Filter = (typeof FILTERS)[number];

export const FILTER_LABELS: Record<Filter, string> = {
  all: "All",
  waiting: "Waiting",
  sets: "In sets",
  shown: "Shown",
  archived: "Archived",
};

type Board = {
  submissions: Submission[];
  shown: Submission[];
  archived: Submission[];
  /** The records behind questions waiting in a card; missing from an older server. */
  inSets?: Submission[];
  selected: LiveSelection | null;
  lineup: Lineup;
};

/** A performer's card label: their name, or "Performer 2" while it has none. */
export function performerLabel(lineup: Lineup, performerId: string): string {
  const index = lineup.performers.findIndex((performer) => performer.id === performerId);
  const performer = lineup.performers[index];
  return performer?.name.trim() || `Performer ${index + 1}`;
}

/**
 * Every question once, in show order: on screen, then the cards in lineup
 * order, then waiting (oldest first, as they arrived), shown, archived. A
 * card's copy of a question whose record is gone is still listed, so the
 * host can fix or clear what a set is about to put up.
 */
export function boardRows(board: Board): BoardRow[] {
  const rows: BoardRow[] = [];
  const seen = new Set<string>();
  const byId = new Map<string, Submission>();
  for (const list of [board.inSets ?? [], board.submissions, board.shown, board.archived]) for (const item of list) if (!byId.has(item.id)) byId.set(item.id, item);
  const add = (question: Submission, place: Place) => {
    if (seen.has(question.id)) return;
    seen.add(question.id);
    rows.push({ question, place });
  };
  const fromCopy = (copy: LiveSelection): Submission =>
    byId.get(copy.submissionId) ?? { id: copy.submissionId, decision: copy.question, name: copy.name, createdAt: "", status: "open", drawnAt: "" };

  if (board.selected) add(fromCopy(board.selected), { at: "screen" });
  for (const performer of board.lineup.performers) {
    performer.slots.forEach((slot, index) => {
      if (slot) add(fromCopy(slot), { at: "set", performerId: performer.id, performer: performerLabel(board.lineup, performer.id), slot: index });
    });
  }
  for (const item of [...board.submissions].sort(byArrival)) add(item, { at: "waiting" });
  for (const item of board.shown) add(item, { at: "shown" });
  for (const item of board.archived) add(item, { at: "archived" });
  return rows;
}

function byArrival(a: Submission, b: Submission): number {
  return (a.createdAt || "").localeCompare(b.createdAt || "") || a.id.localeCompare(b.id);
}

/** The rows a tab and a search show. "Shown" includes the one on screen now; "All" leaves out the archive. */
export function filterRows(rows: BoardRow[], filter: Filter, query: string): BoardRow[] {
  return rows.filter(({ question, place }) => {
    if (!matchesSearch(question, query)) return false;
    // Archived questions stay out of sight unless the Archived tab is asked for.
    if (filter === "all") return place.at !== "archived";
    if (filter === "sets") return place.at === "set";
    if (filter === "shown") return place.at === "shown" || place.at === "screen";
    return place.at === filter;
  });
}

/** How many rows each tab holds, for the counts on the tabs. */
export function filterCounts(rows: BoardRow[]): Record<Filter, number> {
  const counts: Record<Filter, number> = { all: 0, waiting: 0, sets: 0, shown: 0, archived: 0 };
  for (const row of rows) for (const filter of FILTERS) if (filterRows([row], filter, "").length) counts[filter] += 1;
  return counts;
}

/** Where a question came from, in a word for its badge. */
export function sourceLabel(question: Submission): string {
  if (question.source === "host") return "Pre-loaded";
  if (question.source === "text") return "Texted";
  return "Submitted";
}

/** What its place reads as on the row. */
export function placeLabel(place: Place): string {
  switch (place.at) {
    case "screen": return "On screen now";
    case "set": return `${place.performer} · Q${place.slot + 1}`;
    case "waiting": return "Waiting";
    case "shown": return "Shown";
    case "archived": return "Archived";
  }
}

/** The lineup as the API takes it: ids only for the questions (the same shape as the Sets panel's). */
export type SlotInput = { id: string; name: string; slots: (string | null)[] }[];

/**
 * Questions into one performer's empty slots, in order, from slot `from` on
 * (the slots before it have already run on the set on stage). Questions
 * already in a card are skipped, so none is ever in two. `placed` counts the
 * ones that found a slot; the rest stay waiting.
 */
export function fillSlots(input: SlotInput, performerId: string, ids: string[], from = 0): { input: SlotInput; placed: number } {
  const next = input.map((entry) => ({ ...entry, slots: [...entry.slots] }));
  const target = next.find((entry) => entry.id === performerId);
  if (!target) return { input, placed: 0 };
  const taken = new Set(next.flatMap((entry) => entry.slots).filter((id): id is string => Boolean(id)));
  let placed = 0;
  for (const id of ids) {
    if (taken.has(id)) continue;
    const slot = target.slots.findIndex((entry, index) => index >= from && !entry);
    if (slot === -1) break;
    target.slots[slot] = id;
    taken.add(id);
    placed += 1;
  }
  return { input: next, placed };
}

/** A question out of its slot, back to waiting. Null when that slot holds something else now. */
export function clearSlot(input: SlotInput, performerId: string, slot: number, id: string): SlotInput | null {
  const target = input.find((entry) => entry.id === performerId);
  if (!target || target.slots[slot] !== id) return null;
  return input.map((entry) => entry.id !== performerId ? entry : { ...entry, slots: entry.slots.map((value, index) => (index === slot ? null : value)) });
}

/**
 * The lineup as it will look once `input` is saved, to show at once while it
 * saves: each slot carries its question's words, from the cards or from
 * `questions` for one newly put in.
 */
export function lineupWith(lineup: Lineup, input: SlotInput, questions: Submission[] = []): Lineup {
  const known = new Map<string, LiveSelection>();
  for (const performer of lineup.performers) for (const slot of performer.slots) if (slot) known.set(slot.submissionId, slot);
  for (const question of questions) if (!known.has(question.id)) known.set(question.id, { submissionId: question.id, question: question.decision, name: question.name.trim() });
  const old = new Map(lineup.performers.map((performer) => [performer.id, performer]));
  return {
    ...lineup,
    performers: input.map((entry) => {
      const before = old.get(entry.id);
      return {
        id: entry.id,
        name: entry.name,
        slots: entry.slots.map((id) => (id ? known.get(id) ?? null : null)),
        timing: before?.timing ?? null,
        startedAt: before?.startedAt ?? null,
        stoppedAt: before?.stoppedAt ?? null,
        ranWith: before?.ranWith ?? null,
      };
    }),
  };
}
