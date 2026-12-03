import { test } from "node:test";
import assert from "node:assert/strict";
import { addListed, getsASet, listedNames as listed, listedNotice, nameKey, showNight, showStart, showUnderway, type ListedName } from "../src/lib/listed-performers.ts";
import { DEFAULT_TIMING, MAX_PERFORMERS, freshLineup, keepUnseen, parseLineup, rearrange, setLineupTiming, type Lineup, type Performer } from "../src/lib/segment.ts";
import type { Show, ShowPerformer } from "../src/lib/types.ts";

const person = (name: string, role = ""): ShowPerformer => ({ id: name, name, role, note: "", imageUrl: "", imageAlt: "", url: "" });
const show = (extra: Partial<Show>): Show => ({
  id: "s", slug: "s", title: "", tagline: "", date: "2026-12-03", doorsTime: "", startTime: "", endTime: "",
  venueName: "", venueUrl: "", address: "", city: "", region: "", postalCode: "", country: "US", mapUrl: "", roomNote: "",
  ticketUrl: "", ticketLabel: "", price: "", currency: "USD", ageRestriction: "", status: "scheduled", posterUrl: "", posterAlt: "",
  description: "", lineup: [], photos: [], recapSlug: "", instagramUrl: "", series: "bad-decisions", published: true, featured: false,
  seo: {} as Show["seo"], ...extra,
});
const weekly = { slug: "bad-decisions", enabled: true, showOnShowsPage: true, startTime: "21:00", doorsTime: "20:30" };
/** The names listedNames gives, as written. */
const listedNames = (...args: Parameters<typeof listed>) => listed(...args).map((entry) => entry.name);
const named = (name: string, ref = ""): ListedName => ({ name, key: nameKey(name), ref });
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
  for (const role of ["", "Comedian", "comic", "Headliner", "Special guest", "Stand-up", "Comedian & host", "Magician", "Feature", "Featured comedian", "Opener", "Opening act", "Guest performer", "Host & comic", "Tattoo artist & comedian"]) {
    assert.equal(getsASet(role), true, role);
  }
  for (const role of ["Host", "Host & Producer", "Co-host", "MC", "Tattoo artist", "Vendor", "DJ", "Musician", "Photographer", "Guest host", "Musical guest", "Featured artist", "Featured tattoo artist", "Opening DJ", "Artist", "Live music"]) {
    assert.equal(getsASet(role), false, role);
  }
});

