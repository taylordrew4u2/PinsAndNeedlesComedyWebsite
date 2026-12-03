import { test } from "node:test";
import assert from "node:assert/strict";
import { addListed, getsASet, listedNames, listedNotice, nameKey, showNight, showStart } from "../src/lib/listed-performers.ts";
import { DEFAULT_TIMING, MAX_PERFORMERS, freshLineup, parseLineup, setLineupTiming, type Lineup, type Performer } from "../src/lib/segment.ts";
import type { Show, ShowPerformer } from "../src/lib/types.ts";

const person = (name: string, role = ""): ShowPerformer => ({ id: name, name, role, note: "", imageUrl: "", imageAlt: "", url: "" });
const show = (extra: Partial<Show>): Show => ({
  id: "s", slug: "s", title: "", tagline: "", date: "2026-12-03", doorsTime: "", startTime: "", endTime: "",
  venueName: "", venueUrl: "", address: "", city: "", region: "", postalCode: "", country: "US", mapUrl: "", roomNote: "",
  ticketUrl: "", ticketLabel: "", price: "", currency: "USD", ageRestriction: "", status: "scheduled", posterUrl: "", posterAlt: "",
  description: "", lineup: [], photos: [], recapSlug: "", instagramUrl: "", series: "bad-decisions", published: true, featured: false,
  seo: {} as Show["seo"], ...extra,
});
const weekly = { slug: "bad-decisions", startTime: "21:00", doorsTime: "20:30" };
const card = (id: string, name: string, extra: Partial<Performer> = {}): Performer => ({
  id, name, slots: [null, null, null, null], timing: null, startedAt: null, stoppedAt: null, ranWith: null, ...extra,
});
const empty: Lineup = { timing: DEFAULT_TIMING, performers: [] };
const ids = (n: number) => `web-t-${n}`;

test("the show night runs until 5am New York time", () => {
  // 9pm EST on Dec 3 is 02:00Z on Dec 4.
  assert.equal(showNight(new Date("2026-12-04T02:00:00Z")), "2026-12-03");
  // 4:59am EST on Dec 4 is still Dec 3's show; 5:00am is the next day.
  assert.equal(showNight(new Date("2026-12-04T09:59:00Z")), "2026-12-03");
  assert.equal(showNight(new Date("2026-12-04T10:00:00Z")), "2026-12-04");
});

test("who gets a set: comics and guests, not the host, artists, vendors or musicians", () => {
  for (const role of ["", "Comedian", "comic", "Headliner", "Special guest", "Stand-up", "Comedian & host", "Magician"]) assert.equal(getsASet(role), true, role);
  for (const role of ["Host", "Host & Producer", "Co-host", "MC", "Tattoo artist", "Vendor", "DJ", "Musician", "Photographer"]) assert.equal(getsASet(role), false, role);
});

test("names compare without case, accents or punctuation", () => {
  assert.equal(nameKey("  José   O'Neil "), "jose o neil");
  assert.equal(nameKey("SAM RIVERA"), "sam rivera");
  assert.equal(nameKey("山田"), "山田");
});

test("listedNames: tonight's published weekly show, performers only, in bill order, once each", () => {
  const shows = [
    show({ id: "other", series: "", lineup: [person("One-off Comic")] }),
    show({ lineup: [person("Jo Park", "Host"), person("Sam Rivera", "Comedian"), person("Ink Co", "Tattoo artist"), person("sam rivera", "Comedian"), person("Alex Kim")] }),
    show({ id: "last-week", date: "2026-11-26", lineup: [person("Old Comic")] }),
  ];
  assert.deepEqual(listedNames(shows, weekly, "2026-12-03"), ["Sam Rivera", "Alex Kim"]);
});

test("listedNames: a one-off show counts when there is no weekly night; cancelled, hidden and unreadable lineups do not", () => {
  assert.deepEqual(listedNames([show({ series: "", lineup: [person("Dana")] })], weekly, "2026-12-03"), ["Dana"]);
  assert.deepEqual(listedNames([show({ status: "cancelled", lineup: [person("Dana")] })], weekly, "2026-12-03"), []);
  assert.deepEqual(listedNames([show({ status: "postponed", lineup: [person("Dana")] })], weekly, "2026-12-03"), []);
  assert.deepEqual(listedNames([show({ published: false, lineup: [person("Dana")] })], weekly, "2026-12-03"), []);
  assert.deepEqual(listedNames([show({ lineupUnavailable: true, lineup: [person("Dana")] })], weekly, "2026-12-03"), []);
});

