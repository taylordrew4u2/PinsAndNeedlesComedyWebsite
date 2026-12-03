import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MENU_COUNTDOWN, menuCountdownAt, menuCountdownLocal, menuCountdownText,
  readMenuCountdown, validateMenuCountdown,
} from "../src/lib/menu-countdown.ts";

const start = "2026-12-04T02:00:00.000Z";

test("countdowns start off and malformed records cannot start one", () => {
  for (const raw of [null, undefined, [], true, 1, "on", {}, { on: true },
    { on: true, startsAt: "tonight" }, { on: true, startsAt: new Date(start) }]) {
    assert.deepEqual(readMenuCountdown(raw), DEFAULT_MENU_COUNTDOWN);
  }
  assert.notEqual(readMenuCountdown(null), DEFAULT_MENU_COUNTDOWN);
  assert.deepEqual(readMenuCountdown({ on: "true", startsAt: start }), { on: false, startsAt: start });
});

test("an explicit time round-trips canonically, including when the option is off", () => {
  const raw = { on: true, startsAt: "2026-12-03T21:00:00-05:00", ignored: "not public" };
  assert.deepEqual(readMenuCountdown(raw), { on: true, startsAt: start });
  assert.deepEqual(validateMenuCountdown({ on: true, startsAt: raw.startsAt }), { countdown: { on: true, startsAt: start } });
  assert.deepEqual(validateMenuCountdown({ on: false, startsAt: start }), { countdown: { on: false, startsAt: start } });
  assert.deepEqual(validateMenuCountdown({ on: false, startsAt: "" }), { countdown: DEFAULT_MENU_COUNTDOWN });
  assert.equal(raw.startsAt, "2026-12-03T21:00:00-05:00");
});

test("invalid saves are rejected as a whole instead of disabling a saved timer", () => {
  for (const raw of [null, undefined, [], true, {}, { on: false }, { startsAt: start },
    { on: "yes", startsAt: start }, { on: true, startsAt: "" }, { on: false, startsAt: 6 },
    { on: true, startsAt: start, label: "unknown" }, { on: false, startsAt: "tomorrow" },
    Object.create({ on: true, startsAt: start })]) {
    assert.ok("error" in validateMenuCountdown(raw), String(raw));
  }
});

test("timestamps need an explicit timezone and a real date and clock", () => {
  for (const startsAt of ["2026-12-03T21:00:00", "2026-12-03", "2026-12-03T21:00Z",
    "2026-02-30T21:00:00Z", "2025-02-29T21:00:00Z", "2026-04-31T21:00:00Z",
    "2026-12-03T24:00:00Z", "2026-12-03T21:60:00Z", "2026-12-03T21:00:60Z",
    "2026-12-03T21:00:00+99:00", " 2026-12-03T21:00:00Z "]) {
    assert.ok("error" in validateMenuCountdown({ on: true, startsAt }), startsAt);
    assert.deepEqual(readMenuCountdown({ on: true, startsAt }), DEFAULT_MENU_COUNTDOWN);
  }
  assert.ok("countdown" in validateMenuCountdown({ on: true, startsAt: "2028-02-29T21:00:00Z" }));
});

test("New York form fields convert winter, summer and midnight without using the host timezone", () => {
  const cases = [
    { date: "2026-12-03", time: "21:00", at: start },
    { date: "2026-07-03", time: "21:00", at: "2026-07-04T01:00:00.000Z" },
    { date: "2027-01-01", time: "00:00", at: "2027-01-01T05:00:00.000Z" },
    { date: "2028-02-29", time: "12:30", at: "2028-02-29T17:30:00.000Z" },
  ];
  for (const { date, time, at } of cases) {
    assert.equal(menuCountdownAt(date, time), at);
    assert.deepEqual(menuCountdownLocal(at), { date, time });
  }
  assert.deepEqual(menuCountdownLocal(""), { date: "", time: "" });
  assert.deepEqual(menuCountdownLocal("not a date"), { date: "", time: "" });
});

test("local form dates reject impossible days and the spring daylight-saving gap", () => {
  for (const [date, time] of [["2026-02-30", "21:00"], ["2025-02-29", "21:00"],
    ["2026-03-08", "02:30"], ["2026-12-03", "24:00"], ["2026-12-03", "21:60"],
    ["2026-12-03", "9:00"], ["", "21:00"], ["2026-12-03", ""]]) {
    assert.equal(menuCountdownAt(date, time), null, `${date} ${time}`);
  }
  assert.equal(menuCountdownAt("2026-03-08", "03:30"), "2026-03-08T07:30:00.000Z");
  assert.equal(menuCountdownAt("2026-11-01", "01:30"), "2026-11-01T05:30:00.000Z");
});

test("seconds round up so showtime never appears early, then hold at zero", () => {
  const at = Date.parse(start);
  assert.equal(menuCountdownText(start, at - 3_661_000), "01:01:01");
  assert.equal(menuCountdownText(start, at - 1001), "00:00:02");
  assert.equal(menuCountdownText(start, at - 1), "00:00:01");
  assert.equal(menuCountdownText(start, at), "00:00:00");
  assert.equal(menuCountdownText(start, at + 1), "00:00:00");
  assert.equal(menuCountdownText(start, at + 86_400_000), "00:00:00");
});

test("more than a day stays a single countdown, without wrapping hours", () => {
  assert.equal(menuCountdownText(start, Date.parse(start) - 25 * 3_600_000), "25:00:00");
  assert.equal(menuCountdownText(start, Date.parse(start) - 101 * 3_600_000), "101:00:00");
  assert.equal(menuCountdownText("", Date.now()), "--:--:--");
  assert.equal(menuCountdownText("not a date", Date.now()), "--:--:--");
  assert.equal(menuCountdownText(start, NaN), "--:--:--");
});
