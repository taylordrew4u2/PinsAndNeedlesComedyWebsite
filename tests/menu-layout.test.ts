import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MENU_HEIGHT, MENU_REGIONS, MENU_REGION_LABELS, MENU_SCREEN_PADDING, MENU_WIDTH,
  moveMenuBox, readMenuLayout, renderedMenuBox, resizeMenuBox, validateMenuLayout,
  type MenuBox, type MenuLayout, type MenuResizeHandle,
} from "../src/lib/menu-layout.ts";

const box: MenuBox = { x: 160, y: 120, width: 640, height: 360 };
const handles: MenuResizeHandle[] = ["nw", "ne", "sw", "se"];
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} != ${expected}`);
function inside(current: MenuBox) {
  assert.ok(current.x >= 0 && current.y >= 0, JSON.stringify(current));
  assert.ok(current.width >= 80 && current.height >= 24, JSON.stringify(current));
  assert.ok(current.x + current.width <= MENU_WIDTH && current.y + current.height <= MENU_HEIGHT, JSON.stringify(current));
}

test("the TV and editor share one board and a label for every editable region", () => {
  assert.equal(MENU_WIDTH / MENU_HEIGHT, 16 / 9);
  assert.equal(MENU_SCREEN_PADDING, 24);
  assert.deepEqual(MENU_REGIONS, ["brand", "qr", "drinks", "bartender", "note", "marquee"]);
  assert.deepEqual(Object.keys(MENU_REGION_LABELS), [...MENU_REGIONS]);
});

test("a saved layout round-trips each region without carrying extra data", () => {
  const layout: MenuLayout = Object.fromEntries(MENU_REGIONS.map((region, index) => [region, { ...box, x: index * 10 }]));
  const parsed = validateMenuLayout(layout);
  assert.deepEqual(parsed, { layout });
  assert.deepEqual(readMenuLayout(JSON.parse(JSON.stringify(layout))), layout);
  assert.notEqual("layout" in parsed && parsed.layout?.brand, layout.brand);
});

test("null and an empty layout explicitly reset the automatic arrangement", () => {
  assert.deepEqual(validateMenuLayout(null), { layout: null });
  assert.deepEqual(validateMenuLayout({}), { layout: null });
  for (const raw of [null, undefined, {}, [], false, "default"]) assert.equal(readMenuLayout(raw), null);
});

test("retired countdown geometry is ignored without changing other placements", () => {
  const saved = { brand: { ...box }, bartender: { ...box, x: 900 }, countdown: { ...box, x: 400 } };
  const active = { brand: saved.brand, bartender: saved.bartender };
  assert.deepEqual(readMenuLayout(saved), active);
  assert.deepEqual(validateMenuLayout(saved), { layout: active });
  assert.deepEqual(saved.countdown, { ...box, x: 400 });
  for (const retired of [box, null, "old placement", { x: -9999 }]) {
    assert.equal(readMenuLayout({ countdown: retired }), null);
    assert.deepEqual(validateMenuLayout({ countdown: retired }), { layout: null });
  }
  assert.ok("error" in validateMenuLayout({ countdown: box, unexpected: box }));
  assert.ok("error" in validateMenuLayout({ countdown: box, qr: { ...box, width: 0 } }));
});

test("a malformed save cannot silently clear or partially replace a saved layout", () => {
  for (const raw of [undefined, [], true, "default", 4, { qr: null }, { qr: [] }, { qr: { x: 1 } }, { qr: { ...box, width: "640" } },
    { qr: { ...box, x: NaN } }, { qr: { ...box, height: Infinity } }, { qr: box, surprise: box }, { qr: { ...box, color: "red" } }]) {
    assert.ok("error" in validateMenuLayout(raw), JSON.stringify(raw));
  }
});

test("writes reject boxes outside the board, too small to grab, or larger than the screen", () => {
  for (const invalid of [{ ...box, x: -1 }, { ...box, y: -1 }, { ...box, x: MENU_WIDTH - box.width + 1 },
    { ...box, y: MENU_HEIGHT - box.height + 1 }, { ...box, width: 79 }, { ...box, height: 23 },
    { ...box, width: MENU_WIDTH + 1 }, { ...box, height: MENU_HEIGHT + 1 }]) {
    assert.ok("error" in validateMenuLayout({ drinks: invalid }), JSON.stringify(invalid));
  }
  assert.deepEqual(validateMenuLayout({ marquee: { x: 0, y: 1016, width: 1920, height: 64 } }),
    { layout: { marquee: { x: 0, y: 1016, width: 1920, height: 64 } } });
  assert.ok("layout" in validateMenuLayout({ note: { x: 1840, y: 1056, width: 80, height: 24 } }));
});

test("reads recover finite geometry and discard malformed regions without exposing unknown fields", () => {
  const raw = {
    brand: { x: -50, y: 9000, width: 15, height: 4, injected: "discard me" },
    qr: { x: 100, y: 100, width: 5000, height: 3000 },
    drinks: { ...box, width: NaN }, bartender: { ...box, height: 0 }, note: { ...box, width: -80 },
    unrecognised: box,
  };
  assert.deepEqual(readMenuLayout(raw), {
    brand: { x: 0, y: 1056, width: 80, height: 24 },
    qr: { x: 0, y: 0, width: 1920, height: 1080 },
  });
  assert.equal(raw.brand.x, -50);
  assert.equal(readMenuLayout({ qr: { x: 0, y: 0, width: 100, height: Infinity } }), null);
});

test("only a record's own region keys are read", () => {
  const inherited = Object.create({ qr: box }) as Record<string, unknown>;
  inherited.note = { ...box };
  assert.deepEqual(readMenuLayout(inherited), { note: box });
  assert.deepEqual(validateMenuLayout(inherited), { layout: { note: box } });
});

test("dragging keeps the whole box inside each screen edge without resizing it", () => {
  assert.deepEqual(moveMenuBox(box, 100, 70), { ...box, x: 260, y: 190 });
  assert.deepEqual(moveMenuBox(box, -9999, -9999), { ...box, x: 0, y: 0 });
  assert.deepEqual(moveMenuBox(box, 9999, 9999), { ...box, x: 1280, y: 720 });
  assert.deepEqual(moveMenuBox(box, NaN, Infinity), box);
  assert.deepEqual(box, { x: 160, y: 120, width: 640, height: 360 });
});

test("visible bounds follow the content's current aspect ratio inside a saved target", () => {
  assert.equal(renderedMenuBox(box), box);
  const target = { x: 500, y: 300, width: 500, height: 500 };
  assert.deepEqual(renderedMenuBox({ x: 100, y: 100, width: 800, height: 200 }, target),
    { x: 500, y: 300, width: 500, height: 125 });
  assert.deepEqual(renderedMenuBox({ x: 100, y: 100, width: 200, height: 800 }, target),
    { x: 500, y: 300, width: 125, height: 500 });
  assert.deepEqual(target, { x: 500, y: 300, width: 500, height: 500 });
});

test("each corner enlarges in proportion and anchors the opposite corner", () => {
  for (const handle of handles) {
    const west = handle.endsWith("w");
    const north = handle.startsWith("n");
    const next = resizeMenuBox(box, handle, west ? -64 : 64, north ? -36 : 36);
    near(next.width, 704);
    near(next.height, 396);
    near(west ? next.x + next.width : next.x, west ? box.x + box.width : box.x);
    near(north ? next.y + next.height : next.y, north ? box.y + box.height : box.y);
    inside(next);
  }
});

test("a corner cannot cross its opposite corner or shrink below the grab size", () => {
  for (const handle of handles) {
    const next = resizeMenuBox(box, handle, handle.endsWith("w") ? 9999 : -9999, handle.startsWith("n") ? 9999 : -9999);
    near(next.width, 80);
    near(next.height, 45);
    inside(next);
  }
  const short = resizeMenuBox({ x: 100, y: 100, width: 800, height: 40 }, "se", -9999, -9999);
  near(short.height, 24);
  near(short.width, 480);
});

test("huge corner drags stop at the first screen edge and remain valid saves", () => {
  const boxes = [box, { x: 1.7, y: 22.2, width: 713.3, height: 111.1 },
    { x: 0, y: 0, width: 1920, height: 1080 }, { x: 300, y: 500, width: 80, height: 24 }];
  for (const initial of boxes) for (const handle of handles) for (const delta of [-100000, -100, 0, 100, 100000]) {
    const next = resizeMenuBox(initial, handle, delta, delta * 0.73);
    inside(next);
    near(next.width / next.height, initial.width / initial.height);
    assert.ok("layout" in validateMenuLayout({ qr: next }), `${handle}: ${JSON.stringify(next)}`);
  }
});

test("invalid pointer deltas leave the current corner in place", () => {
  for (const handle of handles) assert.deepEqual(resizeMenuBox(box, handle, NaN, Infinity), box);
});
