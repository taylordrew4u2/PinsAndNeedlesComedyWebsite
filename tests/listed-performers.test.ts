import { test } from "node:test";
import assert from "node:assert/strict";
import { addListed, getsASet, listedCardId, listedNames as listed, listedNotice, nameKey, rememberSets, showNight, showStart, showUnderway, type ListedName } from "../src/lib/listed-performers.ts";
import { DEFAULT_TIMING, MAX_PERFORMERS, clearFinished, freshLineup, keepUnseen, parseLineup, parseSeen, rearrange, seenCards, setLineupTiming, startPerformer, stopAll, typedNames, type Lineup, type Performer } from "../src/lib/segment.ts";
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
/** What a host's screen showed: ids, or [id, name] pairs. */
const shown = (...cards: (string | [string, string])[]) => new Map<string, string | null>(cards.map((entry) => (typeof entry === "string" ? [entry, null] : entry)));

test("the show night runs until 5am New York time", () => {
  // 9pm EST on Dec 3 is 02:00Z on Dec 4.
  assert.equal(showNight(new Date("2026-12-04T02:00:00Z")), "2026-12-03");
  // 4:59am EST on Dec 4 is still Dec 3's show; 5:00am is the next day.
  assert.equal(showNight(new Date("2026-12-04T09:59:00Z")), "2026-12-03");
  assert.equal(showNight(new Date("2026-12-04T10:00:00Z")), "2026-12-04");
});