test("names compare without case, accents or punctuation", () => {
  assert.equal(nameKey("  José   O'Neil "), "jose o neil");
  assert.equal(nameKey("SAM RIVERA"), "sam rivera");
  assert.equal(nameKey("山田"), "山田");
  // As long as a stored key can be, so a name never fails to stay recorded.
  assert.equal(nameKey("ﷺ".repeat(60)).length <= 120, true);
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

test("listedNames: only the weekly record the shows page lists for the night counts", () => {
  const first = show({ id: "managed", lineup: [person("Sam Rivera")] });
  const older = show({ id: "old-copy", lineup: [person("Old Bill")] });
  assert.deepEqual(listedNames([first, older], weekly, "2026-12-03"), ["Sam Rivera"]);
  // Not on the shows page: every published weekly record that night is listed, as the page lists them all.
  assert.deepEqual(listedNames([first, older], { ...weekly, showOnShowsPage: false }, "2026-12-03"), ["Sam Rivera", "Old Bill"]);
  assert.deepEqual(listedNames([first, older], { ...weekly, enabled: false }, "2026-12-03"), ["Sam Rivera", "Old Bill"]);
  // The page's record is cancelled: no weekly show that night, whatever an older copy says; a one-off still counts.
  const cancelled = { ...first, status: "cancelled" as const };
  const oneOff = show({ id: "one-off", series: "", lineup: [person("Dana")] });
  assert.deepEqual(listedNames([cancelled, older, oneOff], weekly, "2026-12-03"), ["Dana"]);
  assert.deepEqual(listedNames([cancelled, older], weekly, "2026-12-03"), []);
  // Unpublished records are not on the page, so the first published one is.
  assert.deepEqual(listedNames([{ ...first, published: false }, older], weekly, "2026-12-03"), ["Old Bill"]);
});

test("listedNames: the website's id for each person, when it stays with them", () => {
  const bill = show({ lineup: [
    { ...person("Sam Rivera"), id: "act-1764800000000-ab12" },
    { ...person("Alex Kim"), id: "showrunner-bad-decisions-id-42" },
    { ...person("Priya Shah"), id: "showrunner-bad-decisions-index-2" },
    { ...person("No Id"), id: "" },
  ] });
  assert.deepEqual(listed([bill], weekly, "2026-12-03"), [
    { name: "Sam Rivera", key: "sam rivera", ref: "act-1764800000000-ab12" },
    { name: "Alex Kim", key: "alex kim", ref: "showrunner-bad-decisions-id-42" },
    { name: "Priya Shah", key: "priya shah", ref: "" },
    { name: "No Id", key: "no id", ref: "" },
  ]);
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

test("addListed: a card left over from an earlier night does not stand in for tonight's performer", () => {
  const leftover = card("p-1", "Sam Rivera", { startedAt: "2026-11-27T02:10:00.000Z", stoppedAt: "2026-11-27T02:22:00.000Z", ranWith: DEFAULT_TIMING });
  const { lineup, added } = addListed({ ...empty, performers: [leftover] }, ["Sam Rivera"], "2026-12-03", ids);
  assert.deepEqual(added, ["Sam Rivera"]);
  assert.deepEqual(lineup.performers.map((p) => p.id), ["p-1", "web-t-0"]);
  // A card run tonight (before 5am the next morning) is tonight's.
  const ranTonight = card("p-1", "Sam Rivera", { startedAt: "2026-12-04T03:00:00.000Z", ranWith: DEFAULT_TIMING });
  assert.deepEqual(addListed({ ...empty, performers: [ranTonight] }, ["Sam Rivera"], "2026-12-03", ids).added, []);
  // A card not run yet is anyone's.
  assert.deepEqual(addListed({ ...empty, performers: [card("p-1", "Sam Rivera")] }, ["Sam Rivera"], "2026-12-03", ids).added, []);
});

test("addListed: a name fixed on the website renames its card, unless the host changed the card since", () => {
  const first = addListed(empty, [named("Jon Smith", "act-1"), named("Alex Kim", "act-2")], "2026-12-03", ids);
  assert.deepEqual(first.lineup.listed?.links, [{ ref: "act-1", card: "web-t-0", key: "jon smith" }, { ref: "act-2", card: "web-t-1", key: "alex kim" }]);
  const fixed = addListed(first.lineup, [named("John Smith", "act-1"), named("Alex Kim", "act-2")], "2026-12-03", ids);
  assert.equal(fixed.changed, true);
  assert.deepEqual(fixed.added, []);
  assert.deepEqual(fixed.renamed, [["Jon Smith", "John Smith"]]);
  assert.deepEqual(fixed.lineup.performers.map((p) => [p.id, p.name]), [["web-t-0", "John Smith"], ["web-t-1", "Alex Kim"]]);
  assert.deepEqual(fixed.lineup.listed?.links?.[0], { ref: "act-1", card: "web-t-0", key: "john smith" });
  // Seen once, the fix is not made again.
  assert.equal(addListed(fixed.lineup, [named("John Smith", "act-1"), named("Alex Kim", "act-2")], "2026-12-03", ids).changed, false);
  // The host renamed the card themselves: the website's fix leaves it alone, and no second card comes in.
  const hostNamed: Lineup = { ...first.lineup, performers: first.lineup.performers.map((p) => (p.id === "web-t-0" ? { ...p, name: "Jonny" } : p)) };
  const kept = addListed(hostNamed, [named("John Smith", "act-1")], "2026-12-03", ids);
  assert.deepEqual(kept.renamed, []);
  assert.deepEqual(kept.added, []);
  assert.deepEqual(kept.lineup.performers.map((p) => p.name), ["Jonny", "Alex Kim"]);
  // The host deleted the card: the website's fix does not bring it back.
  const deleted: Lineup = { ...first.lineup, performers: first.lineup.performers.filter((p) => p.id !== "web-t-0") };
  const gone = addListed(deleted, [named("John Smith", "act-1")], "2026-12-03", ids);
  assert.deepEqual([gone.added, gone.renamed], [[], []]);
  assert.deepEqual(gone.lineup.performers.map((p) => p.name), ["Alex Kim"]);
  // A name with no lasting id on the website is a new name: the new spelling comes in as its own card.
  const loose = addListed(addListed(empty, [named("Jon Smith")], "2026-12-03", ids).lineup, [named("John Smith")], "2026-12-03", ids);
  assert.deepEqual(loose.added, ["John Smith"]);
});

test("addListed: a night recorded before the website's ids were kept follows them from then on", () => {
  const before: Lineup = { ...empty, performers: [card("p-1", "Jon Smith")], listed: { date: "2026-12-03", names: ["jon smith"] } };
  const linked = addListed(before, [named("Jon Smith", "act-1")], "2026-12-03", ids);
  assert.equal(linked.changed, true);
  assert.deepEqual(linked.lineup.listed?.links, [{ ref: "act-1", card: "p-1", key: "jon smith" }]);
  const fixed = addListed(linked.lineup, [named("John Smith", "act-1")], "2026-12-03", ids);
  assert.deepEqual(fixed.renamed, [["Jon Smith", "John Smith"]]);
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
  // The website's ids survive saving too; a broken one is dropped, not the record.
  const linked = addListed(empty, [named("Sam Rivera", "act-1")], "2026-12-03", ids).lineup;
  assert.deepEqual(parseLineup(JSON.parse(JSON.stringify(linked))).listed, linked.listed);
  const broken = parseLineup({ performers: [], listed: { date: "2026-12-03", names: ["sam"], links: [{ ref: "act-1", card: "bad id!", key: "sam" }, { ref: "", card: "p-1", key: "sam" }, "x"] } });
  assert.deepEqual(broken.listed, { date: "2026-12-03", names: ["sam"] });
});

test("showUnderway: a set timed tonight, or the clock long after the start, says the show is on", () => {
  const start = new Date("2026-12-04T02:00:00.000Z"); // 9pm New York on Dec 3
  const at = (iso: string) => Date.parse(iso);
  const ran = (startedAt: string): Lineup => ({ ...empty, performers: [card("p-1", "Sam", { startedAt, ranWith: DEFAULT_TIMING })] });
  // Before the show: last week's cards, or a set tried out on the screen hours early, do not count.
  assert.equal(showUnderway(ran("2026-11-27T02:30:00.000Z"), start, "2026-12-03", at("2026-12-03T23:00:00.000Z")), false);
  assert.equal(showUnderway(ran("2026-12-03T22:00:00.000Z"), start, "2026-12-03", at("2026-12-03T23:00:00.000Z")), false);
  assert.equal(showUnderway(empty, start, "2026-12-03", at("2026-12-04T01:59:00.000Z")), false);
  // A set timed from half an hour before the start on: the show is on.
  assert.equal(showUnderway(ran("2026-12-04T01:45:00.000Z"), start, "2026-12-03", at("2026-12-04T01:50:00.000Z")), true);
  assert.equal(showUnderway(ran("2026-12-04T02:15:00.000Z"), start, "2026-12-03", at("2026-12-04T05:00:00.000Z")), true);
  // Nothing timed, but two hours past the start: the show is over.
  assert.equal(showUnderway(empty, start, "2026-12-03", at("2026-12-04T03:59:00.000Z")), false);
  assert.equal(showUnderway(empty, start, "2026-12-03", at("2026-12-04T04:00:00.000Z")), true);
  // No start time known: only a set timed tonight says so.
  assert.equal(showUnderway(ran("2026-12-03T22:00:00.000Z"), null, "2026-12-03", at("2026-12-03T23:00:00.000Z")), true);
  assert.equal(showUnderway(ran("2026-11-27T02:30:00.000Z"), null, "2026-12-03", at("2026-12-04T09:00:00.000Z")), false);
});

test("showStart: tonight's show time, else the weekly time, in New York", () => {
  assert.equal(showStart([show({ startTime: "20:00" })], weekly, "2026-12-03")?.toISOString(), "2026-12-04T01:00:00.000Z");
  assert.equal(showStart([], weekly, "2026-12-03")?.toISOString(), "2026-12-04T02:00:00.000Z");
  assert.equal(showStart([], { ...weekly, slug: "", startTime: "", doorsTime: "" }, "2026-12-03"), null);
  // A show dated Dec 3 that starts at 12:30am starts in the small hours of Dec 4.
  assert.equal(showStart([show({ startTime: "00:30" })], weekly, "2026-12-03")?.toISOString(), "2026-12-04T05:30:00.000Z");
  assert.equal(showStart([show({ startTime: "04:59" })], weekly, "2026-12-03")?.toISOString(), "2026-12-04T09:59:00.000Z");
  assert.equal(showStart([show({ startTime: "05:00" })], weekly, "2026-12-03")?.toISOString(), "2026-12-03T10:00:00.000Z");
  assert.equal(showStart([show({ date: "2026-12-31", startTime: "00:30" })], weekly, "2026-12-31")?.toISOString(), "2027-01-01T05:30:00.000Z");
});

test("listedNotice names who came in, and who was renamed", () => {
  assert.equal(listedNotice([]), "");
  assert.equal(listedNotice(["Sam", "Alex"]), "Added tonight's performers from the website: Sam, Alex.");
  assert.match(listedNotice(["a", "b", "c", "d", "e", "f", "g", "h"]), /f and 2 more\.$/);
  assert.equal(listedNotice([], [["Jon", "John"]]), "Renamed to match the website: Jon → John.");
  assert.equal(listedNotice(["Sam"], [["Jon", "John"]]), "Added tonight's performers from the website: Sam. Renamed to match the website: Jon → John.");
});

test("keepUnseen: a lineup saved from an older view keeps the cards that view never had", () => {
  const stored: Lineup = { ...empty, performers: [card("p-1", "Manual Comic"), card("p-2", "Dropped"), card("web-t-0", "Sam Rivera")] };
  // The host's screen had p-1 and p-2 (Sam came in from the website a moment ago): they deleted p-2.
  const input = [{ id: "p-1", name: "Manual Comic", slots: [null, null, null, null] }];
  const kept = rearrange(stored, keepUnseen(stored, input, new Set(["p-1", "p-2"])), Date.now());
  assert.deepEqual(kept.performers.map((p) => p.id), ["p-1", "web-t-0"]);
  // A card on the host's screen and left out of the lineup is gone, as before; an older page sends no view.
  assert.deepEqual(rearrange(stored, keepUnseen(stored, input, new Set(["p-1", "p-2", "web-t-0"])), Date.now()).performers.map((p) => p.id), ["p-1"]);
  assert.deepEqual(keepUnseen(stored, input, null), input);
  // A card the host made just now is in the lineup already, not added twice.
  const made = [...input, { id: "p-9", name: "New", slots: [null, null, null, null] }];
  assert.deepEqual(keepUnseen(stored, made, new Set(["p-1", "p-2", "web-t-0"])).map((p) => p.id), ["p-1", "p-9"]);
});
