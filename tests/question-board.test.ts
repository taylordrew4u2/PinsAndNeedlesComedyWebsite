import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardRows, clearSlot, fillSlots, filterCounts, filterRows, lineupWith, performerLabel, placeLabel, sourceLabel, type SlotInput,
} from "../src/lib/question-board.ts";
import { withEdit } from "../src/lib/questions.ts";
import { DEFAULT_TIMING, type Lineup, type Performer } from "../src/lib/segment.ts";
import type { Submission } from "../src/lib/types.ts";

const q = (id: string, decision: string, extra: Partial<Submission> = {}): Submission => ({
  id, decision, name: "", createdAt: `2026-12-01T21:00:0${id.length % 10}Z`, status: "open", drawnAt: "", ...extra,
});

const card = (id: string, name: string, slots: Performer["slots"], extra: Partial<Performer> = {}): Performer => ({
  id, name, slots, timing: null, startedAt: null, stoppedAt: null, ranWith: null, ...extra,
});

const lineup: Lineup = {
  timing: DEFAULT_TIMING,
  performers: [
    card("p1", "Sam", [{ submissionId: "in-set", question: "Should I move to Ohio?", name: "" }, null, null, null]),
    card("p2", "", [null, null, null, null]),
  ],
};

const board = {
  submissions: [q("w2", "Second one", { createdAt: "2026-12-01T21:05:00Z" }), q("w1", "First one", { createdAt: "2026-12-01T21:01:00Z", source: "host" })],
  shown: [q("live", "Up now", { shownAt: "2026-12-01T21:10:00Z" }), q("done", "Was up", { shownAt: "2026-12-01T21:02:00Z" })],
  archived: [q("old", "Last week")],
  inSets: [q("in-set", "Should I move to Ohio?", { source: "host" })],
  selected: { submissionId: "live", question: "Up now", name: "" },
  lineup,
};

test("every question is listed once, in show order, with where it sits", () => {
  const rows = boardRows(board);
  assert.deepEqual(rows.map((row) => [row.question.id, row.place.at]), [
    ["live", "screen"], ["in-set", "set"], ["w1", "waiting"], ["w2", "waiting"], ["done", "shown"], ["old", "archived"],
  ]);
  // A card's question uses its stored record, so it still says where it came from.
  assert.equal(sourceLabel(rows[1].question), "Pre-loaded");
  assert.equal(placeLabel(rows[1].place), "Sam · Q1");
});

test("a card's copy is listed even when its record is gone", () => {
  const rows = boardRows({ ...board, inSets: undefined });
  const row = rows.find((entry) => entry.question.id === "in-set");
  assert.equal(row?.question.decision, "Should I move to Ohio?");
  assert.equal(sourceLabel(row!.question), "Submitted");
});

test("tabs and search narrow the list; counts match the tabs", () => {
  const rows = boardRows(board);
  assert.deepEqual(filterRows(rows, "waiting", "").map((row) => row.question.id), ["w1", "w2"]);
  assert.deepEqual(filterRows(rows, "sets", "").map((row) => row.question.id), ["in-set"]);
  assert.deepEqual(filterRows(rows, "shown", "").map((row) => row.question.id), ["live", "done"]);
  assert.deepEqual(filterRows(rows, "all", "ohio").map((row) => row.question.id), ["in-set"]);
  assert.deepEqual(filterCounts(rows), { all: 5, waiting: 2, sets: 1, shown: 2, archived: 1 });
});

test("an unnamed card reads by its place in the lineup", () => {
  assert.equal(performerLabel(lineup, "p2"), "Performer 2");
  assert.equal(performerLabel(lineup, "p1"), "Sam");
});

test("source badges", () => {
  assert.equal(sourceLabel(q("a", "x", { source: "host" })), "Pre-loaded");
  assert.equal(sourceLabel(q("a", "x", { source: "text" })), "Texted");
  assert.equal(sourceLabel(q("a", "x")), "Submitted");
});

const input = (): SlotInput => [
  { id: "p1", name: "Sam", slots: ["in-set", null, null, null] },
  { id: "p2", name: "", slots: [null, null, null, null] },
];

test("new questions fill a comic's empty slots in order, never twice, from the first open one", () => {
  const { input: next, placed } = fillSlots(input(), "p1", ["a", "in-set", "b", "c", "d"]);
  assert.equal(placed, 3);
  assert.deepEqual(next[0].slots, ["in-set", "a", "b", "c"]);
  // Slots before `from` have run on the set on stage.
  assert.deepEqual(fillSlots(input(), "p2", ["a"], 2).input[1].slots, [null, null, "a", null]);
  assert.equal(fillSlots(input(), "nobody", ["a"]).placed, 0);
});

test("taking a question out of a set empties only its own slot", () => {
  assert.deepEqual(clearSlot(input(), "p1", 0, "in-set")?.[0].slots, [null, null, null, null]);
  assert.equal(clearSlot(input(), "p1", 0, "someone-else"), null);
});

test("the lineup shows new questions at once while it saves", () => {
  const { input: next } = fillSlots(input(), "p2", ["w1"]);
  const shown = lineupWith(lineup, next, [board.submissions[1]]);
  assert.deepEqual(shown.performers[1].slots[0], { submissionId: "w1", question: "First one", name: "" });
  assert.deepEqual(shown.performers[0].slots[0], lineup.performers[0].slots[0]);
});

test("an edit reaches the in-set records too", () => {
  const edited = { ...board.inSets[0], decision: "Should I move to Iowa?" };
  const next = withEdit(board, edited);
  assert.equal(next.inSets?.[0].decision, "Should I move to Iowa?");
  assert.equal(next.lineup.performers[0].slots[0]?.question, "Should I move to Iowa?");
});

test("the All tab leaves archived questions out; the Archived tab still has them", () => {
  const archived = { id: "old", decision: "Old one", name: "", createdAt: "", status: "archived" as const, drawnAt: "" };
  const rows = boardRows({ selected: null, lineup: { performers: [] } as never, submissions: [], shown: [], archived: [archived] } as never);
  assert.deepEqual(filterRows(rows, "all", ""), []);
  assert.deepEqual(filterRows(rows, "archived", "").map((row) => row.question.id), ["old"]);
});