test("who gets a set: comics and guests, not the host, artists, vendors or musicians", () => {
  for (const role of ["", "Comedian", "comic", "Headliner", "Special guest", "Stand-up", "Comedian & host", "Magician", "Feature", "Featured comedian", "Opener", "Opening act", "Guest performer", "Host & comic", "Tattoo artist & comedian", "Pierce Brosnan impressionist"]) {
    assert.equal(getsASet(role), true, role);
  }
  for (const role of ["Host", "Host & Producer", "Co-host", "MC", "Tattoo artist", "Vendor", "DJ", "Musician", "Photographer", "Guest host", "Musical guest", "Featured artist", "Featured tattoo artist", "Opening DJ", "Artist", "Live music", "Piercer", "Body piercer", "Body piercing", "Piercing"]) {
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
  // Its card gone, tonight's card with the old name is theirs (made again by hand, or by another device's check).
  const remade: Lineup = { ...first.lineup, performers: [card("p-7", "Jon Smith"), ...first.lineup.performers.filter((p) => p.id !== "web-t-0")] };
  const followed = addListed(remade, [named("John Smith", "act-1")], "2026-12-03", ids);
  assert.deepEqual(followed.renamed, [["Jon Smith", "John Smith"]]);
  assert.deepEqual(followed.lineup.listed?.links?.[0], { ref: "act-1", card: "p-7", key: "john smith" });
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

test("showUnderway: a set run tonight, or the clock well after the start, says the show is on", () => {
  const start = new Date("2026-12-04T02:00:00.000Z"); // 9pm New York on Dec 3
  const at = (iso: string) => Date.parse(iso);
  const ran = (startedAt: string, stoppedAt: string | null = null): Lineup => ({ ...empty, performers: [card("p-1", "Sam", { startedAt, stoppedAt, ranWith: DEFAULT_TIMING })] });
  // Before the show: last week's cards, or a set tried out on the screen hours early, do not count.
  assert.equal(showUnderway(ran("2026-11-27T02:30:00.000Z"), start, "2026-12-03", at("2026-12-03T23:00:00.000Z")), false);
  assert.equal(showUnderway(ran("2026-12-03T22:00:00.000Z"), start, "2026-12-03", at("2026-12-03T23:00:00.000Z")), false);
  assert.equal(showUnderway(empty, start, "2026-12-03", at("2026-12-04T01:59:00.000Z")), false);
  // Tried out during doors, twenty minutes before the start, even run its full length: not the show.
  assert.equal(showUnderway(ran("2026-12-04T01:40:00.000Z"), start, "2026-12-03", at("2026-12-04T01:58:00.000Z")), false);
  // Tried out just before the start and stopped a minute in: not a set.
  assert.equal(showUnderway(ran("2026-12-04T01:55:00.000Z", "2026-12-04T01:56:00.000Z"), start, "2026-12-03", at("2026-12-04T01:57:00.000Z")), false);
  // Before the listed start the show is not on, even with a set running since ten to.
  assert.equal(showUnderway(ran("2026-12-04T01:52:00.000Z"), start, "2026-12-03", at("2026-12-04T01:59:00.000Z")), false);
  // From the start, a set begun up to ten minutes early counts once it has run two minutes.
  assert.equal(showUnderway(ran("2026-12-04T01:52:00.000Z"), start, "2026-12-03", at("2026-12-04T02:00:00.000Z")), true);
  assert.equal(showUnderway(ran("2026-12-04T02:01:00.000Z"), start, "2026-12-03", at("2026-12-04T02:02:00.000Z")), false);
  assert.equal(showUnderway(ran("2026-12-04T02:01:00.000Z"), start, "2026-12-03", at("2026-12-04T02:03:00.000Z")), true);
  // Started by mistake and stopped twenty seconds in: not a set, even later.
  assert.equal(showUnderway(ran("2026-12-04T02:01:00.000Z", "2026-12-04T02:01:20.000Z"), start, "2026-12-03", at("2026-12-04T02:30:00.000Z")), false);
  assert.equal(showUnderway(ran("2026-12-04T02:15:00.000Z", "2026-12-04T02:20:00.000Z"), start, "2026-12-03", at("2026-12-04T05:00:00.000Z")), true);
  // A two-minute spot cut a few seconds short (the next card started early) is still a set; half of it is the least.
  const spot = (startedAt: string, stoppedAt: string): Lineup => ({ ...empty, performers: [card("p-1", "Sam", { startedAt, stoppedAt, ranWith: { ...DEFAULT_TIMING, setMs: 120_000 } })] });
  assert.equal(showUnderway(spot("2026-12-04T02:10:00.000Z", "2026-12-04T02:11:55.000Z"), start, "2026-12-03", at("2026-12-04T02:30:00.000Z")), true);
  assert.equal(showUnderway(spot("2026-12-04T02:10:00.000Z", "2026-12-04T02:11:00.000Z"), start, "2026-12-03", at("2026-12-04T02:30:00.000Z")), true);
  assert.equal(showUnderway(spot("2026-12-04T02:10:00.000Z", "2026-12-04T02:10:50.000Z"), start, "2026-12-03", at("2026-12-04T02:30:00.000Z")), false);
  // Nothing timed (the questions put up by hand), but ninety minutes past the start: the show is on or over.
  assert.equal(showUnderway(empty, start, "2026-12-03", at("2026-12-04T03:29:00.000Z")), false);
  assert.equal(showUnderway(empty, start, "2026-12-03", at("2026-12-04T03:30:00.000Z")), true);
  // No start time known: only a set run tonight says so.
  assert.equal(showUnderway(ran("2026-12-03T22:00:00.000Z"), null, "2026-12-03", at("2026-12-03T23:00:00.000Z")), true);
  assert.equal(showUnderway(ran("2026-11-27T02:30:00.000Z"), null, "2026-12-03", at("2026-12-04T09:00:00.000Z")), false);
});

test("a fresh show after the show keeps the night's record, however the cards were cleared", () => {
  const start = new Date("2026-12-04T02:00:00.000Z");
  const date = "2026-12-03";
  const at = (iso: string) => Date.parse(iso);
  const bill = [named("Ann", "a-1"), named("Bob", "a-2"), named("Cat", "a-3")];
  let lineup = addListed(empty, bill, date).lineup;
  // Sets at 21:05, 21:20 and 21:35; the last one stopped at 21:50.
  const [ann, bob, cat] = lineup.performers.map((p) => p.id);
  lineup = startPerformer(lineup, ann, at("2026-12-04T02:05:00.000Z")) ?? lineup;
  lineup = startPerformer(lineup, bob, at("2026-12-04T02:20:00.000Z")) ?? lineup;
  lineup = startPerformer(lineup, cat, at("2026-12-04T02:35:00.000Z")) ?? lineup;
  lineup = stopAll(lineup, at("2026-12-04T02:45:00.000Z"));
  // Clear finished cards at 22:30: the cards go, their sets stay in the record, and survive saving.
  const clearedAt = at("2026-12-04T03:30:00.000Z");
  const cleared = parseLineup(JSON.parse(JSON.stringify(rememberSets(lineup, clearFinished(lineup, clearedAt), date, clearedAt))));
  assert.deepEqual(cleared.performers, []);
  assert.deepEqual(cleared.listed?.sets, ["2026-12-04T02:05:00.000Z", "2026-12-04T02:20:00.000Z", "2026-12-04T02:35:00.000Z"]);
  // A fresh show at 22:35 keeps the record, so the check after it adds nobody back.
  const now = at("2026-12-04T03:35:00.000Z");
  assert.equal(showUnderway(cleared, start, date, now), true);
  const fresh = rememberSets(cleared, freshLineup(cleared, true), date, now);
  assert.deepEqual(addListed(fresh, bill, date).added, []);
  // Pressed again at 22:37 (the archive needed another try): the same.
  assert.equal(showUnderway(fresh, start, date, at("2026-12-04T03:37:00.000Z")), true);
  // Straight from a lineup with its cards, the first press remembers the sets for a second one.
  const first = rememberSets(lineup, freshLineup(lineup, showUnderway(lineup, start, date, now)), date, now);
  assert.equal(first.listed?.sets?.length, 3);
  assert.equal(showUnderway(first, start, date, at("2026-12-04T03:37:00.000Z")), true);
  // A card removed by hand counts the same, and the sets carry through the next website check.
  assert.equal(rememberSets(lineup, { ...lineup, performers: lineup.performers.slice(1) }, date, now).listed?.sets?.length, 1);
  assert.deepEqual(addListed(first, [...bill, named("Dee", "a-4")], date).lineup.listed?.sets, first.listed?.sets);
  // Nothing removed, nothing written: the same lineup back.
  assert.equal(rememberSets(lineup, lineup, date, now), lineup);
});

test("a fresh show before the show brings the bill back, a try-out on the screen or not", () => {
  const start = new Date("2026-12-04T02:00:00.000Z");
  const date = "2026-12-03";
  const at = (iso: string) => Date.parse(iso);
  const bill = [named("Ann", "a-1"), named("Bob", "a-2")];
  let lineup = addListed(empty, bill, date).lineup;
  // At 20:55 Ann's card is started to test the screen and stopped a minute later.
  const tried = stopAll(startPerformer(lineup, lineup.performers[0].id, at("2026-12-04T01:55:00.000Z")) ?? lineup, at("2026-12-04T01:56:00.000Z"));
  const clearedAt = at("2026-12-04T01:57:00.000Z");
  assert.equal(rememberSets(tried, clearFinished(tried, clearedAt), date, clearedAt).listed?.sets, undefined, "a try-out is not remembered as a set");
  // Left running four minutes instead, it is still a try-out while the listed start is ahead.
  lineup = stopAll(startPerformer(lineup, lineup.performers[0].id, at("2026-12-04T01:53:00.000Z")) ?? lineup, at("2026-12-04T01:57:00.000Z"));
  const now = at("2026-12-04T01:58:00.000Z");
  assert.equal(showUnderway(lineup, start, date, now), false);
  const fresh = rememberSets(lineup, freshLineup(lineup, showUnderway(lineup, start, date, now)), date, now);
  assert.equal(fresh.listed, undefined);
  assert.deepEqual(addListed(fresh, bill, date).added, ["Ann", "Bob"]);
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
  const kept = rearrange(stored, keepUnseen(stored, input, shown("p-1", "p-2")), Date.now());
  assert.deepEqual(kept.performers.map((p) => p.id), ["p-1", "web-t-0"]);
  // A card on the host's screen and left out of the lineup is gone, as before; an older page sends no view.
  assert.deepEqual(rearrange(stored, keepUnseen(stored, input, shown("p-1", "p-2", "web-t-0")), Date.now()).performers.map((p) => p.id), ["p-1"]);
  assert.deepEqual(keepUnseen(stored, input, null), input);
  // A card the host made just now is in the lineup already, not added twice.
  const made = [...input, { id: "p-9", name: "New", slots: [null, null, null, null] }];
  assert.deepEqual(keepUnseen(stored, made, shown("p-1", "p-2", "web-t-0")).map((p) => p.id), ["p-1", "p-9"]);
  // Cards added since, with the host's new one, can make more than a lineup holds: the route turns that save
  // back ("The lineup just changed") rather than cut cards off the end.
  const full: Lineup = { ...empty, performers: Array.from({ length: MAX_PERFORMERS }, (_, i) => card(`c-${i}`, `Comic ${i}`)) };
  const view = full.performers.slice(0, MAX_PERFORMERS - 3);
  const plusOne = [...view.map(({ id, name, slots }) => ({ id, name, slots })), { id: "p-new", name: "", slots: [null, null, null, null] }];
  assert.equal(keepUnseen(full, plusOne, shown(...view.map((p) => p.id))).length, MAX_PERFORMERS + 1);
});

test("keepUnseen: a name the host left alone keeps a rename made since; one they typed wins", () => {
  const stored: Lineup = { ...empty, performers: [card("p-1", "Dana Walkup"), card("web-t-0", "Sam Rivera")] };
  // The screen showed "Sam Riviera" (the website check renamed it a moment ago); the host typed Dana's name.
  const input = [{ id: "p-1", name: "Dana Walkup", slots: [null, null, null, null] }, { id: "web-t-0", name: "Sam Riviera", slots: [null, null, null, null] }];
  const view = shown(["p-1", ""], ["web-t-0", "Sam Riviera"]);
  assert.deepEqual(keepUnseen(stored, input, view).map((p) => p.name), ["Dana Walkup", "Sam Rivera"]);
  assert.deepEqual(rearrange(stored, keepUnseen(stored, input, view), Date.now()).performers.map((p) => p.name), ["Dana Walkup", "Sam Rivera"]);
  // The host retyped Sam's name themselves: theirs stands.
  const typed = [input[0], { ...input[1], name: "Sammy" }];
  assert.deepEqual(keepUnseen(stored, typed, view).map((p) => p.name), ["Dana Walkup", "Sammy"]);
  // An older page sends no names: the lineup is taken as it is.
  assert.deepEqual(keepUnseen(stored, input, shown("p-1", "web-t-0")).map((p) => p.name), ["Dana Walkup", "Sam Riviera"]);
});

test("parseSeen: the cards a page saw, with the names it showed when it says", () => {
  assert.deepEqual(parseSeen(["p-1", { id: "p-2", name: "Sam" }, { id: "p-3" }]), new Map([["p-1", null], ["p-2", "Sam"], ["p-3", null]]));
  assert.equal(parseSeen("p-1"), undefined);
  assert.equal(parseSeen([{ id: "bad id" }]), undefined);
  assert.equal(parseSeen([{ id: "p-1", name: 7 }]), undefined);
  assert.equal(parseSeen([{ id: "p-1", name: "x".repeat(201) }]), undefined);
  assert.equal(parseSeen(Array.from({ length: MAX_PERFORMERS * 2 + 1 }, (_, i) => `p-${i}`)), undefined);
});

test("a name typed on the page is the host's own in every save until the server answers, failed save or not", () => {
  const slots = [null, null, null, null];
  const input = (lineup: Lineup) => lineup.performers.map(({ id, name }) => ({ id, name, slots }));
  // What a save sends, as the server reads it.
  const sent = (page: Lineup, typed: string[]) => parseSeen(JSON.parse(JSON.stringify(seenCards(page, typed)))) ?? null;
  const stored: Lineup = { ...empty, performers: [card("p-1", "Ann"), card("p-2", "")] };
  // The host types "Dana" into the second card: the page shows it at once, and the save names it as typed.
  const first = input(stored).map((entry) => (entry.id === "p-2" ? { ...entry, name: "Dana" } : entry));
  const typed = typedNames(stored, [], first);
  assert.deepEqual(typed, ["p-2"]);
  assert.deepEqual(seenCards(stored, typed), [{ id: "p-1", name: "Ann" }, { id: "p-2" }]);
  assert.deepEqual(keepUnseen(stored, first, sent(stored, typed)).map((p) => p.name), ["Ann", "Dana"]);
  // That save fails, and "+ Add performer" goes out from the page as it shows: the typed name goes with it.
  const page: Lineup = { ...stored, performers: [card("p-1", "Ann"), card("p-2", "Dana")] };
  const second = [...input(page), { id: "p-3", name: "", slots }];
  const still = typedNames(page, typed, second);
  assert.deepEqual(still, ["p-2"]);
  assert.deepEqual(keepUnseen(stored, second, sent(page, still)).map((p) => p.name), ["Ann", "Dana", ""]);
  // Sent as a name the page merely showed, it would read as left alone, and the server would keep its blank.
  assert.deepEqual(keepUnseen(stored, second, sent(page, [])).map((p) => p.name), ["Ann", "", ""]);
  // In that same save, a name the host left alone still follows a rename made since (the website's fix).
  const fixed: Lineup = { ...stored, performers: [card("p-1", "Anne"), card("p-2", "")] };
  assert.deepEqual(keepUnseen(fixed, second, sent(page, still)).map((p) => p.name), ["Anne", "Dana", ""]);
  // Typed back to what it was while the first save is out (and that one lands): the last typing stands.
  const undo = input(page).map((entry) => (entry.id === "p-2" ? { ...entry, name: "" } : entry));
  assert.deepEqual(keepUnseen(page, undo, sent(page, typedNames(page, typed, undo))).map((p) => p.name), ["Ann", ""]);
  // A card made on the page since has no shown name to differ from, and spacing alone is not typing.
  assert.deepEqual(typedNames(stored, [], [...input(stored), { id: "p-3", name: "New" }]), []);
  assert.deepEqual(typedNames(stored, [], input(stored).map((entry) => ({ ...entry, name: ` ${entry.name}  ` }))), []);
  assert.deepEqual(typedNames(null, ["p-9"], first), ["p-9"]);
});

test("addListed: two checks at once make the same cards, so a save from either screen keeps one of each", () => {
  const bill = [named("Sam Rivera", "act-1"), named("Alex Kim", "act-2")];
  const a = addListed(empty, bill, "2026-12-03").lineup;
  const b = addListed(empty, bill, "2026-12-03").lineup;
  assert.deepEqual(a.performers.map((p) => p.id), b.performers.map((p) => p.id));
  assert.match(a.performers[0].id, /^web-20261203-[0-9a-z]+$/);
  // Laptop A's screen shows its own answer, phone B's write won: A's save keeps one card each.
  const input = a.performers.map(({ id, name, slots }) => ({ id, name, slots }));
  const saved = rearrange(b, keepUnseen(b, input, shown(...a.performers.map((p) => p.id))), Date.now());
  assert.deepEqual(saved.performers.map((p) => p.name), ["Sam Rivera", "Alex Kim"]);
  // Another night, other ids; an id already taken is stepped past.
  assert.notEqual(listedCardId("2026-12-10", "sam rivera"), listedCardId("2026-12-03", "sam rivera"));
  const taken = addListed({ ...empty, performers: [card(listedCardId("2026-12-03", "sam rivera"), "Someone else")] }, ["Sam Rivera"], "2026-12-03");
  assert.equal(taken.lineup.performers[1].id, `${listedCardId("2026-12-03", "sam rivera")}-1`);
  assert.equal(parseLineup(JSON.parse(JSON.stringify(taken.lineup))).performers.length, 2);
});

test("addListed: one website id under two names tonight brings both in by name, and settles", () => {
  // A late show made with Make a copy keeps the early show's ids; a row typed over gives act-1 a second name.
  const bill = [named("Sam Rivera", "act-1"), named("Priya Shah", "act-2"), named("Alex Kim", "act-1")];
  const first = addListed(empty, bill, "2026-12-05", ids);
  assert.deepEqual(first.added, ["Sam Rivera", "Priya Shah", "Alex Kim"]);
  let lineup = first.lineup;
  for (let check = 0; check < 3; check += 1) {
    const next = addListed(lineup, bill, "2026-12-05", ids);
    assert.equal(next.changed, false);
    lineup = next.lineup;
  }
  // Sam came in with that id before the copy was made: Alex comes in, and nobody is renamed back and forth.
  const before = addListed(empty, [named("Sam Rivera", "act-1"), named("Priya Shah", "act-2")], "2026-12-05", ids).lineup;
  const copied = addListed(before, bill, "2026-12-05", ids);
  assert.deepEqual([copied.added, copied.renamed], [["Alex Kim"], []]);
  assert.equal(addListed(copied.lineup, bill, "2026-12-05", ids).changed, false);
});

test("addListed: two names swapped on the website leave the cards as they are and follow the right people", () => {
  const first = addListed(empty, [named("Sam Rivera", "act-1"), named("Alex Kim", "act-2")], "2026-12-03", ids).lineup;
  const swapped = addListed(first, [named("Alex Kim", "act-1"), named("Sam Rivera", "act-2")], "2026-12-03", ids);
  assert.deepEqual(swapped.renamed, []);
  assert.deepEqual(swapped.lineup.performers.map((p) => [p.id, p.name]), [["web-t-0", "Sam Rivera"], ["web-t-1", "Alex Kim"]]);
  assert.deepEqual(swapped.lineup.listed?.links, [{ ref: "act-1", card: "web-t-1", key: "alex kim" }, { ref: "act-2", card: "web-t-0", key: "sam rivera" }]);
  assert.equal(addListed(swapped.lineup, [named("Alex Kim", "act-1"), named("Sam Rivera", "act-2")], "2026-12-03", ids).changed, false);
  // A later fix on the website renames the right card.
  const fixed = addListed(swapped.lineup, [named("Alexander Kim", "act-1"), named("Sam Rivera", "act-2")], "2026-12-03", ids);
  assert.deepEqual(fixed.renamed, [["Alex Kim", "Alexander Kim"]]);
  // Rows typed over: Alex moved up into Sam's row and Pat took Alex's. Alex keeps their card, Pat comes in as new.
  const typedOver = [named("Alex Kim", "act-1"), named("Pat Lee", "act-2")];
  const moved = addListed(first, typedOver, "2026-12-03", ids);
  assert.deepEqual([moved.added, moved.renamed], [["Pat Lee"], []]);
  assert.deepEqual(moved.lineup.performers.map((p) => [p.id, p.name]), [["web-t-0", "Sam Rivera"], ["web-t-1", "Alex Kim"], ["web-t-2", "Pat Lee"]]);
  assert.deepEqual(moved.lineup.listed?.links, [{ ref: "act-1", card: "web-t-1", key: "alex kim" }, { ref: "act-2", card: "web-t-2", key: "pat lee" }]);
  assert.equal(addListed(moved.lineup, typedOver, "2026-12-03", ids).changed, false);
  // The same with the rows the other way round on the bill.
  const reversed = addListed(first, [named("Pat Lee", "act-2"), named("Alex Kim", "act-1")], "2026-12-03", ids);
  assert.deepEqual([reversed.added, reversed.renamed], [["Pat Lee"], []]);
  assert.deepEqual(reversed.lineup.performers.map((p) => p.name), ["Sam Rivera", "Alex Kim", "Pat Lee"]);
});

test("addListed: a name its card was renamed away from comes in again when it is back on the bill", () => {
  const first = addListed(empty, [named("Sam Rivera", "act-1"), named("Eve Park", "act-2")], "2026-12-03", ids).lineup;
  // Row 2 typed over on the website (Eve out, Jon in): Eve's card becomes Jon's, and Eve no longer counts as dealt with.
  const over = addListed(first, [named("Sam Rivera", "act-1"), named("Jon Smith", "act-2")], "2026-12-03", ids);
  assert.deepEqual(over.renamed, [["Eve Park", "Jon Smith"]]);
  assert.deepEqual(over.lineup.listed?.names, ["sam rivera", "jon smith"]);
  // Eve goes back on the bill later, in a row of her own: she gets a card again, once.
  const back = [named("Sam Rivera", "act-1"), named("Jon Smith", "act-2"), named("Eve Park", "act-3")];
  const again = addListed(over.lineup, back, "2026-12-03", ids);
  assert.deepEqual([again.added, again.renamed], [["Eve Park"], []]);
  assert.deepEqual(again.lineup.performers.map((p) => p.name), ["Sam Rivera", "Jon Smith", "Eve Park"]);
  assert.equal(new Set(again.lineup.performers.map((p) => p.id)).size, 3);
  assert.equal(addListed(again.lineup, back, "2026-12-03", ids).changed, false);
  // The row changed back instead: the card is renamed back, and nobody is added.
  const undone = addListed(over.lineup, [named("Sam Rivera", "act-1"), named("Eve Park", "act-2")], "2026-12-03", ids);
  assert.deepEqual([undone.added, undone.renamed], [[], [["Jon Smith", "Eve Park"]]]);
  assert.deepEqual(undone.lineup.listed?.names, ["sam rivera", "eve park"]);
  // Another of tonight's cards has the old name too: it is still dealt with.
  const twice: Lineup = { ...first, performers: [...first.performers, card("p-9", "Eve Park")] };
  assert.deepEqual(addListed(twice, [named("Sam Rivera", "act-1"), named("Jon Smith", "act-2")], "2026-12-03", ids).lineup.listed?.names, ["sam rivera", "eve park", "jon smith"]);
  // The host took Eve's card away before the row changed: nothing is renamed, and Eve stays away that night.
  const removed: Lineup = { ...first, performers: first.performers.filter((p) => p.name !== "Eve Park") };
  const gone = addListed(removed, [named("Sam Rivera", "act-1"), named("Jon Smith", "act-2")], "2026-12-03", ids);
  assert.deepEqual([gone.added, gone.renamed], [[], []]);
  assert.deepEqual(addListed(gone.lineup, back, "2026-12-03", ids).added, []);
});