test("addListed: tonight's names become empty cards at the end, and the night is recorded", () => {
  const start: Lineup = { ...empty, performers: [card("p-1", "Manual Comic")] };
  const { lineup, added, changed } = addListed(start, ["Sam Rivera", "Alex Kim"], "2026-12-03", ids);
  assert.equal(changed, true);
  assert.deepEqual(added, ["Sam Rivera", "Alex Kim"]);
  assert.deepEqual(lineup.performers.map((p) => [p.id, p.name]), [["p-1", "Manual Comic"], ["web-t-0", "Sam Rivera"], ["web-t-1", "Alex Kim"]]);
  assert.deepEqual(lineup.performers[1].slots, [null, null, null, null]);
  assert.deepEqual(lineup.listed, { date: "2026-12-03", names: ["sam rivera", "alex kim"] });
});

test("addListed: a name already on a card is not added twice, and counts as dealt with", () => {
  const start: Lineup = { ...empty, performers: [card("p-1", "sam  RIVERA")] };
  const { lineup, added } = addListed(start, ["Sam Rivera", "Alex Kim"], "2026-12-03", ids);
  assert.deepEqual(added, ["Alex Kim"]);
  assert.equal(lineup.performers.length, 2);
  assert.deepEqual(lineup.listed?.names, ["sam rivera", "alex kim"]);
});

test("addListed: a card the host deleted stays deleted that night; a name added to the bill later comes in", () => {
  const first = addListed(empty, ["Sam Rivera", "Alex Kim"], "2026-12-03", ids).lineup;
  const deleted: Lineup = { ...first, performers: first.performers.filter((p) => p.name !== "Sam Rivera") };
  const again = addListed(deleted, ["Sam Rivera", "Alex Kim"], "2026-12-03", ids);
  assert.equal(again.changed, false);
  assert.deepEqual(again.added, []);
  const later = addListed(deleted, ["Sam Rivera", "Alex Kim", "Priya Shah"], "2026-12-03", ids);
  assert.deepEqual(later.added, ["Priya Shah"]);
  assert.deepEqual(later.lineup.listed?.names, ["sam rivera", "alex kim", "priya shah"]);
});

test("addListed: a new show night starts over; nothing listed changes nothing", () => {
  const lastWeek: Lineup = { ...empty, listed: { date: "2026-11-26", names: ["sam rivera"] } };
  assert.deepEqual(addListed(lastWeek, ["Sam Rivera"], "2026-12-03", ids).added, ["Sam Rivera"]);
  const none = addListed(lastWeek, [], "2026-12-03", ids);
  assert.equal(none.changed, false);
  assert.equal(none.lineup, lastWeek);
});

test("addListed: ids never clash, and a full lineup leaves the rest for when there is room", () => {
  const clash = addListed({ ...empty, performers: [card("web-t-0", "Someone")] }, ["Sam"], "2026-12-03", ids);
  assert.deepEqual(clash.lineup.performers.map((p) => p.id), ["web-t-0", "web-t-1"]);
  const full: Lineup = { ...empty, performers: Array.from({ length: MAX_PERFORMERS - 1 }, (_, i) => card(`p-${i}`, `Comic ${i}`)) };
  const filled = addListed(full, ["Sam", "Alex"], "2026-12-03", ids);
  assert.deepEqual(filled.added, ["Sam"]);
  assert.deepEqual(filled.lineup.listed?.names, ["sam"], "Alex is not recorded, so Alex comes in once a card is free");
});

test("the night's record survives saving, timing changes and a fresh show after the start; a fresh show before it drops it", () => {
  const lineup = addListed(empty, ["Sam Rivera"], "2026-12-03", ids).lineup;
  const saved = parseLineup(JSON.parse(JSON.stringify(lineup)));
  assert.deepEqual(saved.listed, { date: "2026-12-03", names: ["sam rivera"] });
  assert.deepEqual(setLineupTiming(saved, { setMs: 10 * 60_000, nameMs: 60_000, questions: 3 }, Date.now()).listed, saved.listed);
  assert.deepEqual(freshLineup(saved), { timing: saved.timing, performers: [], listed: saved.listed });
  assert.deepEqual(freshLineup(saved, false), { timing: saved.timing, performers: [] });
  assert.equal(parseLineup({ performers: [], listed: { date: "Dec 3", names: [] } }).listed, undefined);
  assert.equal("listed" in parseLineup({ performers: [] }), false);
});

test("showStart: tonight's show time, else the weekly time, in New York", () => {
  assert.equal(showStart([show({ startTime: "20:00" })], weekly, "2026-12-03")?.toISOString(), "2026-12-04T01:00:00.000Z");
  assert.equal(showStart([], weekly, "2026-12-03")?.toISOString(), "2026-12-04T02:00:00.000Z");
  assert.equal(showStart([], { slug: "", startTime: "", doorsTime: "" }, "2026-12-03"), null);
});

test("listedNotice names who came in", () => {
  assert.equal(listedNotice([]), "");
  assert.equal(listedNotice(["Sam", "Alex"]), "Added tonight's performers from the website: Sam, Alex.");
  assert.match(listedNotice(["a", "b", "c", "d", "e", "f", "g", "h"]), /f and 2 more\.$/);
});
